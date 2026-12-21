import { guessTz, type ReportSchedule } from '../schedule/volume'
import type { TaggedMention } from '../scan/detect'

export type Brand = {
  id: number
  workspace_id: string
  name: string
  url: string | null
  sells: string | null
  buyer: string | null
  competitors: string[]
  confirmed: number
  last_scan_at: string | null
  last_ai_at: string | null
}

export type Query = { id: number; brand_id: number; text: string; about: string }

export async function ensureWorkspace(db: D1Database, id: string, agentId: string) {
  await db.prepare('INSERT INTO workspace (id, agent_id) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET agent_id = excluded.agent_id').bind(id, agentId).run()
}

export type Profile = {
  name?: string
  role?: string
  edge?: string
  loses_to?: string
  worries?: string
  icp?: string
  [k: string]: string | undefined
}

export type Workspace = {
  id: string
  agent_id: string
  alerts: string
  notes: string[]
  profile: Profile
  tz: string
  /** The weekly report slot in their local time, and whether they said yes (src/schedule/volume.ts). */
  schedule: ReportSchedule
  /** D1 UTC datetime until which Scoop texts nothing first ("pause"), or null. */
  paused_until: string | null
}

export async function getWorkspace(db: D1Database, id: string): Promise<Workspace | null> {
  const row = await db
    .prepare('SELECT id, agent_id, alerts, notes, profile, tz, report_status, report_day, report_hour, paused_until FROM workspace WHERE id = ?')
    .bind(id)
    .first<{ id: string; agent_id: string; alerts: string; notes: string; profile: string; tz: string | null; report_status: string; report_day: number; report_hour: number; paused_until: string | null }>()
  if (!row) return null
  return {
    id: row.id,
    agent_id: row.agent_id,
    alerts: row.alerts,
    notes: JSON.parse(row.notes || '[]'),
    profile: JSON.parse(row.profile || '{}'),
    tz: row.tz || guessTz(row.id),
    schedule: { status: row.report_status, day: row.report_day, hour: row.report_hour },
    paused_until: row.paused_until,
  }
}

/** Saves the weekly report answer. Day and hour are local; null keeps the current value. */
export async function setSchedule(db: D1Database, id: string, s: { status: 'asked' | 'on' | 'off'; day?: number | null; hour?: number | null }) {
  await db
    .prepare('UPDATE workspace SET report_status = ?, report_day = coalesce(?, report_day), report_hour = coalesce(?, report_hour) WHERE id = ?')
    .bind(s.status, s.day ?? null, s.hour ?? null, id)
    .run()
}

/** "pause" for some days, or null to resume. */
export async function setPause(db: D1Database, id: string, days: number | null) {
  await db.prepare("UPDATE workspace SET paused_until = CASE WHEN ? IS NULL THEN NULL ELSE datetime('now', ?) END WHERE id = ?").bind(days, `+${days ?? 0} days`, id).run()
}

/** Merges what they told Scoop into their profile. Empty values are ignored. */
export async function saveProfile(db: D1Database, id: string, patch: Profile) {
  const ws = await getWorkspace(db, id)
  const next = { ...(ws?.profile ?? {}) }
  for (const [k, v] of Object.entries(patch)) if (v && v.trim()) next[k] = v.trim().slice(0, 300)
  await db.prepare('UPDATE workspace SET profile = ? WHERE id = ?').bind(JSON.stringify(next), id).run()
  return next
}

export async function setTz(db: D1Database, id: string, tz: string) {
  await db.prepare('UPDATE workspace SET tz = ? WHERE id = ?').bind(tz, id).run()
}

export async function logNotice(db: D1Database, workspaceId: string, kind: 'alert' | 'report' | 'findings' | 'send' | 'phase' | 'caps' | 'contact' | 'nudge' | 'checkin', result: string) {
  await db.prepare('INSERT INTO notice (workspace_id, kind, result) VALUES (?, ?, ?)').bind(workspaceId, kind, result.slice(0, 200)).run()
}

/** Pending findings for one brand created at or after `since` (SQLite datetime). */
export async function pendingSince(db: D1Database, brandId: number, since: string) {
  return (
    await db.prepare('SELECT id, body FROM finding WHERE brand_id = ? AND delivered_at IS NULL AND created_at >= ? ORDER BY id').bind(brandId, since).all<{ id: number; body: string }>()
  ).results
}

/** Whether a scan phase for this brand finished at or after `since`. */
export async function phaseDone(db: D1Database, workspaceId: string, brandId: number, phase: string, since: string) {
  return !!(await db
    .prepare("SELECT 1 FROM notice WHERE workspace_id = ? AND kind = 'phase' AND result LIKE ? AND sent_at >= ? LIMIT 1")
    .bind(workspaceId, `${brandId}:${phase}:%`, since)
    .first())
}

/** Proactive texts of this kind in the last `hours`, and hours since the latest one. */
export async function noticeStats(db: D1Database, workspaceId: string, kind: 'alert' | 'report', hours = 24) {
  const row = await db
    .prepare(
      `SELECT
         (SELECT count(*) FROM notice WHERE workspace_id = ? AND kind = ? AND sent_at >= datetime('now', ?)) AS recent,
         (SELECT (julianday('now') - julianday(sent_at)) * 24 FROM notice WHERE workspace_id = ? AND kind = ? ORDER BY sent_at DESC LIMIT 1) AS since`,
    )
    .bind(workspaceId, kind, `-${hours} hours`, workspaceId, kind)
    .first<{ recent: number | null; since: number | null }>()
  return { recent: row?.recent ?? 0, hoursSinceLast: row?.since ?? null }
}

export async function remember(db: D1Database, id: string, note: string) {
  const ws = await getWorkspace(db, id)
  const notes = [...(ws?.notes ?? []).filter(n => n !== note), note].slice(-12)
  await db.prepare('UPDATE workspace SET notes = ? WHERE id = ?').bind(JSON.stringify(notes), id).run()
}

export async function setAlerts(db: D1Database, id: string, alerts: string) {
  await db.prepare('UPDATE workspace SET alerts = ? WHERE id = ?').bind(alerts, id).run()
}

function toBrand(row: any): Brand {
  return { ...row, competitors: JSON.parse(row.competitors || '[]') }
}

export async function getBrand(db: D1Database, workspaceId: string): Promise<Brand | null> {
  const row = await db.prepare('SELECT * FROM brand WHERE workspace_id = ? ORDER BY id DESC LIMIT 1').bind(workspaceId).first()
  return row ? toBrand(row) : null
}

export async function getBrandById(db: D1Database, id: number): Promise<Brand | null> {
  const row = await db.prepare('SELECT * FROM brand WHERE id = ?').bind(id).first()
  return row ? toBrand(row) : null
}

export type BrandInput = {
  name: string
  url?: string | null
  sells: string
  buyer: string
  competitors: string[]
  confirmed: boolean
  brandTerms: string[]
  buyerProblems: string[]
}

/** Saves the profile and rebuilds the hidden queries. One brand per workspace: a new name replaces the old one. */
export async function saveBrand(db: D1Database, workspaceId: string, input: BrandInput): Promise<Brand> {
  const existing = await getBrand(db, workspaceId)
  const competitors = dedupe(input.competitors).slice(0, 6)
  if (existing && existing.name.toLowerCase() !== input.name.toLowerCase()) {
    await db.batch([
      db.prepare('DELETE FROM query WHERE brand_id = ?').bind(existing.id),
      db.prepare('DELETE FROM brand WHERE id = ?').bind(existing.id),
    ])
  }
  await db
    .prepare(
      `INSERT INTO brand (workspace_id, name, url, sells, buyer, competitors, confirmed) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, name) DO UPDATE SET url = coalesce(excluded.url, brand.url), sells = excluded.sells,
       buyer = excluded.buyer, competitors = excluded.competitors, confirmed = max(brand.confirmed, excluded.confirmed)`,
    )
    .bind(workspaceId, input.name, input.url ?? null, input.sells, input.buyer, JSON.stringify(competitors), input.confirmed ? 1 : 0)
    .run()
  const brand = (await getBrand(db, workspaceId))!
  const queries: [string, string][] = [
    ...dedupe([input.name, ...input.brandTerms]).slice(0, 3).map(t => [t, 'brand'] as [string, string]),
    ...competitors.map(c => [c, `competitor:${c}`] as [string, string]),
    ...dedupe(input.buyerProblems).slice(0, 3).map(p => [p, 'category'] as [string, string]),
  ]
  await db.batch([
    db.prepare('DELETE FROM query WHERE brand_id = ?').bind(brand.id),
    ...queries.map(([text, about]) => db.prepare('INSERT OR IGNORE INTO query (brand_id, text, about) VALUES (?, ?, ?)').bind(brand.id, text, about)),
  ])
  return brand
}

export async function getQueries(db: D1Database, brandId: number): Promise<Query[]> {
  return (await db.prepare('SELECT * FROM query WHERE brand_id = ? ORDER BY id').bind(brandId).all<Query>()).results
}

export type MentionRow = TaggedMention & { snippet?: string | null; source: string; tagged: number }

export async function mentionsSince(db: D1Database, brandId: number, sinceIso: string): Promise<MentionRow[]> {
  const rows = await db
    .prepare(
      `SELECT id, about, url, title, snippet, author, source, tagged, relevant, sentiment, intent, theme, voice,
       coalesce(published_at, found_at) AS at FROM mention WHERE brand_id = ? AND coalesce(published_at, found_at) >= ?
       ORDER BY at DESC LIMIT 2000`,
    )
    .bind(brandId, sinceIso)
    .all<MentionRow>()
  return rows.results.map(r => ({ ...r, at: isoish(r.at) }))
}

export async function untagged(db: D1Database, brandId: number, limit: number): Promise<MentionRow[]> {
  const rows = await db
    .prepare(
      `SELECT id, about, url, title, snippet, author, source, tagged, coalesce(published_at, found_at) AS at
       FROM mention WHERE brand_id = ? AND tagged = 0 ORDER BY id DESC LIMIT ?`,
    )
    .bind(brandId, limit)
    .all<MentionRow>()
  return rows.results
}

export async function addUsage(db: D1Database, workspaceId: string, calls: number, usd: number) {
  const month = new Date().toISOString().slice(0, 7)
  await db
    .prepare(
      `INSERT INTO usage (workspace_id, month, monid_calls, monid_usd) VALUES (?, ?, ?, ?)
       ON CONFLICT (workspace_id, month) DO UPDATE SET monid_calls = monid_calls + excluded.monid_calls, monid_usd = monid_usd + excluded.monid_usd`,
    )
    .bind(workspaceId, month, calls, usd)
    .run()
}

export type FindingRow = { id: number; brand_id: number; key: string; kind: string; body: string; evidence: string; created_at: string; delivered_at: string | null; message_id: string | null; rating: number | null }

/** Findings due to be texted (a scan they asked for, or an alert) that haven't gone out, best first. */
export async function pendingFindings(db: D1Database, workspaceId: string, limit: number): Promise<FindingRow[]> {
  return (
    await db
      .prepare('SELECT * FROM finding WHERE workspace_id = ? AND delivered_at IS NULL AND to_text = 1 ORDER BY score IS NULL, score DESC, id LIMIT ?')
      .bind(workspaceId, limit)
      .all<FindingRow>()
  ).results
}

export async function markDelivered(db: D1Database, id: number, messageId: string | null) {
  await db.prepare("UPDATE finding SET delivered_at = datetime('now'), message_id = ? WHERE id = ?").bind(messageId, id).run()
}

export async function findingByMessage(db: D1Database, workspaceId: string, messageId: string) {
  return db.prepare('SELECT * FROM finding WHERE workspace_id = ? AND message_id = ?').bind(workspaceId, messageId).first<FindingRow>()
}

export async function dislikedKinds(db: D1Database, workspaceId: string): Promise<Record<string, number>> {
  const rows = await db
    .prepare("SELECT kind, count(*) AS n FROM finding WHERE workspace_id = ? AND rating < 0 AND created_at >= datetime('now', '-30 days') GROUP BY kind")
    .bind(workspaceId)
    .all<{ kind: string; n: number }>()
  return Object.fromEntries(rows.results.map(r => [r.kind, r.n]))
}

function dedupe(items: string[]) {
  const seen = new Set<string>()
  return items.map(s => s.trim()).filter(s => s && !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase()))
}

function isoish(s: string) {
  // D1 datetime('now') has no T or Z
  return /T/.test(s) ? s : `${s.replace(' ', 'T')}Z`
}

/** Epoch ms of a D1 datetime('now') value ("2026-12-16 08:01:05", UTC). */
export const sqliteMs = (s: string) => Date.parse(isoish(s))

/** Forgets everything about a workspace's business (start over, or a new Keiki conversation). True if there was anything. */
export async function resetWorkspace(db: D1Database, id: string) {
  const ws = await db.prepare('SELECT profile, notes FROM workspace WHERE id = ?').bind(id).first<{ profile: string; notes: string }>()
  const brands = (await db.prepare('SELECT id FROM brand WHERE workspace_id = ?').bind(id).all<{ id: number }>()).results
  const had = brands.length > 0 || (ws?.profile ?? '{}') !== '{}' || (ws?.notes ?? '[]') !== '[]'
  if (!had) return false
  const ids = brands.map(b => b.id)
  const inList = ids.map(() => '?').join(',')
  await db.batch([
    ...(ids.length
      ? [
          db.prepare(`DELETE FROM query WHERE brand_id IN (${inList})`).bind(...ids),
          db.prepare(`DELETE FROM ai_answer WHERE brand_id IN (${inList})`).bind(...ids),
          db.prepare(`DELETE FROM synth WHERE brand_id IN (${inList})`).bind(...ids),
          db.prepare(`DELETE FROM brand WHERE id IN (${inList})`).bind(...ids),
        ]
      : []),
    db.prepare('DELETE FROM mention WHERE workspace_id = ?').bind(id),
    db.prepare('DELETE FROM finding WHERE workspace_id = ?').bind(id),
    db.prepare('DELETE FROM checkin WHERE workspace_id = ?').bind(id),
    db.prepare('DELETE FROM report WHERE workspace_id = ?').bind(id),
    db.prepare(
      "UPDATE workspace SET profile = '{}', notes = '[]', alerts = 'urgent', report_status = 'unasked', report_day = 1, report_hour = 9, paused_until = NULL WHERE id = ?",
    ).bind(id),
  ])
  return true
}

/** Whether Scoop's contact card went out in this conversation, or was tried in the last day (so a refusal isn't retried every turn). */
export async function contactCardSent(db: D1Database, workspaceId: string) {
  return !!(await db
    .prepare("SELECT 1 FROM notice WHERE workspace_id = ? AND kind = 'contact' AND (result LIKE 'ok%' OR sent_at >= datetime('now', '-1 day')) LIMIT 1")
    .bind(workspaceId)
    .first())
}
