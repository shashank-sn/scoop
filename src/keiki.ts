import { KeikiSignatureError, verifyKeikiRequest } from '@onkeiki/channels'
import type { Context } from 'hono'
import type { Env } from './env'
import { ensureTick } from './tick'
import { runTurn } from './turn'

const LIKE = new Set(['like', 'love', 'emphasize', '👍', '❤️', '‼️', '🔥'])
const DISLIKE = new Set(['dislike', 'laugh', '👎', '😂', '❓'])

// Keiki POSTs one signed request per turn. Verify the raw body, answer 202,
// and let waitUntil keep the Worker alive while the model answers.
export async function keikiTurn(c: Context<{ Bindings: Env }>) {
  const signingSecret = c.env.KEIKI_SIGNING_SECRET
  if (!signingSecret) return c.json({ error: 'signing_secret_missing' }, 500)

  const rawBody = await c.req.text()
  let request
  try {
    request = verifyKeikiRequest({ rawBody, headers: c.req.raw.headers }, { signingSecret })
  } catch (error) {
    if (error instanceof KeikiSignatureError) return c.json({ error: error.code }, 401)
    throw error
  }

  // Every signed request keeps the background chain alive (src/tick.ts).
  c.executionCtx.waitUntil(ensureTick(c.env).catch(e => console.error('tick_seed_failed', e instanceof Error ? e.message : e)))

  if (request.kind === 'turn') {
    // A queue consumer gets 15 minutes; waitUntil gets 30 seconds, too short for a first scan.
    try {
      await c.env.JOBS.send({ type: 'turn', turn: request.turn, turnToken: request.turnToken })
    } catch (error) {
      console.error('queue_send_failed', error instanceof Error ? error.message : error)
      c.executionCtx.waitUntil(runTurn(request.turn, request.turnToken, c.env))
    }
  }
  // A tapback on a finding is relevance feedback: dislikes make that kind of finding rank lower.
  if (request.kind === 'reaction') {
    const { reaction, conversationId } = request.reaction
    if (reaction.on === 'outbound' && reaction.messageId && reaction.emoji) {
      const e = reaction.emoji.toLowerCase()
      const rating = reaction.removed ? null : LIKE.has(e) ? 1 : DISLIKE.has(e) ? -1 : null
      c.executionCtx.waitUntil(
        c.env.DB.prepare('UPDATE finding SET rating = ? WHERE workspace_id = ? AND message_id = ?').bind(rating, conversationId, reaction.messageId).run(),
      )
    }
  }
  return c.json({ accepted: true }, 202)
}
