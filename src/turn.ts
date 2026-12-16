import { completeWithRetry, createTurnClient, keikiMessagesPrompt, type KeikiTurn } from '@onkeiki/channels'
import { generateText, isStepCount, type ModelMessage } from 'ai'
import { ensureWorkspace, findingByMessage, getBrand, getWorkspace, markDelivered, pendingFindings } from './db'
import type { Env } from './env'
import { withFallback } from './model'
import { prefetchSite, siteContext } from './onboard'
import { instructions } from './persona'
import { channelTools, KeikiMcp } from './mcp'
import { Outbox, toBubbles } from './send'
import { scoopTools, type TurnState } from './tools'

// One Keiki turn. Order of bubbles: the model's reply, then any findings (from a scan in this turn,
// or queued by a background scan), each as its own bubble so a tapback or threaded reply lands on one finding.
export async function runTurn(turn: KeikiTurn, turnToken: string, env: Env): Promise<void> {
  const client = createTurnClient({ turnUrl: turn.keiki.turnUrl, turnToken })
  const out = new Outbox(turn.keiki.turnUrl, turnToken, turn.turnId)
  const db = env.DB
  const workspaceId = turn.conversationId
  try {
    await ensureWorkspace(db, workspaceId, turn.agentId)
    const userMessages = turn.messages.filter(m => !m.silent)

    // A notice from our own sweep (no user text): deliver what is queued and stop. No model call.
    if (!userMessages.length) {
      await deliverPending(db, workspaceId, out)
      await completeWithRetry(client, { status: 'completed' })
      return
    }

    await client.typing()
    const userText = userMessages.map(m => m.text).join('\n')
    const brand = await getBrand(db, workspaceId)
    const context: string[] = []
    const ws = await getWorkspace(db, workspaceId)
    if (ws?.notes.length) context.push(`Things they asked you to remember:\n${ws.notes.join('\n')}`)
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
    if (finding) {
      const ids: number[] = JSON.parse(finding.evidence)
      const rows = ids.length
        ? (await db.prepare(`SELECT title, url FROM mention WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all<{ title: string; url: string }>()).results
        : []
      const sources = rows.length ? rows.map(r => `${r.title} ${r.url}`).join('\n') : 'the link in the finding (it came from AI answer engines)'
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
    }
    // Native iMessage polls and card carousels, when Keiki offers them on this turn.
    const native = await channelTools(new KeikiMcp(turn.keiki.mcpUrl, turnToken))
    if (Object.keys(native.tools).length) context.push(`Native iMessage tools on this line: ${Object.keys(native.tools).join(', ')}.`)
    const result = await withFallback(env, 'chat', m => generateText({
      model: m,
      instructions: [instructions, turn.instructions, ...context].filter(Boolean).join('\n\n'),
      messages: [...history, { role: 'user', content: keikiMessagesPrompt(turn.messages) }],
      tools: { ...scoopTools(env, workspaceId, state), ...native.tools },
      stopWhen: isStepCount(6),
      abortSignal: AbortSignal.timeout(Math.max(1_000, Date.parse(turn.deadline) - Date.now() - 5_000)),
    }))

    // Text can come with a tool call in an early step ("looks like X..." + save_brand), so keep every step's text.
    const parts: string[] = []
    for (const step of result.steps) {
      for (const para of step.text.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean)) {
        if (!parts.some(seen => seen.toLowerCase() === para.toLowerCase())) parts.push(para)
      }
    }
    const text = parts.join('\n\n')
    if (!text && !out.bubbles.length && !native.deferred.length) throw new Error('empty_model_reply')
    if (!turn.silent) {
      const threadReply = finding?.message_id ?? undefined
      // Room left after bubbles already sent during the turn (scan updates) and any poll or card stack.
      const replyRoom = out.room() - native.deferred.length
      if (text && replyRoom > 0) for (const bubble of toBubbles(text, replyRoom)) await out.send({ text: bubble, replyTo: threadReply })
      // Polls and card stacks go last, so they arrive under the text that sets them up.
      out.bubbles.push(...native.deferred.map(d => ({ text: `[${d.name}]` })))
      if (out.room() > 0 && !state.sent) await deliverPending(db, workspaceId, out)
      for (const d of native.deferred) await d.run().catch(error => console.warn('native_failed', d.name, error instanceof Error ? error.message : error))
    }

    await completeWithRetry(client, {
      status: 'completed',
      usage: { model: result.response.modelId, tokensIn: result.totalUsage.inputTokens, tokensOut: result.totalUsage.outputTokens },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await completeWithRetry(client, { status: 'failed', error: message.slice(0, 500) })
  }
}

/** One bubble per finding while there is room; the rest share the last bubble. */
async function sendFindings(db: D1Database, out: Outbox, findings: { id: number; body: string }[]) {
  const room = out.room()
  if (!room || !findings.length) return
  const solo = findings.length <= room ? findings : findings.slice(0, room - 1)
  for (const f of solo) await markDelivered(db, f.id, await out.send({ text: f.body, findingId: f.id }))
  const rest = findings.slice(solo.length)
  if (rest.length) {
    const id = await out.send({ text: rest.map(f => f.body).join('\n\n') })
    for (const f of rest) await markDelivered(db, f.id, id)
  }
}

async function deliverPending(db: D1Database, workspaceId: string, out: Outbox) {
  const pending = await pendingFindings(db, workspaceId)
  await sendFindings(db, out, pending)
}
