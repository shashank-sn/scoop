import { aeoClusters, runAeo } from './aeo'
import { addUsage, dislikedKinds, getQueries, mentionsSince, untagged, type Brand } from '../lib/db'
import { detect, titleKey, type Cluster } from './detect'
import type { Env } from '../env'
import { enabledSources, search, type Fresh, type RawMention, type Source } from './monid'
import { tagMentions } from './tag'
import { writeFindings } from './write'

// One scan: search the hidden queries on the right sources, store new mentions, tag them, detect what
// matters and write findings. A scan runs as two queue jobs, never inside a Keiki turn:
// - fast: the first few searches (reddit first) with short timeouts, tagged and written on the fast
//   model, for one finding. It lands in about 20 seconds.
// - rest: the other searches and the AI answer engines, for the remaining findings.
// Splitting keeps each job well under the Workers Free limit of 50 subrequests per invocation.

type Finding = { id: number; body: string; kind: string }
export type ScanResult = { newMentions: number; tagged: number; findings: Finding[]; costUsd: number; errors: string[] }
export type Phase = 'warm' | 'fast' | 'ai' | 'rest'
type Step = { q: string; about: string; source: Source }
type Found = RawMention & { about: string }

/** Searches in the fast phase. */
const FAST_STEPS = 8
/** Searches in the rest phase; with up to 6 AI answer calls, tagging and writing it stays under 50. */
const REST_STEPS = 20

/** The search plan for a brand, reddit first, so the fast phase reads the fastest source. */
function planFor(queries: { text: string; about: string }[], sources: Source[], first: boolean): Step[] {
  const plan: Step[] = []
  for (const query of queries) {
    const wanted: Source[] =
      query.about === 'brand' ? ['reddit', 'news', 'x', ...(first ? (['web'] as Source[]) : [])]
      : query.about.startsWith('competitor:') ? ['reddit', 'news', 'x']
      : ['reddit']
    for (const source of wanted) if (sources.includes(source)) plan.push({ q: query.text, about: query.about, source })
  }
  return [...plan.filter(s => s.source === 'reddit'), ...plan.filter(s => s.source !== 'reddit')]
}

/**
 * warm: during onboarding, the fast searches run and get tagged before the user says go, so the first
 * finding is only a detect-and-write away. fast with skipSearch uses those warm mentions.
 */
export async function runScan(
  env: Env,
  brand: Brand,
  opts: { phase: Phase; first: boolean; maxFindings?: number; skipSearch?: boolean },
): Promise<ScanResult> {
  const db = env.DB
  const { phase, first } = opts
  const fresh: Fresh = first ? 'month' : 'day'
  const t0 = Date.now()
  const lap = (label: string) => console.log(`scan ${brand.id} ${phase} ${label} +${((Date.now() - t0) / 1000).toFixed(1)}s`)
  const plan = planFor(await getQueries(db, brand.id), enabledSources(env), first)
  const steps = opts.skipSearch ? [] : phase === 'rest' ? plan.slice(FAST_STEPS, FAST_STEPS + REST_STEPS) : plan.slice(0, FAST_STEPS)
  // AEO/GEO runs as its own job (phase 'ai'): the ChatGPT answer is async and polled, which costs
  // subrequests. The rest phase then reads those answers from the database.
  if (phase === 'ai') {
    const questions = (await getQueries(db, brand.id)).filter(q => q.about === 'category').map(q => q.text)
    const r = questions.length ? await runAeo(env, brand, questions, 45_000).catch(() => null) : null
    if (r) await addUsage(db, brand.workspace_id, r.calls, r.costUsd)
    lap(`asked ai engines: ${r?.answers ?? 0} answers`)
    return { newMentions: 0, tagged: 0, findings: [], costUsd: r?.costUsd ?? 0, errors: [] }
  }
  const aiQuestions: string[] = []
  const want = opts.maxFindings ?? (phase === 'fast' ? 1 : first ? 2 : 2)

  const state = { costUsd: 0, calls: 0, errors: [] as string[], newMentions: 0, tagged: 0, findings: [] as Finding[] }
  const found: Found[] = []
  const timeoutMs = phase === 'rest' ? 30_000 : 12_000
  const [, ai] = await Promise.all([
    pool(steps, 10, async step => {
      try {
        const r = await search(env, step.source, step.q, fresh, timeoutMs)
        state.costUsd += r.costUsd
        state.calls += r.calls
        state.errors.push(...r.errors)
        found.push(...r.mentions.map(m => ({ ...m, about: step.about })))
      } catch (error) {
        state.errors.push(`${step.source}:${error instanceof Error ? error.name : 'error'}`)
      }
    }),
    aiQuestions.length
      ? runAeo(env, brand, aiQuestions, 35_000).then(
          r => ((state.costUsd += r.costUsd), (state.calls += r.calls), r),
          () => null,
        )
      : Promise.resolve(null),
  ])
  lap(`searched ${steps.length}${aiQuestions.length ? ' + ai' : ''}`)
  state.newMentions += await store(db, brand, found)
  state.tagged += await tagMentions(env, db, brand, await untagged(db, brand.id, 100))
  lap(`tagged ${state.tagged}`)
  if (phase === 'warm') {
    await addUsage(db, brand.workspace_id, state.calls, state.costUsd)
    return state
  }

  const disliked = await dislikedKinds(db, brand.workspace_id)
  const mentions = (await mentionsSince(db, brand.id, new Date(Date.now() - 60 * 86_400_000).toISOString())).filter(m => m.tagged)
  const aiFresh = phase === 'rest' && !!brand.last_ai_at && Date.now() - Date.parse(`${brand.last_ai_at.replace(' ', 'T')}Z`) < 3 * 3_600_000
  const extra: Cluster[] = aiFresh || ai?.answers ? await aeoClusters(db, brand) : []
  let clusters = [...extra, ...detect(mentions, { now: new Date(), mode: first ? 'snapshot' : 'shift', disliked })].sort((a, b) => b.score - a.score)
  clusters = await unseen(db, brand.id, clusters)
  const written = await writeFindings(env, brand, clusters.slice(0, want), { fast: phase === 'fast' })
  lap(`wrote ${written.length}`)
  for (const w of written) {
    const row = await db
      .prepare('INSERT OR IGNORE INTO finding (workspace_id, brand_id, key, kind, body, evidence) VALUES (?, ?, ?, ?, ?, ?) RETURNING id')
      .bind(brand.workspace_id, brand.id, w.cluster.key, w.cluster.kind, w.body, JSON.stringify(w.cluster.evidence.map(e => e.id)))
      .first<{ id: number }>()
    if (row) state.findings.push({ id: row.id, body: w.body, kind: w.cluster.kind })
  }

  await addUsage(db, brand.workspace_id, state.calls, state.costUsd)
  if (phase === 'rest') {
    await db.prepare("UPDATE brand SET last_scan_at = datetime('now') WHERE id = ?").bind(brand.id).run()
    await env.JOBS.send({ type: 'prep', brandId: brand.id }).catch(() => {})
  }
  return state
}

async function store(db: D1Database, brand: Brand, found: (RawMention & { about: string })[]) {
  let added = 0
  for (let i = 0; i < found.length; i += 50) {
    const results = await db.batch(
      found.slice(i, i + 50).map(m =>
        db
          .prepare(
            `INSERT OR IGNORE INTO mention (workspace_id, brand_id, about, source, url, title_key, title, snippet, author, published_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(brand.workspace_id, brand.id, m.about, m.source, m.url, titleKey(m.title) || m.url, m.title, m.snippet ?? null, m.author ?? null, m.publishedAt ?? null),
      ),
    )
    added += results.reduce((n, r) => n + (r.meta.changes ?? 0), 0)
  }
  return added
}

/** Drops clusters already reported for the same kind, subject and theme in the last 3 days. */
async function unseen(db: D1Database, brandId: number, clusters: Cluster[]) {
  const rows = await db
    .prepare("SELECT key FROM finding WHERE brand_id = ? AND created_at >= datetime('now', '-3 days')")
    .bind(brandId)
    .all<{ key: string }>()
  const seen = new Set(rows.results.map(r => r.key.split(':').slice(0, -1).join(':')))
  return clusters.filter(c => !seen.has(c.key.split(':').slice(0, -1).join(':')))
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]!)
    }),
  )
}

