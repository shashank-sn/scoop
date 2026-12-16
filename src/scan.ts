import { aeoClusters, runAeo } from './aeo'
import { addUsage, dislikedKinds, getQueries, mentionsSince, untagged, type Brand } from './db'
import { detect, titleKey, type Cluster } from './detect'
import type { Env } from './env'
import { enabledSources, search, type Fresh, type RawMention, type Source } from './monid'
import { tagMentions } from './tag'
import { writeFindings } from './write'

// One scan: search every hidden query on the right sources, store new mentions, tag them,
// detect what matters and write findings. The first scan reads a month back; later scans read the last day.

export type ScanResult = {
  newMentions: number
  tagged: number
  findings: { id: number; body: string; kind: string }[]
  costUsd: number
  errors: string[]
}

export async function runScan(env: Env, brand: Brand, opts: { first?: boolean; maxFindings?: number } = {}): Promise<ScanResult> {
  const db = env.DB
  const first = opts.first ?? !brand.last_scan_at
  const fresh: Fresh = first ? 'month' : 'day'
  const sources = enabledSources(env)
  const t0 = Date.now()
  const lap = (label: string) => console.log(`scan ${brand.id} ${label} +${((Date.now() - t0) / 1000).toFixed(1)}s`)
  const queries = await getQueries(db, brand.id)

  // Which sources each kind of query runs on. Web search is costlier and slower to change, so it only
  // runs on the brand in the first scan.
  const plan: { q: string; about: string; source: Source }[] = []
  for (const query of queries) {
    const wanted: Source[] =
      query.about === 'brand' ? ['reddit', 'news', 'x', ...(first ? (['web'] as Source[]) : [])]
      : query.about.startsWith('competitor:') ? ['reddit', 'news', 'x']
      : ['reddit']
    for (const source of wanted) if (sources.includes(source)) plan.push({ q: query.text, about: query.about, source })
  }

  const errors: string[] = []
  let costUsd = 0
  let calls = 0
  const found: (RawMention & { about: string })[] = []
  // AEO/GEO runs beside the social searches: on the first scan and then about once a day.
  const aiDue = !brand.last_ai_at || Date.now() - Date.parse(`${brand.last_ai_at.replace(' ', 'T')}Z`) > 20 * 3_600_000
  const aiQuestions = aiDue ? queries.filter(q => q.about === 'category').map(q => q.text) : []
  const aiRun = aiQuestions.length ? runAeo(env, brand, aiQuestions).catch(() => null) : Promise.resolve(null)
  // Keep one scan inside the Workers Free subrequest budget (50 per invocation).
  plan.splice(aiQuestions.length ? 24 : 30)
  await pool(plan, 10, async step => {
    try {
      const r = await search(env, step.source, step.q, fresh)
      costUsd += r.costUsd
      calls += r.calls
      errors.push(...r.errors)
      found.push(...r.mentions.map(m => ({ ...m, about: step.about })))
    } catch (error) {
      errors.push(`${step.source}:${error instanceof Error ? error.message : 'error'}`)
    }
  })
  lap(`searched ${plan.length} queries`)
  const ai = await aiRun
  if (ai) ((costUsd += ai.costUsd), (calls += ai.calls))
  await addUsage(db, brand.workspace_id, calls, costUsd)

  let newMentions = 0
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
    newMentions += results.reduce((n, r) => n + (r.meta.changes ?? 0), 0)
  }

  const tagged = await tagMentions(env, db, brand, await untagged(db, brand.id, first ? 100 : 80))

  lap(`tagged ${tagged}`)
  const since = new Date(Date.now() - 60 * 86_400_000).toISOString()
  const mentions = (await mentionsSince(db, brand.id, since)).filter(m => m.tagged)
  const disliked = await dislikedKinds(db, brand.workspace_id)
  let clusters = detect(mentions, { now: new Date(), mode: first ? 'snapshot' : 'shift', disliked })
  if (ai?.answers) clusters = [...(await aeoClusters(db, brand)), ...clusters].sort((a, b) => b.score - a.score)
  clusters = await unseen(db, brand.id, clusters)
  const written = await writeFindings(env, brand, clusters.slice(0, opts.maxFindings ?? (first ? 3 : 2)))

  lap(`wrote ${written.length}`)
  const findings: ScanResult['findings'] = []
  for (const w of written) {
    const row = await db
      .prepare('INSERT OR IGNORE INTO finding (workspace_id, brand_id, key, kind, body, evidence) VALUES (?, ?, ?, ?, ?, ?) RETURNING id')
      .bind(brand.workspace_id, brand.id, w.cluster.key, w.cluster.kind, w.body, JSON.stringify(w.cluster.evidence.map(e => e.id)))
      .first<{ id: number }>()
    if (row) findings.push({ id: row.id, body: w.body, kind: w.cluster.kind })
  }
  await db.prepare("UPDATE brand SET last_scan_at = datetime('now') WHERE id = ?").bind(brand.id).run()
  return { newMentions, tagged, findings, costUsd, errors }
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
