import { aeoClusters, runAeo } from './aeo'
import { addUsage, dislikedKinds, getQueries, mentionsSince, untagged, type Brand } from './db'
import { detect, titleKey, type Cluster } from './detect'
import type { Env } from './env'
import { enabledSources, search, type Fresh, type RawMention, type Source } from './monid'
import { tagMentions } from './tag'
import { writeFindings } from './write'

// One scan: search the hidden queries on the right sources, store new mentions, tag them, detect what
// matters and write findings. The first scan reads a month back and runs in two waves so the first
// finding reaches the phone in under half a minute: a fast wave (reddit only, short timeouts, one
// finding), with everything else (news, web, X, AI answer engines) for the rest.

export type Finding = { id: number; body: string; kind: string }
export type ScanResult = { newMentions: number; tagged: number; findings: Finding[]; costUsd: number; errors: string[] }
type Step = { q: string; about: string; source: Source }

export async function runScan(
  env: Env,
  brand: Brand,
  opts: { first?: boolean; maxFindings?: number; onFinding?: (f: Finding) => Promise<void> } = {},
): Promise<ScanResult> {
  const db = env.DB
  const first = opts.first ?? !brand.last_scan_at
  const fresh: Fresh = first ? 'month' : 'day'
  const sources = enabledSources(env)
  const t0 = Date.now()
  const lap = (label: string) => console.log(`scan ${brand.id} ${label} +${((Date.now() - t0) / 1000).toFixed(1)}s`)
  const queries = await getQueries(db, brand.id)
  const max = opts.maxFindings ?? (first ? 3 : 2)

  const plan: Step[] = []
  for (const query of queries) {
    const wanted: Source[] =
      query.about === 'brand' ? ['reddit', 'news', 'x', ...(first ? (['web'] as Source[]) : [])]
      : query.about.startsWith('competitor:') ? ['reddit', 'news', 'x']
      : ['reddit']
    for (const source of wanted) if (sources.includes(source)) plan.push({ q: query.text, about: query.about, source })
  }
  // AEO/GEO: on the first scan and then about once a day.
  const aiDue = !brand.last_ai_at || Date.now() - Date.parse(`${brand.last_ai_at.replace(' ', 'T')}Z`) > 20 * 3_600_000
  const aiQuestions = aiDue ? queries.filter(q => q.about === 'category').map(q => q.text) : []
  // Keep one scan inside the Workers Free subrequest budget (50 per invocation).
  plan.splice(aiQuestions.length ? 24 : 30)

  const state = { costUsd: 0, calls: 0, errors: [] as string[], newMentions: 0, tagged: 0, findings: [] as Finding[], told: new Set<string>() }
  const disliked = await dislikedKinds(db, brand.workspace_id)

  type Found = RawMention & { about: string }
  // Starts the searches at once; the caller awaits the result when it needs it.
  const gather = async (steps: Step[], timeoutMs: number) => {
    const found: Found[] = []
    await pool(steps, 10, async step => {
      try {
        const r = await search(env, step.source, step.q, fresh, timeoutMs)
        state.costUsd += r.costUsd
        state.calls += r.calls
        state.errors.push(...r.errors)
        found.push(...r.mentions.map(m => ({ ...m, about: step.about })))
      } catch (error) {
        state.errors.push(`${step.source}:${error instanceof Error ? error.name : 'error'}`)
      }
    })
    lap(`searched ${steps.length}`)
    return found
  }
  const digest = async (found: Found[], extra: Cluster[], want: number, fast = false) => {
    if (want <= 0) return
    state.newMentions += await store(db, brand, found)
    state.tagged += await tagMentions(env, db, brand, await untagged(db, brand.id, 100))
    lap(`tagged ${state.tagged}`)
    const mentions = (await mentionsSince(db, brand.id, new Date(Date.now() - 60 * 86_400_000).toISOString())).filter(m => m.tagged)
    let clusters = [...extra, ...detect(mentions, { now: new Date(), mode: first ? 'snapshot' : 'shift', disliked })].sort((a, b) => b.score - a.score)
    clusters = (await unseen(db, brand.id, clusters)).filter(c => !state.told.has(c.about))
    const written = await writeFindings(env, brand, clusters.slice(0, want), { fast })
    lap(`wrote ${written.length}`)
    for (const w of written) {
      const row = await db
        .prepare('INSERT OR IGNORE INTO finding (workspace_id, brand_id, key, kind, body, evidence) VALUES (?, ?, ?, ?, ?, ?) RETURNING id')
        .bind(brand.workspace_id, brand.id, w.cluster.key, w.cluster.kind, w.body, JSON.stringify(w.cluster.evidence.map(e => e.id)))
        .first<{ id: number }>()
      if (!row) continue
      const f = { id: row.id, body: w.body, kind: w.cluster.kind }
      state.findings.push(f)
      state.told.add(w.cluster.about)
      await opts.onFinding?.(f)
    }
  }
  const aeo = (timeoutMs: number) =>
    aiQuestions.length
      ? runAeo(env, brand, aiQuestions, timeoutMs).then(
          r => ((state.costUsd += r.costUsd), (state.calls += r.calls), r),
          () => null,
        )
      : Promise.resolve(null)

  if (first && opts.onFinding) {
    // Wave 1: the first six reddit searches with short timeouts, tagged and written on the fast model,
    // for one finding. Everything else (news, web, X, the rest of reddit, AI answer engines) starts at
    // the same time behind it, so wave 2 is mostly done by the time wave 1 lands.
    const reddit = plan.filter(s => s.source === 'reddit')
    const fastSteps = reddit.slice(0, 6)
    const fastFound = gather(fastSteps, 10_000)
    const restFound = gather(plan.filter(s => !fastSteps.includes(s)), 25_000)
    const aiRun = aeo(30_000)
    await digest(await fastFound, [], 1, true)
    const [rest, ai] = await Promise.all([restFound, aiRun])
    await digest(rest, ai?.answers ? await aeoClusters(db, brand) : [], max - state.findings.length)
  } else {
    const [found, ai] = await Promise.all([gather(plan, 55_000), aeo(80_000)])
    await digest(found, ai?.answers ? await aeoClusters(db, brand) : [], max)
  }

  await addUsage(db, brand.workspace_id, state.calls, state.costUsd)
  await db.prepare("UPDATE brand SET last_scan_at = datetime('now') WHERE id = ?").bind(brand.id).run()
  return { newMentions: state.newMentions, tagged: state.tagged, findings: state.findings, costUsd: state.costUsd, errors: state.errors }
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
