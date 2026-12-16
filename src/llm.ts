import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { generateText } from 'ai'
import type { Env } from './env'
import { model } from './model'

/** Cheap model for batch work; falls back to the chat model. */
function tagModel(env: Env) {
  if (!env.SCOOP_TAG_MODEL) return model(env)
  const provider = createOpenAICompatible({
    name: 'opencode',
    baseURL: env.OPENCODE_BASE_URL || 'https://opencode.ai/inference/openai/v1',
    apiKey: env.OPENCODE_API_KEY,
  })
  return provider.chatModel(env.SCOOP_TAG_MODEL)
}

/** One model call that must return JSON. Returns null when the output can't be parsed. */
export async function json<T>(env: Env, system: string, prompt: string, opts: { cheap?: boolean; timeoutMs?: number } = {}): Promise<T | null> {
  const result = await generateText({
    model: opts.cheap ? tagModel(env) : model(env),
    instructions: `${system}\nReply with JSON only. No prose, no code fences.`,
    prompt,
    temperature: 0.2,
    abortSignal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
  })
  return parseJson<T>(result.text)
}

export function parseJson<T>(text: string): T | null {
  const cleaned = text.replace(/```(?:json)?/g, '').trim()
  for (const [open, close] of [['[', ']'], ['{', '}']] as const) {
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
