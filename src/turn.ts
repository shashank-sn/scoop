import { completeWithRetry, createTurnClient, keikiMessagesPrompt, type KeikiTurn } from '@onkeiki/channels'
import { generateText, isStepCount, type ModelMessage } from 'ai'
import { ensureWorkspace, findingByMessage, getBrand, getWorkspace, logNotice, markDelivered, pendingFindings, pendingSince, phaseDone, resetWorkspace } from './db'
import { polish } from './polish'
import type { Env } from './env'
import { withFallback } from './model'
import { prefetchSite, siteContext } from './onboard'
import { instructions } from './persona'
import { channelTools, KeikiMcp } from './mcp'
import { Outbox, toBubbles } from './send'
import { onboardingGaps, scoopTools, type TurnState } from './tools'
import { REPORT_NOTE } from './cron'
import { buildReport, sendReport } from './report'

// One Keiki turn. Order of bubbles: the model's reply, then any findings (from a scan in this turn,
// or queued by a background scan), each as its own bubble so a tapback or threaded reply lands on one finding.
const QUIET_FIRST_PASS =
  "first pass: nothing from buyers, switchers or angry users that needs you right now. the deeper pass (news, X, the AI answer engines) is still running, i'll text if it turns something up"

/** Model time per turn. Turns run in waitUntil (30 s after the response), so this leaves room to send. */
const TURN_MODEL_MS = 20_000
/** A turn that started a scan waits for its first finding until this long after the turn began. */
const TURN_WAIT_MS = 25_000

export async function runTurn(turn: KeikiTurn, turnToken: string, env: Env): Promise<void> {
  const client = createTurnClient({ turnUrl: turn.keiki.turnUrl, turnToken })
  const out = new Outbox(turn.keiki.turnUrl, turnToken, turn.turnId)
  const db = env.DB
  const workspaceId = turn.conversationId
  try {
    await ensureWorkspace(db, workspaceId, turn.agentId)
    const userMessages = turn.messages.filter(m => !m.silent)
    const mcp = new KeikiMcp(turn.keiki.mcpUrl, turnToken)

    // A new Keiki conversation (no history) starts from scratch, even if this contact set Scoop up before.
    if (userMessages.length && !turn.history.length) {
      if (await resetWorkspace(db, workspaceId)) console.log('fresh_conversation_reset', workspaceId)
    }

    // A notice from our own jobs (no user text): the morning report, or findings. No model call.
    if (!userMessages.length) {
      // A held-back notice turn (Keiki Tests, steered turns) shows nobody anything: keep the findings
      // pending so they go out with the next reply instead of vanishing.
      if (turn.heldBack) {
        await logNotice(db, workspaceId, 'send', JSON.stringify({ turn: turn.turnId, notice: true, heldBack: true, sent: 0, why: 'held_back_notice_turn' }))
        await completeWithRetry(client, { status: 'completed' })
        return
      }
      const note = turn.messages.map(m => m.text).join(' ')
      const brand = await getBrand(db, workspaceId)
      if (note.includes(REPORT_NOTE) && brand) {
        const ws = await getWorkspace(db, workspaceId)
        await sendReport(env, out, mcp, await buildReport(env, brand, ws?.alerts === 'daily' ? 2 : 7))
      } else {
        await deliverPending(db, workspaceId, out)
      }
      await logSends(db, workspaceId, turn, out)
      await completeWithRetry(client, { status: 'completed' })
      return
    }

    const turnStart = Date.now()
    await client.typing()
    const userText = userMessages.map(m => m.text).join('\n')
    const brand = await getBrand(db, workspaceId)
    const context: string[] = []
    const ws = await getWorkspace(db, workspaceId)
    if (ws?.notes.length) context.push(`Things they asked you to remember:\n${ws.notes.join('\n')}`)
    const profile = ws?.profile ?? {}
    const known = Object.entries(profile).filter(([, v]) => v)
    if (known.length) context.push(`What they told you about themselves: ${known.map(([k, v]) => `${k}: ${v}`).join('; ')}`)
    if (!brand?.confirmed) {
      const gaps = onboardingGaps({ brand, profile })
      context.push(
        gaps.length
          ? `You are getting to know them, like a person would on a first call. Still unknown: ${gaps.join('; ')}. React to what they just said first, then ask about ONE of these, casually. Don't ask for a link out of nowhere: ask what they're building, and the site comes up naturally.`
          : `You know them now. Play back their ideal customer and edge in your own words in one or two lines, ask if you got it, and when they agree call save_brand with confirmed=true.`,
      )
    }
    if (brand) {
      context.push(
        `What you know about them: ${brand.name}${brand.url ? ` (${brand.url})` : ''} sells ${brand.sells}. Buyer: ${brand.buyer}. ` +
          `Competitors: ${brand.competitors.join(', ') || 'none named'}. ${brand.confirmed ? 'They confirmed this.' : 'Not confirmed yet.'}` +
          `${brand.last_scan_at ? ` Last scan ${brand.last_scan_at} UTC.` : ' No scan yet.'}`,
      )
    } else {
      context.push('This is a new conversation: you know nothing about their business yet.')
    }
    // A threaded reply or tapback-style "1"/"proof" on a finding: give the model that finding and its sources.
    const replyTo = userMessages.find(m => m.replyTo?.messageId)?.replyTo?.messageId
    const finding = replyTo ? await findingByMessage(db, workspaceId, replyTo) : null
    const findingLinks: string[] = []
    if (finding) {
      const ids: number[] = JSON.parse(finding.evidence)
      const rows = ids.length
        ? (await db.prepare(`SELECT title, url FROM mention WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all<{ title: string; url: string }>()).results
        : []
      const sources = rows.length ? rows.map(r => `${r.title} ${r.url}`).join('\n') : 'the link in the finding (it came from AI answer engines)'
      findingLinks.push(...(rows.length ? rows.map(r => r.url) : (finding.body.match(/https?:\/\/\S+/g) ?? [])))
      context.push(`They are replying to this finding you sent:\n${finding.body}\nIts sources:\n${sources}`)
    }
    const site = await prefetchSite(userText)
    if (site) context.push(siteContext(site))

    const history: ModelMessage[] = turn.history.map(entry =>
      entry.role === 'assistant' ? { role: 'assistant', content: entry.content } : { role: 'user', content: entry.content },
    )
    // Like a person would: a tapback on their message says "on it" while the scan runs.
    const lastIn = userMessages.at(-1)?.messageId
    const state: TurnState = {
      sent: 0,
      say: async (text, findingId) => {
        if (out.room() <= 0) return false
        const id = await out.send({ text, findingId })
        if (findingId) await markDelivered(db, findingId, id)
        await client.typing()
        return true
      },
      onScanStart: async () => {
        if (lastIn) await out.react(lastIn, 'like')
        await client.typing()
      },
      report: async days => {
        const b = await getBrand(db, workspaceId)
        if (!b) return 'No brand yet.'
        const how = await sendReport(env, out, mcp, await buildReport(env, b, days))
        if (how !== 'none') state.reported = true
        return how === 'cards'
          ? 'The card stack and a receipts bubble with links are on their phone. Reply with nothing, or one short line that does not repeat any number.'
          : how === 'text'
            ? 'The report went out as text bubbles with a receipts bubble. Reply with nothing.'
            : 'No room left in this turn. Ask them to text "report" again.'
      },
    }
    // Native iMessage polls, when Keiki offers them on this turn; render_cards is used by the report.
    const native = await channelTools(mcp, { polls: env.SCOOP_POLLS === 'on' })
    if (Object.keys(native.tools).length) context.push(`Native iMessage tools on this line: ${Object.keys(native.tools).join(', ')}.`)
    const result = await withFallback(env, 'chat', m => generateText({
      model: m,
      instructions: [instructions, turn.instructions, ...context].filter(Boolean).join('\n\n'),
      messages: [...history, { role: 'user', content: keikiMessagesPrompt(turn.messages) }],
      tools: { ...scoopTools(env, workspaceId, state), ...native.tools },
      stopWhen: isStepCount(6),
      // Turns run in waitUntil, which Cloudflare cuts 30 s after the response: keep the model well inside it.
      abortSignal: AbortSignal.timeout(Math.max(1_000, Math.min(TURN_MODEL_MS, Date.parse(turn.deadline) - Date.now() - 5_000))),
    }))

    // Text can come with a tool call in an early step ("looks like X..." + save_brand), so keep every step's text.
    // Once a step has asked its question, later steps only restate it, so they are dropped; near-duplicate
    // paragraphs are dropped too.
    const parts: string[] = []
    for (const step of result.steps) {
      if (parts.some(p => p.trim().endsWith('?'))) break
      for (const para of step.text.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean)) {
        if (!parts.some(seen => similar(seen, para))) parts.push(para)
      }
    }
    // After a scan starts, its "on it" text has said it all: drop stray emoji or filler the model adds.
    // Never mention a poll that isn't being sent.
    if (!native.deferred.some(d => d.name === 'ask_question')) {
      for (let i = 0; i < parts.length; i++) parts[i] = parts[i]!.split(/(?<=[.!?])\s+/).filter(x => !/\bpolls?\b/i.test(x)).join(' ').trim()
    }
    // A report sent in this turn speaks for itself too. Placeholders like "(silent)" never go out.
    // Tool names the model sometimes writes out as text ("save_profile") never go out either.
    const real = parts.filter(p => !/^[*_\s]*[([]?\s*(silent|no reply|nothing|empty)\s*[)\]]?[*_\s.]*$/i.test(p) && !/^[`*\s]*[a-z]+(_[a-z]+)+(\(.*\))?[`*\s.]*$/i.test(p))
    const kept = state.reported
      ? []
      : state.sent
        ? real.filter(p => p.replace(/[^a-z]/gi, '').length >= 25 && !/scan|on it|finding/i.test(p))
        : real
    // Proof asked on a finding: the links go out even if the model forgot them.
    if (finding && !kept.some(p => /https?:\/\//.test(p)) && findingLinks.length) kept.push(findingLinks.slice(0, 4).join('\n'))
    const lastSaid = [...turn.history].reverse().find(h => h.role === 'assistant')?.content ?? ''
    const text = (await polish(env, { brand: brand?.name ?? null, user: userText, previous: lastSaid, parts: kept })).join('\n\n')
    if (!text && !out.bubbles.length && !native.deferred.length) throw new Error('empty_model_reply')
    if (!turn.silent) {
      const threadReply = finding?.message_id ?? undefined
      // Room left after bubbles already sent during the turn (scan updates) and any poll or card stack.
      const replyRoom = out.room() - native.deferred.length
      if (text && replyRoom > 0) for (const bubble of toBubbles(text, replyRoom)) await out.send({ text: bubble, replyTo: threadReply })
      // Polls and card stacks go last, so they arrive under the text that sets them up.
      out.bubbles.push(...native.deferred.map(d => ({ text: `[${d.name}]` })))
      if (state.scan) {
        // The scan runs as a queue job; hold this turn open briefly so its first finding arrives in this
        // reply (the only path Keiki Tests can show). Anything later is texted by a notice, or waits for
        // their next message.
        let found = false
        while (out.room() > 0 && Date.now() - turnStart < TURN_WAIT_MS) {
          const ready = await pendingSince(db, state.scan.brandId, state.scan.since)
          if (ready.length) {
            await sendFindings(db, out, ready.slice(0, out.room()))
            found = true
            break
          }
          if (await phaseDone(db, workspaceId, state.scan.brandId, 'fast', state.scan.since)) break
          await new Promise(r => setTimeout(r, 1_000))
        }
        // Nothing real in the first pass: say so plainly instead of padding.
        if (!found && out.room() > 0) {
          await out.send({ text: QUIET_FIRST_PASS })
        }
      } else if (out.room() > 0) await deliverPending(db, workspaceId, out)
      for (const d of native.deferred) await d.run().catch(error => console.warn('native_failed', d.name, error instanceof Error ? error.message : error))
    }

    await logSends(db, workspaceId, turn, out)
    await completeWithRetry(client, {
      status: 'completed',
      usage: { model: result.response.modelId, tokensIn: result.totalUsage.inputTokens, tokensOut: result.totalUsage.outputTokens },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await completeWithRetry(client, { status: 'failed', error: message.slice(0, 500) })
  }
}

/** One bubble per finding while there is room; the rest share the last bubble, on single line breaks. */
async function sendFindings(db: D1Database, out: Outbox, findings: { id: number; body: string }[]) {
  const room = out.room()
  if (!room || !findings.length) return
  const solo = findings.length <= room ? findings : findings.slice(0, room - 1)
  try {
    for (const f of solo) await markDelivered(db, f.id, await out.send({ text: f.body, findingId: f.id }))
    const rest = findings.slice(solo.length)
    if (rest.length) {
      const id = await out.send({ text: rest.map(f => f.body).join('\n') })
      for (const f of rest) await markDelivered(db, f.id, id)
    }
  } catch (error) {
    // The line refused (they owe a reply): what didn't go out waits for their next text.
    console.warn('findings_held', error instanceof Error ? error.message : error)
  }
}

async function deliverPending(db: D1Database, workspaceId: string, out: Outbox) {
  const pending = await pendingFindings(db, workspaceId)
  await sendFindings(db, out, pending)
}

/** True when two paragraphs share most of their words. */
export function similar(a: string, b: string) {
  const words = (t: string) => new Set(t.toLowerCase().match(/[a-z0-9']+/g) ?? [])
  const wa = words(a)
  const wb = words(b)
  if (!wa.size || !wb.size) return a.trim().toLowerCase() === b.trim().toLowerCase()
  let shared = 0
  for (const w of wa) if (wb.has(w)) shared++
  return shared / Math.min(wa.size, wb.size) > 0.6
}

/** One debug row per turn: how many bubbles, and whether Keiki held them or delivered them. */
async function logSends(db: D1Database, workspaceId: string, turn: KeikiTurn, out: Outbox) {
  if (!out.results.length) return
  const held = out.results.filter(r => r.held).length
  const errors = out.results.filter(r => r.error).map(r => r.error)
  await logNotice(
    db,
    workspaceId,
    'send',
    JSON.stringify({ turn: turn.turnId, notice: !turn.messages.some(m => !m.silent), heldBack: turn.heldBack, sent: out.results.length, held, ids: out.results.filter(r => r.id).length, errors }),
  ).catch(() => undefined)
}
