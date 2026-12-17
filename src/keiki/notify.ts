import type { Env } from '../env'

// Starts a Keiki turn in an existing conversation so queued findings can be delivered without the
// user texting first (https://onkeiki.com/docs/external-harness.md, "Proactive turns"). The turn
// arrives at /keiki/turn like any other, with only a silent notice in it. Shared-line rules still
// apply: Keiki refuses sends when the contact owes a reply, and the finding waits for their next text.
export async function notify(env: Env, agentId: string, conversationId: string, note: string): Promise<string> {
  if (!env.KEIKI_API_KEY) return 'skipped:no_keiki_api_key'
  const base = (env.KEIKI_API_BASE || 'https://onkeiki.com').replace(/\/$/, '')
  const res = await fetch(`${base}/api/v1/developer/agents/${encodeURIComponent(agentId)}/notice`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.KEIKI_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ text: note, phone: conversationId }),
    signal: AbortSignal.timeout(30_000),
  })
  const body: any = await res.json().catch(() => ({}))
  return res.ok ? String(body?.status ?? 'sent') : `error:${res.status}:${body?.error ?? ''}`
}
