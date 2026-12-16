import { tool } from 'ai'
import { z } from 'zod'
import { getBrand, remember, saveBrand, setAlerts, type Brand } from './db'
import type { Env } from './env'
import { onboardingTools } from './onboard'
import { perception, searchMentions } from './perceive'
import { runScan } from './scan'

// The tools Scoop's chat model can call. Findings a scan produces are not written by the chat model:
// they are queued on `brief` and sent as their own bubbles after the reply, with their links.

export type TurnState = {
  /** Findings sent during this turn, as they were ready. */
  sent: number
  /** Sends a bubble now. Returns false when the turn has no room left (Keiki allows 3 per turn). */
  say: (text: string, findingId?: number) => Promise<boolean>
  onScanStart?: () => Promise<void>
}

const ON_IT = [
  'on it. reading the last month of reddit, news, X and what AI answer engines say about you. first one lands in under half a minute',
  'on it, scanning now. findings come in one at a time',
]

export function scoopTools(env: Env, workspaceId: string, state: TurnState) {
  const brand = () => getBrand(env.DB, workspaceId)
  const needBrand = 'No brand set up yet. Ask what they are building, or for their site.'

  const scan = async (b: Brand) => {
    await state.onScanStart?.()
    await state.say(ON_IT[b.last_scan_at ? 1 : 0]!)
    const result = await runScan(env, b, {
      onFinding: async f => {
        if (await state.say(f.body, f.id)) state.sent++
      },
    })
    const held = result.findings.length - state.sent
    return {
      findings_already_sent_to_them: state.sent,
      held_for_next_message: held,
      note: state.sent
        ? 'The findings are already on their phone as separate bubbles. Do not repeat, count or summarize them. Reply with an empty message, or at most one short question if nothing has been asked yet.'
        : 'Nothing worth their time right now. Say so in one line and that you will text when something moves.',
    }
  }

  return {
    ...onboardingTools(env),
    save_brand: tool({
      description:
        'Save or update what you know about their business. Call it with your best guess as soon as you have one (confirmed=false), and again with confirmed=true once they agree or correct it. On the first confirmation it runs the first scan.',
      inputSchema: z.object({
        name: z.string().describe('Brand or company name'),
        url: z.string().optional(),
        sells: z.string().describe('What they sell, one line'),
        buyer: z.string().describe('Who buys it most, one line'),
        competitors: z.array(z.string()).describe('Competitor names, including homemade workarounds if that is the real rival. Up to 6.'),
        brand_terms: z.array(z.string()).describe('1-2 extra search phrases that find talk about this brand and not other meanings of the word, like "Linear app" for Linear'),
        buyer_problems: z.array(z.string()).describe('2-3 short phrases their buyers type when looking for a fix, like "best invoicing app for freelancers"'),
        confirmed: z.boolean(),
      }),
      execute: async input => {
        const before = await brand()
        const saved = await saveBrand(env.DB, workspaceId, {
          name: input.name,
          url: input.url,
          sells: input.sells,
          buyer: input.buyer,
          competitors: input.competitors,
          confirmed: input.confirmed,
          brandTerms: input.brand_terms,
          buyerProblems: input.buyer_problems,
        })
        const firstConfirm = input.confirmed && !(before?.confirmed && before.name === saved.name && before.last_scan_at)
        if (!firstConfirm) return { saved: true, scanned: false }
        return { saved: true, scanned: true, ...(await scan({ ...saved, confirmed: 1 })) }
      },
    }),
    scan_now: tool({
      description: 'Check everything right now for new mentions and changes. Use when they ask what is new, to check, or for a report.',
      inputSchema: z.object({}),
      execute: async () => {
        const b = await brand()
        return b ? scan(b) : needBrand
      },
    }),
    how_are_we_seen: tool({
      description: 'Perception summary from stored mentions: sentiment, themes, who is talking, share of voice vs competitors.',
      inputSchema: z.object({ days: z.number().int().min(1).max(60).default(14) }),
      execute: async ({ days }) => {
        const b = await brand()
        return b ? perception(env.DB, b, days) : needBrand
      },
    }),
    ai_visibility: tool({
      description:
        'What AI answer engines (ChatGPT, Perplexity, Google AI Overview) said for their buyer questions on the latest check: who they named, in what order, with links. Real engine answers, not a simulation.',
      inputSchema: z.object({}),
      execute: async () => {
        const b = await brand()
        if (!b) return needBrand
        const rows = await env.DB.prepare(
          'SELECT engine, question, named, others, url, run_at FROM ai_answer WHERE brand_id = ? ORDER BY id DESC LIMIT 12',
        )
          .bind(b.id)
          .all<{ engine: string; question: string; named: string; others: string; url: string | null; run_at: string }>()
        if (!rows.results.length) return 'No AI answer check yet. scan_now runs one.'
        return rows.results.map(r => ({
          engine: r.engine,
          question: r.question,
          named_in_order: JSON.parse(r.named),
          other_brands_named: JSON.parse(r.others),
          link: r.url,
          checked: r.run_at,
        }))
      },
    }),
    search_mentions: tool({
      description:
        'Search stored mentions. Turn their question into filters: "people leaving paddle" = about paddle, intent switching. Answer with the links.',
      inputSchema: z.object({
        text: z.string().optional().describe('words to match'),
        about: z.string().optional().describe('brand or competitor name'),
        sentiment: z.enum(['positive', 'negative', 'neutral', 'mixed']).optional(),
        intent: z.enum(['asking', 'complaining', 'switching', 'recommending', 'comparing', 'announcing', 'other']).optional(),
        theme: z.string().optional(),
        days: z.number().int().min(1).max(60).optional(),
      }),
      execute: async filters => {
        const b = await brand()
        return b ? searchMentions(env.DB, b, filters) : needBrand
      },
    }),
    correct_mention: tool({
      description: 'Fix a label Scoop got wrong when they say so, like "that one is not about us" or "that was positive".',
      inputSchema: z.object({
        id: z.number().int(),
        relevant: z.boolean().optional(),
        sentiment: z.enum(['positive', 'negative', 'neutral', 'mixed']).optional(),
      }),
      execute: async ({ id, relevant, sentiment }) => {
        await env.DB.prepare(
          'UPDATE mention SET corrected = 1, relevant = coalesce(?, relevant), sentiment = coalesce(?, sentiment) WHERE id = ? AND workspace_id = ?',
        )
          .bind(relevant === undefined ? null : relevant ? 1 : 0, sentiment ?? null, id, workspaceId)
          .run()
        return 'fixed'
      },
    }),
    remember: tool({
      description: 'Keep something they told you for later: their name, role, goals, how they like updates, a rival to ignore.',
      inputSchema: z.object({ note: z.string().max(200) }),
      execute: async ({ note }) => {
        await remember(env.DB, workspaceId, note)
        return 'noted'
      },
    }),
    set_alerts: tool({
      description: 'How often Scoop texts first: urgent (only when something needs action), daily, weekly, or off.',
      inputSchema: z.object({ mode: z.enum(['urgent', 'daily', 'weekly', 'off']) }),
      execute: async ({ mode }) => {
        await setAlerts(env.DB, workspaceId, mode)
        return `alerts set to ${mode}`
      },
    }),
  }
}
