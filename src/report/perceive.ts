import { toneNote } from '../chat/guards'
import { mentionsSince, type Brand, type MentionRow } from '../lib/db'
import { hostOf } from '../scan/write'

// The data behind "how are people seeing us?": sentiment, themes, who is talking, and share of voice
// against competitors. The model turns it into a short natural answer.

export async function perception(db: D1Database, brand: Brand, days: number) {
  const since = new Date(Date.now() - days * 86_400_000).toISOString()
  const all = (await mentionsSince(db, brand.id, since)).filter(m => m.tagged && m.relevant !== 0)
  return perceptionFromMentions(brand, days, all)
}

export function perceptionFromMentions(brand: Brand, days: number, all: MentionRow[]) {
  const ours = all.filter(m => m.about === 'brand')
  const tally = (ms: MentionRow[], f: (m: MentionRow) => string | null | undefined) => {
    const out: Record<string, number> = {}
    for (const m of ms) {
      const k = f(m) || 'unknown'
      out[k] = (out[k] ?? 0) + 1
    }
    return Object.fromEntries(Object.entries(out).sort((a, b) => b[1] - a[1]).slice(0, 6))
  }
  // Share of voice is you against your named rivals only; general category talk is not a competitor.
  const voice = tally(all.filter(m => m.about !== 'category'), m => (m.about === 'brand' ? brand.name : m.about.replace('competitor:', '')))
  return {
    brand: brand.name,
    window: `last ${days} days`,
    days,
    mentions_about_you: ours.length,
    sentiment: tally(ours, m => m.sentiment),
    themes: tally(ours, m => m.theme),
    negative_themes: tally(ours.filter(m => m.sentiment === 'negative'), m => m.theme),
    who_is_talking: tally(ours, m => m.voice),
    share_of_voice_mentions_vs_rivals: voice,
    examples: examplesBothSides(ours).map(m => ({ title: m.title, url: m.url, sentiment: m.sentiment, source: hostOf(m.url) })),
    tone_note: toneNote(ours),
  }
}

export type SearchFilters = { text?: string; about?: string; sentiment?: string; intent?: string; theme?: string; days?: number }

/** Smart search over stored mentions: the model turns a question into these filters. */
export async function searchMentions(db: D1Database, brand: Brand, f: SearchFilters) {
  const since = new Date(Date.now() - (f.days ?? 30) * 86_400_000).toISOString()
  const all = (await mentionsSince(db, brand.id, since)).filter(m => m.relevant !== 0)
  const words = (f.text ?? '').toLowerCase().split(/\s+/).filter(w => w.length > 2)
  const aboutWanted = f.about?.toLowerCase()
  const hits = all.filter(
    m =>
      (!words.length || words.some(w => `${m.title} ${m.snippet ?? ''} ${m.theme ?? ''}`.toLowerCase().includes(w))) &&
      (!aboutWanted || m.about.toLowerCase().includes(aboutWanted) || (aboutWanted === brand.name.toLowerCase() && m.about === 'brand')) &&
      (!f.sentiment || m.sentiment === f.sentiment) &&
      (!f.intent || m.intent === f.intent) &&
      (!f.theme || (m.theme ?? '').includes(f.theme.toLowerCase())),
  )
  return {
    total: hits.length,
    items: hits.slice(0, 6).map(m => ({ id: m.id, title: m.title, url: m.url, about: m.about, sentiment: m.sentiment, intent: m.intent, theme: m.theme, at: m.at.slice(0, 10) })),
  }
}

/** Up to 4 examples, with a positive and a negative one first when both exist, so "mixed" is never one-sided. */
function examplesBothSides<T extends { sentiment?: string | null }>(ours: T[]): T[] {
  const pos = ours.find(m => m.sentiment === 'positive')
  const neg = ours.find(m => m.sentiment === 'negative')
  const first = [pos, neg].filter((m): m is T => !!m)
  return [...first, ...ours.filter(m => !first.includes(m))].slice(0, 4)
}
