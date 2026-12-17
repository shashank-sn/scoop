import { getBrandById, getWorkspace, logNotice, noticeStats, sqliteMs } from '../lib/db'
import type { Env, Job } from '../env'
import { decideEach } from '../lib/model'
import { notify } from '../keiki/notify'
import { runScan } from '../scan/scan'
import { claimTick } from './tick'
import { alertGate, MIN_BAR, pickAlert, reportDue } from './volume'

// Background jobs. The sweep runs on every link of the queue chain in src/schedule/tick.ts (the account
// has no cron slots). Every tick (30 minutes):
// - queue a scan for each brand that is due
// - text first about the one finding a decision model says needs a move this week, inside their volume rules
//   (src/schedule/volume.ts): not paused, not in their quiet hours, under their daily cap, never the same finding twice
// - send the report link in their slot: weekly on the day and hour they agreed to (Monday 9am by default), daily on 'daily'
const BRANDS_PER_TICK = 20
export const ALERT_NOTE = 'scoop: alert'
export const REPORT_NOTE = 'scoop: report'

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
  const result = await runScan(env, brand, { phase, first, skipSearch: warm && first, asked: job.asked })
  await logNotice(env.DB, brand.workspace_id, 'phase', `${brand.id}:${phase}:${result.findings.length}`)
  if (phase === 'warm') return
  // fast -> ai (about once a day) -> rest. Each is its own job, under 50 subrequests.
  if (phase === 'fast') {
    const aiDue = !brand.last_ai_at || Date.now() - sqliteMs(brand.last_ai_at) > 20 * 3_600_000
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

/** Findings held back by quiet hours, a pause or the cap get another look once the window opens. */
async function nudgeHeld(env: Env) {
  const rows = await env.DB.prepare(
    `SELECT workspace_id FROM finding WHERE delivered_at IS NULL AND to_text = 0 AND created_at >= datetime('now', '-24 hours')
     AND (score IS NULL OR score >= ${MIN_BAR}) GROUP BY workspace_id ORDER BY max(created_at) DESC LIMIT 20`,
  ).all<{ workspace_id: string }>()
  for (const r of rows.results) await maybeAlert(env, r.workspace_id)
}

/**
 * A proactive alert: the one background finding that clears their bar, texted on its own. Findings are scored once
 * by the decision model ("act on this within 7 days?") and the score is kept, so a finding is never re-asked about.
 * The pick is claimed (to_text = 1) before the notice, so it can't be alerted twice; if the notice turn is held back
 * it goes out after their next reply instead.
 */
export async function maybeAlert(env: Env, workspaceId: string, now = new Date()) {
  const ws = await getWorkspace(env.DB, workspaceId)
  if (!ws) return
  const pending = (
    await env.DB.prepare(
      `SELECT f.id, f.kind, f.body, f.score FROM finding f
       WHERE f.workspace_id = ? AND f.delivered_at IS NULL AND f.to_text = 0 AND f.created_at >= datetime('now', '-24 hours') ORDER BY f.id`,
    )
      .bind(workspaceId)
      .all<{ id: number; kind: string; body: string; score: number | null }>()
  ).results
  if (!pending.length) return
  const { recent } = await noticeStats(env.DB, workspaceId, 'alert')
  const gate = alertGate({ mode: ws.alerts, tz: ws.tz, now, sentToday: recent, pausedUntil: ws.paused_until })
  if (!gate.ok) return console.log('alert_held', workspaceId, gate.why)
  const fresh = pending.filter(p => p.score === null)
  if (fresh.length) {
    const brand = await env.DB.prepare('SELECT name, sells, buyer FROM brand WHERE workspace_id = ? ORDER BY id DESC LIMIT 1')
      .bind(workspaceId)
      .first<{ name: string; sells: string | null; buyer: string | null }>()
    const p = ws.profile
    const state = [`${brand?.name ?? 'The brand'} sells ${brand?.sells ?? 'unknown'} to ${brand?.buyer ?? 'unknown'}.`, p.icp && `Ideal customer: ${p.icp}.`, p.edge && `Their edge: ${p.edge}.`, p.loses_to && `They lose deals to: ${p.loses_to}.`]
      .filter(Boolean)
      .join(' ')
    const scores = await decideEach(
      env,
      `Market intelligence for ${state}`,
      `Does the ${brand?.name ?? 'brand'} team need to act on this finding within the next 7 days to win or keep buyers? Answer no for news that needs no move.`,
      fresh.map(f => f.body.replace(/https?:\/\/\S+/g, '').trim()),
    )
    if (scores) {
      for (const [k, f] of fresh.entries()) {
        f.score = scores[k] ?? null
        if (f.score !== null) await env.DB.prepare('UPDATE finding SET score = ? WHERE id = ?').bind(f.score, f.id).run()
      }
    }
  }
  const pick = pickAlert(pending, ws.alerts)
  console.log('alert_pick', workspaceId, JSON.stringify(pending.map(p => [p.id, p.kind, p.score])), pick?.id ?? 'none')
  if (!pick) return
  const claimed = await env.DB.prepare('UPDATE finding SET to_text = 1 WHERE id = ? AND to_text = 0').bind(pick.id).run()
  if (claimed.meta.changes !== 1) return
  const result = await notify(env, ws.agent_id, workspaceId, `${ALERT_NOTE} ${pick.id}`)
  await logNotice(env.DB, workspaceId, 'alert', `${pick.id} ${result}`)
  console.log('notice', workspaceId, result)
}

/** The report link, in their slot. */
async function reports(env: Env) {
  const rows = await env.DB.prepare(
    `SELECT DISTINCT w.id FROM workspace w JOIN brand b ON b.workspace_id = w.id WHERE b.confirmed = 1 AND w.alerts != 'off' LIMIT 200`,
  ).all<{ id: string }>()
  for (const { id } of rows.results) {
    const ws = await getWorkspace(env.DB, id)
    if (!ws) continue
    const { hoursSinceLast } = await noticeStats(env.DB, id, 'report', 24)
    if (!reportDue({ mode: ws.alerts, schedule: ws.schedule, tz: ws.tz, now: new Date(), hoursSinceLast, pausedUntil: ws.paused_until })) continue
    const result = await notify(env, ws.agent_id, id, REPORT_NOTE)
    await logNotice(env.DB, id, 'report', result)
    console.log('report notice', id, result)
  }
}
