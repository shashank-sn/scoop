import type { Env } from '../env'
import { json } from '../lib/llm'

// A quick editor pass on every chat reply, on the fast tag model. It fixes two things the chat model
// gets wrong: speaking as the user's company ("we're building cal.com") and one-liners that are garbled
// or contradict what Scoop just said. It never touches links or numbers: a rewritten paragraph that
// drops or changes a number is thrown away and the original goes out.

const numbers = (t: string) => (t.match(/\d+(?:[.,]\d+)?%?/g) ?? []).sort().join('|')

export async function polish(env: Env, o: { brand: string | null; user: string; previous: string; parts: string[]; timeoutMs?: number }): Promise<string[]> {
  const timeoutMs = Math.max(500, o.timeoutMs ?? 6_000)
  // A hard cap on the whole pass, fallbacks included: a slow editor never holds the reply.
  return Promise.race([edit(env, o, timeoutMs), new Promise<string[]>(r => setTimeout(() => r(o.parts), timeoutMs + 200))])
}

async function edit(env: Env, o: { brand: string | null; user: string; previous: string; parts: string[] }, timeoutMs: number): Promise<string[]> {
  const editable = o.parts.map((p, i) => ({ i, text: p })).filter(p => !/https?:\/\//.test(p.text))
  if (!editable.length) return o.parts
  const out = await json<{ i: number; text: string }[]>(
    env,
    'tag',
    `You copy-edit text messages from Scoop, an AI that watches the internet for a founder${o.brand ? ` who runs ${o.brand}` : ''}.
Return [{i, text}] for every item, unchanged unless one of these is true:
1. It speaks as the founder's company ("we're building ${o.brand ?? 'X'}", "our customers"). Scoop is not the company: rewrite with "you" and "your".
2. A sentence is garbled, contradicts itself, or contradicts Scoop's previous message. Rewrite it as one plain, true sentence with the same meaning, keeping the joke if it still makes sense.
3. It puts words in quotation marks that the founder did not write letter for letter (check founder_said). Remove those quotation marks.
Keep the voice, lowercase style and length. Never add facts, never change or remove a number, name or link.`,
    JSON.stringify({ founder_said: o.user.slice(0, 600), scoop_said_before: o.previous.slice(0, 1200), items: editable }),
    { timeoutMs },
  ).catch(() => null)
  if (!Array.isArray(out)) return o.parts
  const parts = [...o.parts]
  for (const e of out) {
    const before = parts[e.i]
    if (typeof before !== 'string' || typeof e.text !== 'string' || !e.text.trim()) continue
    if (!editable.some(x => x.i === e.i)) continue
    if (numbers(before) !== numbers(e.text)) continue
    if (e.text.length > before.length * 1.6 + 40) continue
    parts[e.i] = e.text.trim()
  }
  return parts
}
