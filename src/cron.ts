import { getBrandById } from './db'
import type { Env } from './env'
import { interruptProbability } from './model'
import { notify } from './notify'
import { runScan } from './scan'
import { claimDigest, claimTick } from './tick'

// Background schedule. Runs from the queue chain in src/tick.ts (the account has no cron slots), or from
// Cron Triggers if they are ever added back; the daily brief is claimed once a day either way.
// - every 30 minutes: queue a scan for each brand that is due; text first only for urgent findings
// - 03:30 UTC (9:00 IST): daily texts for workspaces on daily alerts, Mondays for weekly
const URGENT = new Set(['leak', 'rival_heat', 'opening', 'sentiment_drop', 'ai_gap', 'ai_rival_rise'])
const BRANDS_PER_TICK = 20

export async function scheduled(cron: string, env: Env) {
  if (cron === '30 3 * * *') return (await claimDigest(env)) ? digest(env) : undefined
  return sweep(env)
}

/** One tick of the queue chain. Stale or duplicate ticks do nothing. */
export async function tickJob(env: Env, token: string) {
  const work = await claimTick(env, token)
  if (!work) return
  await sweep(env)
  if (work.digest) await digest(env)
}

/** Queue a scan job for every brand that is due. */
async function sweep(env: Env) {
  const due = await env.DB.prepare(
    `SELECT b.id FROM brand b JOIN workspace w ON w.id = b.workspace_id
     WHERE b.confirmed = 1 AND w.alerts != 'off' AND (b.last_scan_at IS NULL OR b.last_scan_at <= datetime('now', '-25 minutes'))
     ORDER BY b.last_scan_at ASC LIMIT ?`,
  )
    .bind(BRANDS_PER_TICK)
    .all<{ id: number }>()
  // One queue job per brand, so each scan gets its own time and subrequest budget.
  if (due.results.length) await env.JOBS.sendBatch(due.results.map(({ id }) => ({ body: { type: 'scan' as const, brandId: id } })))
}

/** A background scan. Texts first only for urgent findings, and only when the user asked for that. */
export async function scanJob(env: Env, brandId: number) {
  const brand = await getBrandById(env.DB, brandId)
  if (!brand) return
  const result = await runScan(env, brand)
  const urgent = result.findings.filter(f => URGENT.has(f.kind))
  if (!urgent.length) return
  // A decision model gets the last word on interrupting someone; without one, urgent kinds text.
  const p = await interruptProbability(env, `Brand: ${brand.name}, sells ${brand.sells} to ${brand.buyer}.\n${urgent.map(f => f.body).join('\n\n')}`)
  console.log('interrupt', brandId, p)
  if (p !== null && p < 0.55) return
  const ws = await env.DB.prepare('SELECT agent_id, alerts FROM workspace WHERE id = ?').bind(brand.workspace_id).first<{ agent_id: string; alerts: string }>()
  if (ws?.alerts === 'urgent') console.log('notice', brandId, await notify(env, ws.agent_id, brand.workspace_id, 'scoop: something needs a look'))
}

async function digest(env: Env) {
  const monday = new Date().getUTCDay() === 1
  const rows = await env.DB.prepare(
    `SELECT DISTINCT w.id, w.agent_id FROM workspace w JOIN finding f ON f.workspace_id = w.id
     WHERE f.delivered_at IS NULL AND (w.alerts IN ('daily', 'urgent') OR (w.alerts = 'weekly' AND ?))`,
  )
    .bind(monday ? 1 : 0)
    .all<{ id: string; agent_id: string }>()
  for (const ws of rows.results) console.log('digest notice', ws.id, await notify(env, ws.agent_id, ws.id, 'scoop: daily brief'))
}
