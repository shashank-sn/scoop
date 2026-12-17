import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { createTypeSafeAi } from '@ai-sdk/typesafe-ai'
import { experimental_decide as decide } from 'ai'
import type { Env } from '../env'

const OPENCODE_ZEN_OPENAI = 'https://opencode.ai/inference/openai/v1'
const OPENCODE_DECISIONS = 'https://opencode.ai/inference/systemone/v1'

// Model routing. Nothing is hardcoded: each job reads a comma list of OpenCode Zen model ids from the
// environment and falls back down the list when a model errors.
//   chat    SCOOP_MODEL         the conversation and its tool calls (required)
//   write   SCOOP_MODEL_WRITE   finding write-ups, the words the founder acts on (default: chat)
//   tag     SCOOP_MODEL_TAG     batch sentiment/intent tagging, many calls (default: chat)
//   decide  SCOOP_MODEL_DECIDE  a decision model for "text them now?" (optional; without it every urgent finding texts)
// Models must be served on the chat-completions format, except decide (SystemOne decisions API).
export type Role = 'chat' | 'write' | 'tag'

export function modelIds(env: Env, role: Role): string[] {
  const raw = role === 'write' ? env.SCOOP_MODEL_WRITE : role === 'tag' ? env.SCOOP_MODEL_TAG : undefined
  const ids = (raw || env.SCOOP_MODEL || '').split(',').map(s => s.trim()).filter(Boolean)
  if (!ids.length) throw new Error('config_missing:SCOOP_MODEL')
  if (!env.OPENCODE_API_KEY) throw new Error('config_missing:OPENCODE_API_KEY')
  return ids
}

export function chatModel(env: Env, id: string) {
  const provider = createOpenAICompatible({ name: 'opencode', baseURL: env.OPENCODE_BASE_URL || OPENCODE_ZEN_OPENAI, apiKey: env.OPENCODE_API_KEY })
  return provider.chatModel(id)
}

/** Runs `fn` with each model for the role until one succeeds. */
export async function withFallback<T>(env: Env, role: Role, fn: (m: ReturnType<typeof chatModel>, id: string) => Promise<T>): Promise<T> {
  let last: unknown
  for (const id of modelIds(env, role)) {
    try {
      return await fn(chatModel(env, id), id)
    } catch (error) {
      last = error
      if (error instanceof Error && error.name === 'AbortError') break
      console.warn('model_fallback', role, id, error instanceof Error ? error.message.slice(0, 200) : error)
    }
  }
  throw last
}

/** The first decision model id, or null when none is configured. */
export function decideModelId(env: Env) {
  return env.SCOOP_MODEL_DECIDE?.split(',')[0]?.trim() || null
}

/**
 * Asks the decision model one yes/no question per item and returns the probability of yes for each,
 * in input order (null where it gave none). Null when no decision model is configured or the call fails.
 */
export async function decideEach(env: Env, state: string, question: string, items: string[], timeoutMs = 8_000): Promise<(number | null)[] | null> {
  const id = decideModelId(env)
  if (!id || !items.length) return null
  try {
    const provider = createTypeSafeAi({ apiKey: env.OPENCODE_API_KEY, baseURL: OPENCODE_DECISIONS })
    const questions = Object.fromEntries(items.map((item, i) => [`item_${i}`, { type: 'boolean' as const, instructions: `${question}\n\n${item}` }]))
    const result = await decide({ model: provider.decisionModel(id), state: [{ type: 'text', text: state }], questions, abortSignal: AbortSignal.timeout(timeoutMs) })
    const answers = (result as any).answers ?? {}
    return items.map((_, i) => (typeof answers[`item_${i}`]?.probability === 'number' ? answers[`item_${i}`].probability : null))
  } catch (error) {
    console.warn('decide_each_failed', error instanceof Error ? error.message.slice(0, 200) : error)
    return null
  }
}

/**
 * Probability that a finding is worth interrupting the founder for, from an OpenCode decision model.
 * Returns null when no decision model is configured or the call fails, so the caller decides.
 */
export async function interruptProbability(env: Env, text: string): Promise<number | null> {
  const id = env.SCOOP_MODEL_DECIDE?.split(',')[0]?.trim()
  if (!id) return null
  try {
    const provider = createTypeSafeAi({ apiKey: env.OPENCODE_API_KEY, baseURL: OPENCODE_DECISIONS })
    const result = await decide({
      model: provider.decisionModel(id),
      state: [{ type: 'text', text }],
      questions: {
        interrupt: {
          type: 'boolean',
          instructions: "Should the brand's founder get a text about this right now, instead of reading it in tomorrow's brief? Yes only if waiting a day could cost customers or a time-limited chance.",
        },
      },
      abortSignal: AbortSignal.timeout(10_000),
    })
    const answer = (result as any).answers?.interrupt
    return typeof answer?.probability === 'number' ? answer.probability : null
  } catch (error) {
    console.warn('decide_failed', error instanceof Error ? error.message.slice(0, 200) : error)
    return null
  }
}
