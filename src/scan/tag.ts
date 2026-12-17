import type { Brand, MentionRow } from '../lib/db'
import type { Env } from '../env'
import { json } from '../lib/llm'

// Perception tagging: one cheap model call per 20 mentions, run in parallel. Tags feed detection, search and the
// perception summary. A user can correct a tag in chat, and corrected rows are never re-tagged.

const SENTIMENTS = ['positive', 'negative', 'neutral', 'mixed']
const INTENTS = ['asking', 'complaining', 'switching', 'recommending', 'comparing', 'announcing', 'other']
const VOICES = ['customer', 'prospect', 'competitor', 'press', 'creator', 'vendor', 'unknown']

type Tag = { id: number; relevant: number; sentiment: string; intent: string; theme: string; voice: string }

export async function tagMentions(env: Env, db: D1Database, brand: Brand, rows: MentionRow[]): Promise<number> {
  const batches: MentionRow[][] = []
  for (let i = 0; i < rows.length; i += 20) batches.push(rows.slice(i, i + 20))
  const counts = await Promise.all(batches.map(batch => tagBatch(env, db, brand, batch)))
  return counts.reduce((a, b) => a + b, 0)
}

async function tagBatch(env: Env, db: D1Database, brand: Brand, batch: MentionRow[]): Promise<number> {
  {
    const tags = await json<Tag[]>(
      env,
      'tag',
      `You label social mentions for a market intelligence agent.
Brand: ${brand.name}. Sells: ${brand.sells ?? 'unknown'}. Buyer: ${brand.buyer ?? 'unknown'}. Competitors: ${brand.competitors.join(', ') || 'none'}.
For each item return {id, relevant, sentiment, intent, theme, voice}:
- relevant: 1 only if it is really about the exact company or product in "about" (or, for category items, the buyer's problem). 0 for a parent company's other products, a different meaning of the word, spam, or news that only mentions it in passing. Also 0 for showcase or directory listings (design galleries, landing-page teardowns, "sites like X", app directories) that say nothing about using, buying, leaving or comparing it.
- sentiment toward the thing named in "about": ${SENTIMENTS.join(' | ')}
- intent of the writer: ${INTENTS.join(' | ')}. switching = leaving or looking to leave a product.
- theme: 1 to 3 lowercase words naming what it is about, like "pricing", "support", "outage", "ai features", "onboarding", "alternatives".
- voice: who wrote it: ${VOICES.join(' | ')}.`,
      JSON.stringify(batch.map(m => ({ id: m.id, about: m.about, source: m.source, title: m.title, text: m.snippet?.slice(0, 300) ?? '' }))),
    ).catch(() => null)
    if (!Array.isArray(tags)) return 0
    const valid = tags.filter(t => batch.some(m => m.id === t.id))
    if (!valid.length) return 0
    await db.batch(
      valid.map(t =>
        db
          .prepare('UPDATE mention SET tagged = 1, relevant = ?, sentiment = ?, intent = ?, theme = ?, voice = ? WHERE id = ? AND corrected = 0')
          .bind(
            t.relevant ? 1 : 0,
            pick(t.sentiment, SENTIMENTS, 'neutral'),
            pick(t.intent, INTENTS, 'other'),
            String(t.theme || 'general').toLowerCase().slice(0, 40),
            pick(t.voice, VOICES, 'unknown'),
            t.id,
          ),
      ),
    )
    return valid.length
  }
}

const pick = (value: unknown, allowed: string[], fallback: string) => (allowed.includes(String(value)) ? String(value) : fallback)
