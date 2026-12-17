import { getBrandById, getWorkspace, logNotice, noticeStats } from '../lib/db'
import type { Env, Job } from '../env'
import { interruptProbability } from '../lib/model'
import { notify } from '../keiki/notify'
import { runScan } from '../scan/scan'
import { claimTick } from './tick'
import { mayInterrupt, reportDue } from './volume'

// Background schedule. Runs from the queue chain in src/schedule/tick.ts (the account has no cron slots), or from
// Cron Triggers if they are ever added back. Every tick (30 minutes):
// - queue a scan for each brand that is due
// - text first about urgent findings, inside their volume rules (src/schedule/volume.ts): right kind, a decision
//   model says it's worth the interruption, not in their quiet hours, under their daily cap
// - send the card report at 9am their time: daily on 'daily', Mondays otherwise
const BRANDS_PER_TICK = 20
const ALERT_NOTE = 'scoop: alert'
export const REPORT_NOTE = 'scoop: report'

export async function scheduled(_cron: string, env: Env) {
  await sweep(env)
}

/** One tick of the queue chain. Stale or duplicate ticks do nothing. */
export async function tickJob(env: Env, token: string) {
  const work = await claimTick(env, token)
  if (!work) return
  await sweep(env)
}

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
  await nudgeHeld(env)
  await reports(env)
}

const FINDINGS_NOTE = 'scoop: findings'

/**
 * One phase of a scan, then the next phase. A scan the user asked for (the first one, or "check now")
 * texts its findings as soon as each phase has one; a background scan goes through the volume rules.
 */
export async function scanJob(env: Env, job: Extract<Job, { type: 'scan' }>) {
  const brand = await getBrandById(env.DB, job.brandId)
  if (!brand) return
  const phase = job.phase ?? 'fast'
  const first = job.first ?? !brand.last_scan_at
  // A fast phase right after a warm one reuses its mentions instead of searching again.
  const warm =
    phase === 'fast' &&
    !!(await env.DB.prepare("SELECT 1 FROM mention WHERE brand_id = ? AND found_at >= datetime('now', '-2 hours') AND tagged = 1 LIMIT 1")
      .bind(brand.id)
      .first())
  const result = await runScan(env, brand, { phase, first, skipSearch: warm && first })
  await logNotice(env.DB, brand.workspace_id, 'phase', `${brand.id}:${phase}:${result.findings.length}`)
  if (phase === 'warm') return
  // fast -> ai (about once a day) -> rest. Each is its own job, under 50 subrequests.
  if (phase === 'fast') {
    const aiDue = !brand.last_ai_at || Date.now() - Date.parse(`${brand.last_ai_at.replace(' ', 'T')}Z`) > 20 * 3_600_000
    await env.JOBS.send({ ...job, type: 'scan', phase: aiDue ? 'ai' : 'rest', first })
  }
  if (phase === 'ai') return void (await env.JOBS.send({ ...job, type: 'scan', phase: 'rest', first }))
  if (job.asked) {
    // The turn that started the scan may already have shown the finding; text only what is still waiting.
    const waiting = await env.DB.prepare('SELECT count(*) AS n FROM finding WHERE brand_id = ? AND delivered_at IS NULL').bind(brand.id).first<{ n: number }>()
    if (result.findings.length && waiting?.n) {
      const ws = await getWorkspace(env.DB, brand.workspace_id)
      if (ws) {
        const res = await notify(env, ws.agent_id, brand.workspace_id, FINDINGS_NOTE)
        await logNotice(env.DB, brand.workspace_id, 'findings', res)
        console.log('findings notice', brand.workspace_id, res)
      }
    }
    return
  }
  await maybeAlert(env, brand.workspace_id)
}

/** During onboarding: search and tag ahead, so the first finding is ready the moment they say go. */
export async function warmScan(env: Env, brandId: number) {
  await env.JOBS.send({ type: 'scan', brandId, phase: 'warm', first: true })
}

/** Starts a scan the user asked for. Returns at once; findings arrive as their own texts. */
export async function startScan(env: Env, brandId: number, first: boolean) {
  // Counts as scanned now, so the background sweep doesn't start a second scan alongside this one.
  await env.DB.prepare("UPDATE brand SET last_scan_at = datetime('now') WHERE id = ?").bind(brandId).run()
  await env.JOBS.send({ type: 'scan', brandId, phase: 'fast', first, asked: true })
}

/** Urgent findings held back by quiet hours or the cap go out once the window opens. */
async function nudgeHeld(env: Env) {
  const rows = await env.DB.prepare(
    `SELECT DISTINCT workspace_id FROM finding WHERE delivered_at IS NULL AND created_at >= datetime('now', '-24 hours') LIMIT 20`,
  ).all<{ workspace_id: string }>()
  for (const r of rows.results) await maybeAlert(env, r.workspace_id)
}

async function maybeAlert(env: Env, workspaceId: string) {
  const ws = await getWorkspace(env.DB, workspaceId)
  if (!ws) return
  const pending = (
    await env.DB.prepare(
      `SELECT f.kind, f.body, b.name, b.sells, b.buyer FROM finding f JOIN brand b ON b.id = f.brand_id
       WHERE f.workspace_id = ? AND f.delivered_at IS NULL AND f.created_at >= datetime('now', '-24 hours')`,
    )
      .bind(workspaceId)
      .all<{ kind: string; body: string; name: string; sells: string; buyer: string }>()
  ).results
  if (!pending.length) return
  const { recent } = await noticeStats(env.DB, workspaceId, 'alert')
  const gate = mayInterrupt({ mode: ws.alerts, tz: ws.tz, now: new Date(), sentToday: recent, kinds: pending.map(p => p.kind) })
  if (!gate.ok) return console.log('alert_held', workspaceId, gate.why)
  // A decision model gets the last word on interrupting someone; without one, the rules above decide.
  const b = pending[0]!
  const edge = ws.profile.edge ? ` Their edge: ${ws.profile.edge}.` : ''
  const p = await interruptProbability(env, `Brand: ${b.name}, sells ${b.sells} to ${b.buyer}.${edge}\n${pending.map(f => f.body).join('\n\n')}`)
  console.log('interrupt', workspaceId, p)
  if (p !== null && p < 0.55) return
  const result = await notify(env, ws.agent_id, workspaceId, ALERT_NOTE)
  await logNotice(env.DB, workspaceId, 'alert', result)
  console.log('notice', workspaceId, result)
}

/** The card report, at 9am their time. */
async function reports(env: Env) {
  const rows = await env.DB.prepare(
    `SELECT DISTINCT w.id FROM workspace w JOIN brand b ON b.workspace_id = w.id WHERE b.confirmed = 1 AND w.alerts != 'off' LIMIT 200`,
  ).all<{ id: string }>()
  for (const { id } of rows.results) {
    const ws = await getWorkspace(env.DB, id)
    if (!ws) continue
    const { hoursSinceLast } = await noticeStats(env.DB, id, 'report', 24)
    if (!reportDue({ mode: ws.alerts, tz: ws.tz, now: new Date(), hoursSinceLast })) continue
    const result = await notify(env, ws.agent_id, id, REPORT_NOTE)
    await logNotice(env.DB, id, 'report', result)
    console.log('report notice', id, result)
  }
}
