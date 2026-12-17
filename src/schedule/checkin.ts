import { getBrand, getWorkspace, logNotice, type Brand } from '../lib/db'
import type { Env, Job } from '../env'
import { notify } from '../keiki/notify'
import { DAILY_CAP, isQuiet, type AlertMode } from './volume'

// The check-in. When Scoop asks an onboarding question and they go quiet, Scoop texts once, a few minutes
// later, offering to start the research with what it already knows. A yes starts the first scan.
// - one nudge per conversation, ever (sent_at is set once)
// - any reply from them cancels a pending nudge (the token is cleared, so the delayed job does nothing)
// - never in their quiet hours, and it counts against the same daily cap as alerts
// Runs on the queue with a delay, like the tick chain: the account has no cron slots.

/** How long Scoop waits for an answer before checking in. */
export const CHECKIN_SECONDS = 210
export const CHECKIN_NOTE = 'scoop: check-in'
const SENT = 'sent'

type Row = { token: string | null; sent_at: string | null }
const row = (db: D1Database, workspaceId: string) => db.prepare('SELECT token, sent_at FROM checkin WHERE workspace_id = ?').bind(workspaceId).first<Row>()

/** Clears a pending check-in: they replied. */
export async function cancelCheckin(db: D1Database, workspaceId: string) {
  await db.prepare('UPDATE checkin SET token = NULL WHERE workspace_id = ? AND token IS NOT NULL').bind(workspaceId).run()
}

/** True when the last thing in the chat is Scoop's check-in (they haven't answered anything since). */
export async function checkinOpen(db: D1Database, workspaceId: string) {
  return (await row(db, workspaceId))?.token === SENT
}

/** Schedules the one check-in, unless this conversation already had it. */
export async function scheduleCheckin(env: Env, workspaceId: string, now = Date.now()) {
  const current = await row(env.DB, workspaceId)
  if (current?.sent_at) return false
  const seconds = Number(env.SCOOP_CHECKIN_SECONDS) > 0 ? Number(env.SCOOP_CHECKIN_SECONDS) : CHECKIN_SECONDS
  const token = crypto.randomUUID()
  await env.DB.prepare(
    `INSERT INTO checkin (workspace_id, token, due_at) VALUES (?, ?, ?)
     ON CONFLICT (workspace_id) DO UPDATE SET token = excluded.token, due_at = excluded.due_at WHERE checkin.sent_at IS NULL`,
  )
    .bind(workspaceId, token, now + seconds * 1000)
    .run()
  await env.JOBS.send({ type: 'checkin', workspaceId, token }, { delaySeconds: seconds })
  return true
}

/** Whether a check-in may go out now: their volume mode allows texting first, not quiet hours, under the cap. */
export function checkinGate(o: { mode: string; tz: string; now: Date; sentToday: number }) {
  const cap = DAILY_CAP[o.mode as AlertMode] ?? 0
  if (!cap) return { ok: false, why: 'mode_never_texts_first' }
  if (isQuiet(o.tz, o.now)) return { ok: false, why: 'quiet_hours' }
  if (o.sentToday >= cap) return { ok: false, why: 'daily_cap' }
  return { ok: true, why: 'ok' }
}

/** The delayed job. Does nothing if they replied, onboarding finished, or a nudge already went out. */
export async function checkinJob(env: Env, job: Extract<Job, { type: 'checkin' }>, now = new Date()) {
  const { workspaceId, token } = job
  const current = await row(env.DB, workspaceId)
  if (!current || current.token !== token || current.sent_at) return console.log('checkin_stale', workspaceId)
  const [ws, brand] = await Promise.all([getWorkspace(env.DB, workspaceId), getBrand(env.DB, workspaceId)])
  if (!ws || brand?.confirmed) return console.log('checkin_not_needed', workspaceId)
  const sent = await env.DB.prepare(
    "SELECT count(*) AS n FROM notice WHERE workspace_id = ? AND kind IN ('alert', 'nudge') AND sent_at >= datetime('now', '-24 hours')",
  )
    .bind(workspaceId)
    .first<{ n: number }>()
  const gate = checkinGate({ mode: ws.alerts, tz: ws.tz, now, sentToday: sent?.n ?? 0 })
  if (!gate.ok) {
    await logNotice(env.DB, workspaceId, 'checkin', `held:${gate.why}`)
    return console.log('checkin_held', workspaceId, gate.why)
  }
  // Claim it: only one job can flip the token, and sent_at makes it the last nudge for this conversation.
  const claimed = await env.DB.prepare("UPDATE checkin SET token = ?, sent_at = datetime('now') WHERE workspace_id = ? AND token = ? AND sent_at IS NULL")
    .bind(SENT, workspaceId, token)
    .run()
  if (claimed.meta.changes !== 1) return
  const result = await notify(env, ws.agent_id, workspaceId, CHECKIN_NOTE)
  await logNotice(env.DB, workspaceId, 'nudge', result)
  console.log('checkin_sent', workspaceId, result)
}

/**
 * The nudge itself, in Scoop's voice. No model call: it has to be instant and can't go wrong.
 * told: they already named their company or site, even if Scoop hasn't saved a brand yet.
 */
export function nudgeText(brand: Pick<Brand, 'name' | 'competitors'> | null, told = false) {
  if (!brand && told) brand = { name: '', competitors: [] }
  if (!brand) return "no rush, i'm not going anywhere. whenever you're back, tell me what you're building (a site works too) and i'll start snooping"
  const rivals = brand.competitors.slice(0, 3)
  const who = rivals.length ? `${rivals.length > 1 ? `${rivals.slice(0, -1).join(', ')} and ${rivals.at(-1)}` : rivals[0]}` : 'your competitors'
  return `no rush on that one. want me to start digging into ${who} and what buyers in your space are asking for while you think? say yes and i'm on it`
}

/** Model context for the reply after a check-in: a yes means start with what Scoop already knows. */
export const CHECKIN_CONTEXT =
  'A few minutes ago you checked in, offering to start researching their competitors and buyer demand with what you already know. ' +
  'If their reply is a yes (yes, sure, go, ok, do it), call save_brand with what you know, confirmed=true and start_now=true. ' +
  'If they answered your earlier question instead, react to it and carry on getting to know them.'
