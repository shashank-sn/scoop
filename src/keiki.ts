import { KeikiSignatureError, verifyKeikiRequest } from '@onkeiki/channels'
import type { Context } from 'hono'
import type { Env } from './env'
import { runTurn } from './turn'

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

  // Arrivals, cancellations and reactions are acknowledged and left to Keiki for now:
  // an unconsumed arrival is answered by the next turn. Reactions become relevance feedback on day 3.
  if (request.kind === 'turn') c.executionCtx.waitUntil(runTurn(request.turn, request.turnToken, c.env))
  return c.json({ accepted: true }, 202)
}
