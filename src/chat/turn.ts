import { completeWithRetry, createTurnClient, keikiMessagesPrompt, type KeikiTurn } from '@onkeiki/channels'
import { generateText, type ModelMessage, type StepResult } from 'ai'
import { contactCardSent, ensureWorkspace, findingByMessage, getBrand, getQueries, getWorkspace, logNotice, markDelivered, pendingFindings, pendingSince, phaseDone, resetWorkspace, setSchedule } from '../lib/db'
import { polish } from './polish'
import { unquoteInvented } from './guards'
import type { Env } from '../env'
import { chatModel, modelIds, withFallback } from '../lib/model'
import { prefetchSite, siteContext } from './onboard'
import { instructions } from './persona'
import { channelTools, KeikiMcp } from '../keiki/mcp'
import { Outbox } from '../keiki/send'
import { shapeReply } from './shape'
import { PLAN_CONTEXT, PLAN_MARK, planText } from './plan'
import { onboardingGaps, scoopTools, type TurnState } from './tools'
import { ALERT_NOTE, REPORT_NOTE } from '../schedule/jobs'
import { buildReport, sendReport } from '../report/report'
import { cancelCheckin, CHECKIN_CONTEXT, CHECKIN_NOTE, checkinOpen, nudgeText, scheduleCheckin } from '../schedule/checkin'
import { finalTapback, THINKING } from './tapback'
import { parseReportAsk, QUIET_FROM, QUIET_TO, reportHour, scheduleLabel } from '../schedule/volume'

// One Keiki turn. Order of bubbles: the model's reply (shaped into short texts, src/chat/shape.ts), then a
// finding that is due (from a scan in this turn, or an alert held back), each as its own bubble so a tapback or
// threaded reply lands on one finding. The turn that starts the first scan ends with the plan bubble (src/chat/plan.ts).
// The first pass only read reddit. It says that, and never that nothing matters: the deeper pass may still find something.
const QUIET_FIRST_PASS = "reddit's quiet on you so far. still reading news, X and the AI answer engines, i'll text when something's worth your time"

/**
 * Hard budget for a chat turn's own work (model, retry, editor), from the turn's start. Turns run in waitUntil,
 * which Cloudflare cuts 30 s after the response, and Keiki fails a turn that runs out of time. A turn never
 * fails for being slow: it sends what it has, a quick retry, or an honest one-liner.
 */
const TURN_BUDGET_MS = 24_000
/** The main model call ends by this long before the budget, so a quick retry and sending still fit. */
const RESERVE_MS = 7_000
/** The editor pass runs only with at least this much budget left, and never longer than POLISH_MAX_MS. */
const POLISH_MIN_LEFT_MS = 5_000
const POLISH_MAX_MS = 4_000
/** Keiki history sent to the model. Older turns only make every step slower. */
const HISTORY_TURNS = 16
/** Tools whose result the model doesn't need to read: once a step has text and only these, the reply is done. */
const FIRE_AND_FORGET = new Set(['save_profile', 'remember', 'set_alerts', 'set_report_schedule', 'correct_mention', 'save_brand', 'tapback'])
const SLOW_LINE = 'my brain buffered on that one, my bad. send it again?'
/** A turn that started a scan waits for its first finding until this long after the turn began. */
const TURN_WAIT_MS = 22_000
/** Past this, bubbles go out with a short gap: Cloudflare stops a turn's waitUntil work 30 s after the webhook. */
const PACE_UNTIL_MS = 25_000

export async function runTurn(turn: KeikiTurn, turnToken: string, env: Env, origin?: string): Promise<void> {
  const client = createTurnClient({ turnUrl: turn.keiki.turnUrl, turnToken })
  const out = new Outbox(turn.keiki.turnUrl, turnToken, turn.turnId)
  out.until = Date.now() + PACE_UNTIL_MS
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
        await logNotice(db, workspaceId, 'send', JSON.stringify({ turn: turn.turnId, tb: out.reactions.map(r => `${r.emoji}:${r.ok ? 'ok' : `${r.status}${r.error ? `/${r.error}` : ''}`}`), notice: true, heldBack: true, sent: 0, why: 'held_back_notice_turn' }))
        await completeWithRetry(client, { status: 'completed' })
        return
      }
      const note = turn.messages.map(m => m.text).join(' ')
      const brand = await getBrand(db, workspaceId)
      if (note.includes(CHECKIN_NOTE)) {
        // The check-in goes out only if they still haven't answered (a reply clears it) and onboarding isn't done.
        if ((await checkinOpen(db, workspaceId)) && !brand?.confirmed) {
          const ws = await getWorkspace(db, workspaceId)
          const told =
            Object.values(ws?.profile ?? {}).some(Boolean) ||
            turn.history.some(h => h.role === 'user' && /\b[\w-]+\.(com|ai|io|co|app|dev|so|xyz|org|net)\b/i.test(String(h.content)))
          await out.send({ text: nudgeText(brand, told) })
        }
        else console.log('checkin_skipped_in_turn', workspaceId)
      } else if (note.includes(REPORT_NOTE) && brand) {
        const ws = await getWorkspace(db, workspaceId)
        await sendReport(env, out, await buildReport(env, brand, ws?.alerts === 'daily' ? 2 : 7), workspaceId, brand.id, origin)
      } else {
        // An alert is the one finding it names; a scan they asked for may have two more.
        const alertId = note.includes(ALERT_NOTE) ? Number(note.match(new RegExp(`${ALERT_NOTE} (\\d+)`))?.[1]) : NaN
        const named = alertId ? await db.prepare('SELECT id, body FROM finding WHERE id = ? AND workspace_id = ? AND delivered_at IS NULL').bind(alertId, workspaceId).first<{ id: number; body: string }>() : null
        if (named) await sendFindings(db, out, [named])
        else await deliverPending(db, workspaceId, out, note.includes(ALERT_NOTE) ? 1 : 2)
      }
      await logSends(db, workspaceId, turn, out)
      await completeWithRetry(client, { status: 'completed' })
      return
    }

    const turnStart = Date.now()
    const deadline = Date.parse(turn.deadline)
    const budgetEnd = Math.min(turnStart + TURN_BUDGET_MS, Number.isFinite(deadline) ? deadline - 5_000 : Infinity)
    const left = () => budgetEnd - Date.now()
    // 👀 on their message right away, like a person who saw it and is thinking. Held-back turns can't react.
    const lastIn = userMessages.at(-1)?.messageId
    const looking = lastIn && !turn.heldBack && !turn.silent ? out.react(lastIn, THINKING) : null
    await client.typing()
    // They wrote back, so a pending check-in is off. If the check-in was the last thing Scoop said, a yes to it
    // means start with what Scoop knows.
    const afterCheckin = await checkinOpen(db, workspaceId)
    await cancelCheckin(db, workspaceId)
    const userText = userMessages.map(m => m.text).join('\n')
    const brand = await getBrand(db, workspaceId)
    const context: string[] = []
    const ws = await getWorkspace(db, workspaceId)
    if (ws?.notes.length) context.push(`Things they asked you to remember:\n${ws.notes.join('\n')}`)
    const profile = ws?.profile ?? {}
    const known = Object.entries(profile).filter(([, v]) => v)
    if (known.length) context.push(`What they told you about themselves: ${known.map(([k, v]) => `${k}: ${v}`).join('; ')}`)
    if (afterCheckin && brand && !brand.confirmed) context.push(CHECKIN_CONTEXT)
    const lastSaid = [...turn.history].reverse().find(h => h.role === 'assistant')?.content ?? ''
    // The plan question stays open for their next few texts (findings may land in between), never longer.
    const recentSaid = turn.history.filter(h => h.role === 'assistant').slice(-4).map(h => String(h.content))
    const planOpen = ws?.schedule.status === 'asked' && recentSaid.some(t => t.includes(PLAN_MARK))
    // A report day/time (or a no) in their text is saved here, so the reply can't confirm a slot that wasn't saved.
    const reportAsk = ws ? parseReportAsk(userText, planOpen) : null
    if (reportAsk) {
      const hour = reportAsk.hour === null ? null : reportHour(reportAsk.hour)
      await setSchedule(db, workspaceId, { status: reportAsk.weekly ? 'on' : 'off', day: reportAsk.day, hour })
      const when = scheduleLabel({ day: reportAsk.day ?? ws!.schedule.day, hour: hour ?? ws!.schedule.hour })
      context.push(
        reportAsk.weekly
          ? `Already saved: the weekly report now lands ${when} their time.${hour !== null && hour !== reportAsk.hour ? ` You don't text between ${QUIET_FROM}:00 and ${QUIET_TO}:00, so it moved there; say so.` : ''} Confirm it in one short line with exactly that day and time, and don't call set_report_schedule.`
          : 'Already saved: no weekly report. Confirm in one short line; they can text "report" anytime. Don\'t call set_report_schedule.',
      )
    } else if (planOpen) context.push(PLAN_CONTEXT)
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

    const history: ModelMessage[] = turn.history.slice(-HISTORY_TURNS).map(entry =>
      entry.role === 'assistant' ? { role: 'assistant', content: entry.content } : { role: 'user', content: entry.content },
    )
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
        await client.typing()
      },
      report: async days => {
        const b = await getBrand(db, workspaceId)
        if (!b) return 'No brand yet.'
        const link = await sendReport(env, out, await buildReport(env, b, days, Math.min(12_000, left() - RESERVE_MS - 3_000)), workspaceId, b.id, origin)
        if (link) state.reported = true
        return link
          ? 'The headline numbers and the link to the report page are on their phone. Write nothing more.'
          : 'No room left in this turn. Ask them to text "report" again.'
      },
    }
    // Native iMessage polls, when Keiki offers them on this turn; render_cards is used by the report.
    const native = await channelTools(mcp, { polls: env.SCOOP_POLLS === 'on' })
    if (Object.keys(native.tools).length) context.push(`Native iMessage tools on this line: ${Object.keys(native.tools).join(', ')}.`)
    // The model call. The 85 s failure was a multi-step call (save_profile, then a second full-prompt step
    // just to write the reply) running into the abort: the reply text usually comes with the tool call, so the
    // call stops there instead of paying for another step. Steps are kept as they finish, so an abort still
    // leaves the text written so far.
    const system = [instructions, turn.instructions, ...context].filter(Boolean).join('\n\n')
    const prompt = keikiMessagesPrompt(turn.messages)
    let steps: StepResult<any>[] = []
    let usage: { model: string; tokensIn?: number; tokensOut?: number } | undefined
    try {
      const result = await withFallback(env, 'chat', m => {
        const ms = left() - RESERVE_MS
        if (ms < 2_000) throw Object.assign(new Error('turn_budget_spent'), { name: 'AbortError' })
        return generateText({
          model: m,
          instructions: system,
          messages: [...history, { role: 'user', content: prompt }],
          tools: { ...scoopTools(env, workspaceId, state), ...native.tools },
          stopWhen: ({ steps: done }) => {
            steps = done
            const last = done.at(-1)
            if (done.length >= 5 || state.reported || state.scan) return true
            return !!last?.text.trim() && last.toolCalls.length > 0 && last.toolCalls.every(c => FIRE_AND_FORGET.has(c.toolName))
          },
          abortSignal: AbortSignal.timeout(ms),
        })
      })
      steps = result.steps
      usage = { model: result.response.modelId, tokensIn: result.totalUsage.inputTokens, tokensOut: result.totalUsage.outputTokens }
    } catch (error) {
      console.warn('turn_model_slow', { steps: steps.length, ms: Date.now() - turnStart, error: error instanceof Error ? error.message.slice(0, 200) : error })
      if (!steps.some(s => s.text.trim()) && !state.sent && !state.reported) {
        // Retry once, small: the fast model, no tools, recent history only.
        const quick = await quickReply(env, system, history.slice(-6), prompt, Math.min(8_000, left() - 1_500))
        steps = quick ? [{ text: quick } as StepResult<any>] : []
        if (!quick && !turn.silent && out.room() > 0) await out.send({ text: SLOW_LINE })
      }
    }

    // Text can come with a tool call in an early step ("looks like X..." + save_brand), so keep every step's text.
    // Once a step has asked its question, later steps only restate it, so they are dropped; near-duplicate
    // paragraphs are dropped too.
    const parts: string[] = []
    for (const step of steps) {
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
    // Proof asked on a finding: its own link goes out even if the model forgot it.
    if (finding && !kept.some(p => /https?:\/\//.test(p)) && findingLinks.length) kept.push(findingLinks.slice(0, 2).join('\n'))
    // The editor pass only when the budget has room for it; otherwise the unedited reply goes out.
    const userSaid = [...turn.history.filter(h => h.role !== 'assistant').map(h => h.content), userText].join('\n')
    const edited = left() >= POLISH_MIN_LEFT_MS
      ? await polish(env, { brand: brand?.name ?? null, user: userText, previous: lastSaid, parts: kept, timeoutMs: Math.min(POLISH_MAX_MS, left() - 1_500) })
      : kept
    const reply = unquoteInvented(edited, userSaid)
    if (!reply.some(p => p.trim()) && !out.bubbles.length && !native.deferred.length) throw new Error('empty_model_reply')
    if (!turn.silent) {
      const threadReply = finding?.message_id ?? undefined
      // Room left after bubbles already sent during the turn (scan updates) and any poll or card stack. A turn that
      // started a scan keeps one bubble for its first finding and, on the first scan, one for the plan.
      // At most one link, or two when they asked for proof on a finding.
      const planDue = !!state.scan && ws?.schedule.status === 'unasked' && !!(await getBrand(db, workspaceId))?.confirmed
      const replyRoom = out.room() - native.deferred.length - (state.scan ? 1 : 0) - (planDue ? 1 : 0)
      for (const bubble of shapeReply(reply, { room: replyRoom, maxLinks: finding ? 2 : 1 })) await out.send({ text: bubble, replyTo: threadReply })
      // Polls and card stacks go last, so they arrive under the text that sets them up.
      out.bubbles.push(...native.deferred.map(d => ({ text: `[${d.name}]` })))
      if (state.scan) {
        // The scan runs as a queue job; hold this turn open briefly so its first finding arrives in this
        // reply (the only path Keiki Tests can show). Anything later is texted by a notice, or waits for
        // their next message. The first scan keeps the last bubble for the plan.
        const room = () => out.room() - (planDue ? 1 : 0)
        let found = false
        while (room() > 0 && Date.now() - turnStart < TURN_WAIT_MS) {
          const ready = await pendingSince(db, state.scan.brandId, state.scan.since)
          if (ready.length) {
            await sendFindings(db, out, ready.slice(0, 1))
            found = true
            break
          }
          if (await phaseDone(db, workspaceId, state.scan.brandId, 'fast', state.scan.since)) break
          await new Promise(r => setTimeout(r, 1_000))
        }
        // Nothing real in the first pass: say so plainly instead of padding.
        if (!found && room() > 0) await out.send({ text: QUIET_FIRST_PASS })
        if (planDue && out.room() > 0) {
          const b = (await getBrand(db, workspaceId))!
          const problems = (await getQueries(db, b.id)).filter(q => q.about === 'category').map(q => q.text)
          await out.send({ text: planText({ competitors: b.competitors, buyerProblems: problems, schedule: ws!.schedule }) })
          await setSchedule(db, workspaceId, { status: 'asked' })
        }
      } else if (out.room() > 0 && !out.bubbles.at(-1)?.text.trim().endsWith('?')) {
        // A finding that is due (an alert held back) follows the reply, but never buries the question they owe.
        await deliverPending(db, workspaceId, out, 1)
      }
      for (const d of native.deferred) await d.run().catch(error => console.warn('native_failed', d.name, error instanceof Error ? error.message : error))
      if (!turn.heldBack) await sendContactCard(db, workspaceId, out, mcp)
      // The reply is out: 👀 becomes 👍, or haha / 🔥 / ❤️ when their message had that mood.
      if (looking && lastIn) {
        await looking
        await out.react(lastIn, finalTapback(state.mood, userText))
      }
      // Scoop asked an onboarding question: if they go quiet, check in once, a few minutes from now.
      const asked = out.bubbles.at(-1)?.text.trim().endsWith('?')
      if (asked && !turn.heldBack) {
        const now = await getBrand(db, workspaceId)
        if (!now?.confirmed) await scheduleCheckin(env, workspaceId).catch(e => console.warn('checkin_schedule_failed', e instanceof Error ? e.message : e))
      }
    }

    await logCaps(db, workspaceId, turn, mcp)
    await logSends(db, workspaceId, turn, out)
    await completeWithRetry(client, usage ? { status: 'completed', usage } : { status: 'completed' })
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

async function deliverPending(db: D1Database, workspaceId: string, out: Outbox, limit: number) {
  const pending = await pendingFindings(db, workspaceId, Math.min(limit, out.room()))
  await sendFindings(db, out, pending)
}

/** One small, tool-free reply on the fast model, for when the main call ran out of time. Null on failure. */
async function quickReply(env: Env, system: string, history: ModelMessage[], prompt: string, ms: number): Promise<string | null> {
  if (ms < 2_000) return null
  try {
    const result = await generateText({
      model: chatModel(env, modelIds(env, 'tag')[0]!),
      instructions: `${system}\n\nNo tools this time: reply in one or two short bubbles, react to what they said and ask at most one question.`,
      messages: [...history, { role: 'user', content: prompt }],
      abortSignal: AbortSignal.timeout(ms),
    })
    return result.text.trim() || null
  } catch (error) {
    console.warn('quick_reply_failed', error instanceof Error ? error.message.slice(0, 200) : error)
    return null
  }
}

/** True when two paragraphs share most of their words. */
function similar(a: string, b: string) {
  const words = (t: string) => new Set(t.toLowerCase().match(/[a-z0-9']+/g) ?? [])
  const wa = words(a)
  const wb = words(b)
  if (!wa.size || !wb.size) return a.trim().toLowerCase() === b.trim().toLowerCase()
  let shared = 0
  for (const w of wa) if (wb.has(w)) shared++
  return shared / Math.min(wa.size, wb.size) > 0.6
}

/** Channel tools Keiki offered this turn that matter for rich UI, so line support can be read from D1. */
const RICH = /widget|card|question|contact|location|pay|presentation/i
async function logCaps(db: D1Database, workspaceId: string, turn: KeikiTurn, mcp: KeikiMcp) {
  await mcp.tools()
  const names = mcp.names
  await logNotice(
    db,
    workspaceId,
    'caps',
    JSON.stringify({ turn: turn.turnId, heldBack: turn.heldBack, listed: names?.length ?? null, rich: names?.filter(n => RICH.test(n)) ?? null }),
  ).catch(() => undefined)
}

/**
 * Scoop's contact card (Keiki's Contact cards ability), once per conversation, after the reply so it never
 * lands first. Only where Keiki lists set_contact_card and a send is left in the turn. Best effort.
 */
async function sendContactCard(db: D1Database, workspaceId: string, out: Outbox, mcp: KeikiMcp) {
  if (out.room() <= 0 || !(await mcp.has('set_contact_card')) || (await contactCardSent(db, workspaceId))) return
  try {
    const raw = await mcp.call('set_contact_card', {
      first_name: 'Scoop',
      last_name: 'Intel',
      organization: 'Scoop',
      title: 'Market intelligence',
      photo: 'agent_avatar',
    })
    const r = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? '{}')
    if (r.success) out.sentElsewhere('[contact card]')
    await logNotice(db, workspaceId, 'contact', `${r.success ? 'ok' : 'fail'} ${raw}`)
  } catch (error) {
    await logNotice(db, workspaceId, 'contact', `error ${error instanceof Error ? error.message : error}`).catch(() => undefined)
  }
}

/** One debug row per turn: how many bubbles, and whether Keiki held them or delivered them. */
async function logSends(db: D1Database, workspaceId: string, turn: KeikiTurn, out: Outbox) {
  if (!out.results.length && !out.reactions.length) return
  const held = out.results.filter(r => r.held).length
  const errors = out.results.filter(r => r.error).map(r => r.error)
  await logNotice(
    db,
    workspaceId,
    'send',
    JSON.stringify({ turn: turn.turnId, tb: out.reactions.map(r => `${r.emoji}:${r.ok ? 'ok' : `${r.status}${r.error ? `/${r.error}` : ''}`}`), notice: !turn.messages.some(m => !m.silent), heldBack: turn.heldBack, sent: out.results.length, held, ids: out.results.filter(r => r.id).length, errors }),
  ).catch(() => undefined)
}
