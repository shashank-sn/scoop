import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import type { Env } from './env'

const OPENCODE_ZEN_OPENAI = 'https://opencode.ai/inference/openai/v1'

// OpenCode Zen serves GLM, DeepSeek, Kimi, Qwen and others on an OpenAI-compatible
// chat-completions endpoint. Models on the Responses, Messages or Gemini formats need
// their own AI SDK provider. The model id is never hardcoded: SCOOP_MODEL picks it.
export function model(env: Env) {
  if (!env.OPENCODE_API_KEY) throw new Error('config_missing:OPENCODE_API_KEY')
  if (!env.SCOOP_MODEL) throw new Error('config_missing:SCOOP_MODEL')
  const provider = createOpenAICompatible({
    name: 'opencode',
    baseURL: env.OPENCODE_BASE_URL || OPENCODE_ZEN_OPENAI,
    apiKey: env.OPENCODE_API_KEY,
  })
  return provider.chatModel(env.SCOOP_MODEL)
}
