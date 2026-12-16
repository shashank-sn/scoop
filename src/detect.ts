// Finds what is worth a founder's attention in tagged mentions. Pure, so it is unit tested
// without a database or a model (test/detect.test.mjs).
//
// Two families of signal, matching the product story:
// - customer side: your customers complaining or leaving (leak), rivals' customers leaving (opening),
//   buyers asking for a recommendation (demand), your fans (praise), a sentiment slide (sentiment_drop)
// - rival side: a competitor suddenly getting talked about a lot (rival_heat)

export type TaggedMention = {
  id: number
  about: string // brand | competitor:<name> | category
  url: string
  title: string
  author?: string | null
  at: string // ISO time, published or found
  sentiment?: string | null
  intent?: string | null
  theme?: string | null
  voice?: string | null
  relevant?: number | null
}

export type Kind = 'leak' | 'opening' | 'demand' | 'rival_heat' | 'sentiment_drop' | 'praise' | 'ai_gap' | 'ai_rival_rise' | 'ai_lead'

export type Cluster = {
  key: string
  kind: Kind
  about: string
  theme: string
  score: number
  recent: number
  baseline: number
  negative: number
  voices: Record<string, number>
  seeding: string[] // authors who repeat inside the cluster: possible seeding, an inference
  evidence: TaggedMention[]
}

export type DetectOptions = {
  now: Date
  /** snapshot: first look, whole window counts as recent. shift: last 48h against the 30 days before. */
  mode: 'snapshot' | 'shift'
  /** kinds the user disliked recently; they rank lower */
  disliked?: Partial<Record<Kind, number>>
}

const DAY = 86_400_000
const WEIGHT: Record<Kind, number> = { leak: 3, opening: 2.5, rival_heat: 2.2, sentiment_drop: 2.5, demand: 2, praise: 1, ai_gap: 3, ai_rival_rise: 3, ai_lead: 1 }

export function detect(all: TaggedMention[], opts: DetectOptions): Cluster[] {
  const now = opts.now.getTime()
  const mentions = all.filter(m => m.relevant !== 0)
  const recentCut = opts.mode === 'snapshot' ? now - 30 * DAY : now - 2 * DAY
  const baseCut = recentCut - 30 * DAY
  const isRecent = (m: TaggedMention) => time(m) >= recentCut
  const isBase = (m: TaggedMention) => time(m) < recentCut && time(m) >= baseCut
  const min = opts.mode === 'snapshot' ? 1 : 2
  const day = new Date(now).toISOString().slice(0, 10)
  const out: Cluster[] = []

  const push = (kind: Kind, about: string, group: TaggedMention[], baseline: number, extra = 0) => {
    const theme = topTheme(group)
    const voices = count(group.map(m => m.voice || 'unknown'))
    // Repeated people (not outlets or bots) inside one cluster may be seeding. It's an inference.
    // Only recommendations can be seeded; people asking or complaining twice are just people.
    const people = group.filter(m => m.intent === 'recommending' && m.author && !/automoderator|\[deleted\]/i.test(m.author) && m.voice !== 'press' && m.voice !== 'vendor')
    const authors = count(people.map(m => m.author!))
    const seeding = Object.entries(authors).filter(([, n]) => n >= 2).map(([a]) => a)
    const negative = group.filter(m => m.sentiment === 'negative').length
    const penalty = Math.pow(0.4, opts.disliked?.[kind] ?? 0)
    out.push({
      key: `${kind}:${about}:${theme}:${day}`,
      kind,
      about,
      theme,
      score: (WEIGHT[kind] * group.length + extra) * penalty,
      recent: group.length,
      baseline,
      negative,
      voices,
      seeding,
      evidence: [...group].sort((a, b) => time(b) - time(a)).slice(0, 5),
    })
  }

  for (const [about, group] of Object.entries(groupBy(mentions, m => m.about))) {
    const recent = group.filter(isRecent)
    const base = group.filter(isBase)
    // Findings come from people with skin in the game: buyers, users and switchers. Vendors, press and
    // showcase pages (a landing page in a design gallery) don't count as complaints or praise.
    const person = (m: TaggedMention) => m.voice !== 'vendor' && m.voice !== 'press'
    const unhappy = recent.filter(m => person(m) && (m.intent === 'switching' || m.intent === 'complaining' || (m.sentiment === 'negative' && m.intent !== 'announcing')))

    if (about === 'brand') {
      if (unhappy.length >= min) push('leak', about, unhappy, base.filter(m => m.sentiment === 'negative').length)
      const fans = recent.filter(m => person(m) && m.intent === 'recommending')
      if (fans.length >= Math.max(2, min)) push('praise', about, fans, 0)
      if (opts.mode === 'shift' && recent.length >= 4 && base.length >= 4) {
        const share = (ms: TaggedMention[]) => ms.filter(m => m.sentiment === 'negative').length / ms.length
        const drop = share(recent) - share(base)
        if (drop >= 0.25) push('sentiment_drop', about, recent.filter(m => m.sentiment === 'negative'), base.length, drop * 10)
      }
    } else if (about.startsWith('competitor:')) {
      if (unhappy.length >= min) push('opening', about, unhappy, 0)
      // Heat: in shift mode, compare the 48h rate with the 30-day daily rate. In a snapshot there is no
      // baseline, so only a crowd (5+) counts.
      const perDayBase = base.length / 30
      const hot =
        opts.mode === 'snapshot' ? recent.length >= 5 : recent.length >= 4 && recent.length / 2 >= Math.max(1, perDayBase) * 3
      if (hot) push('rival_heat', about, recent, base.length)
    } else {
      const asking = recent.filter(m => m.intent === 'asking' || m.intent === 'comparing')
      if (asking.length >= min) push('demand', about, asking, 0)
    }
  }
  out.sort((a, b) => b.score - a.score)
  // One story, one finding: one cluster per subject, and none whose evidence is mostly in a higher-ranked one.
  const kept: Cluster[] = []
  for (const c of out) {
    const ids = new Set(c.evidence.map(e => e.id))
    const dup = kept.some(k => k.about === c.about || k.evidence.filter(e => ids.has(e.id)).length >= Math.ceil(ids.size / 2))
    if (!dup) kept.push(c)
  }
  return kept
}

const time = (m: TaggedMention) => Date.parse(m.at) || 0

function groupBy<T>(items: T[], key: (t: T) => string) {
  const out: Record<string, T[]> = {}
  for (const item of items) (out[key(item)] ??= []).push(item)
  return out
}

function count(values: string[]) {
  const out: Record<string, number> = {}
  for (const v of values) out[v] = (out[v] ?? 0) + 1
  return out
}

function topTheme(group: TaggedMention[]) {
  const counts = Object.entries(count(group.map(m => (m.theme || 'general').toLowerCase())))
  return counts.sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'general'
}

/** Short lowercase key for de-duplicating syndicated copies of one story. */
export function titleKey(title: string) {
  return title.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120)
}
