import { completeWithRetry, createTurnClient, keikiMessagesPrompt, type KeikiTurn } from '@onkeiki/channels'
import { generateText, isStepCount, type ModelMessage } from 'ai'
import type { Env } from './env'
import { model } from './model'
import { onboardingTools, prefetchSite, siteContext } from './onboard'
import { instructions } from './persona'

// One Keiki turn: the model answers, Keiki delivers the reply, then the turn is settled.
export async function runTurn(turn: KeikiTurn, turnToken: string, env: Env): Promise<void> {
  const client = createTurnClient({ turnUrl: turn.keiki.turnUrl, turnToken })
  try {
    await client.typing()
    const history: ModelMessage[] = turn.history.map(entry =>
      entry.role === 'assistant'
        ? { role: 'assistant', content: entry.content }
        : { role: 'user', content: entry.content },
    )
    const userText = turn.messages.map(m => m.text).join('\n')
    // A url in the text is read before the model runs, so turn 1 can hold the guess without a tool call.
    const site = await prefetchSite(userText)
    const result = await generateText({
      model: model(env),
      instructions: [instructions, turn.instructions, site && siteContext(site)].filter(Boolean).join('\n\n'),
      messages: [...history, { role: 'user', content: keikiMessagesPrompt(turn.messages) }],
      tools: onboardingTools(env),
      stopWhen: isStepCount(4),
      abortSignal: AbortSignal.timeout(Math.max(1_000, Date.parse(turn.deadline) - Date.now())),
    })

    const text = result.text.trim()
    if (!text) throw new Error('empty_model_reply')
    if (!turn.silent) {
      const sent = await client.message(text, { idempotencyKey: `${turn.turnId}:reply` })
      if (!sent.ok) throw new Error(`message_delivery_failed:${sent.code}`)
    }

    await completeWithRetry(client, {
      status: 'completed',
      usage: {
        model: result.response.modelId,
        tokensIn: result.totalUsage.inputTokens,
        tokensOut: result.totalUsage.outputTokens,
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await completeWithRetry(client, { status: 'failed', error: message.slice(0, 500) })
  }
}
