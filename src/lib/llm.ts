import { generateText } from 'ai'
import type { Env } from '../env'
import { withFallback, type Role } from './model'

/** One model call that must return JSON, on the role's models with fallback. Null when nothing parses. */
export async function json<T>(env: Env, role: Role, system: string, prompt: string, opts: { timeoutMs?: number } = {}): Promise<T | null> {
  return withFallback(env, role, async m => {
    const result = await generateText({
      model: m,
      instructions: `${system}\nReply with JSON only. No prose, no code fences.`,
      prompt,
      temperature: 0.2,
      // Batch jobs don't need long thinking; models that don't support the knob ignore it.
      providerOptions: role === 'tag' ? { opencode: { reasoningEffort: 'low' } } : undefined,
      abortSignal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
    })
    const parsed = parseJson<T>(result.text)
    if (parsed === null) throw new Error('unparseable_json')
    return parsed
  }).catch(() => null)
}

function parseJson<T>(text: string): T | null {
  const cleaned = text.replace(/```(?:json)?/g, '').trim()
  // Try the shape that opens first: an object holding an array must not parse as just its inner array.
  const pairs = ([['[', ']'], ['{', '}']] as const).slice().sort((a, b) => (cleaned.indexOf(a[0]) + 1 || Infinity) - (cleaned.indexOf(b[0]) + 1 || Infinity))
  for (const [open, close] of pairs) {
    const start = cleaned.indexOf(open)
    const end = cleaned.lastIndexOf(close)
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as T
      } catch {}
    }
  }
  return null
}
