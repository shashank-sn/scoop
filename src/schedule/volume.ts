// How often Scoop texts first. A founder should never feel spammed: Scoop interrupts only for findings
// that need a decision, never at night in their time zone, and at most a few times a day. They steer it
// in plain words ("text me less", "more", "only daily"), which the chat model maps to a mode.

export type AlertMode = 'less' | 'urgent' | 'more' | 'daily' | 'weekly' | 'off'
export const ALERT_MODES: AlertMode[] = ['less', 'urgent', 'more', 'daily', 'weekly', 'off']

/** Interrupting texts per rolling 24 hours, by mode. daily/weekly/off never interrupt. */
export const DAILY_CAP: Record<AlertMode, number> = { less: 1, urgent: 2, more: 4, daily: 0, weekly: 0, off: 0 }

/**
 * The decision model's "act on it this week?" probability a finding needs before it interrupts, by mode.
 * less: only the clearest act-now, urgent: act this week, more: plan-for-it too (src/report/synthesize.ts bands).
 */
const ALERT_BAR: Partial<Record<AlertMode, number>> = { less: 0.8, urgent: 0.66, more: 0.33 }
/** The lowest bar of any mode: a finding scored under it can never become an alert. */
export const MIN_BAR = 0.33

/** Without a decision model, the finding kinds that interrupt, by mode. */
const HOT = ['leak', 'sentiment_drop', 'rival_heat']
const URGENT = [...HOT, 'opening', 'ai_gap', 'ai_rival_rise']
function interruptKinds(mode: string): Set<string> {
  if (mode === 'less') return new Set(HOT)
  if (mode === 'more') return new Set([...URGENT, 'demand'])
  if (mode === 'urgent') return new Set(URGENT)
  return new Set()
}

/** Quiet hours in their local time: no texts first from 22:00 to 08:00. */
export const QUIET_FROM = 22
export const QUIET_TO = 8

export function localTime(tz: string, now: Date): { hour: number; weekday: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23', weekday: 'short' }).formatToParts(now)
    const hour = Number(parts.find(p => p.type === 'hour')?.value ?? now.getUTCHours())
    const wd = parts.find(p => p.type === 'weekday')?.value ?? ''
    return { hour: hour % 24, weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(wd) }
  } catch {
    return { hour: now.getUTCHours(), weekday: now.getUTCDay() }
  }
}

export function isQuiet(tz: string, now: Date) {
  const { hour } = localTime(tz, now)
  return hour >= QUIET_FROM || hour < QUIET_TO
}

/** A starting guess from the phone number's country code, until they say where they are. */
export function guessTz(phone: string): string {
  const p = phone.replace(/[^\d+]/g, '')
  const table: [string, string][] = [
    ['+91', 'Asia/Kolkata'], ['+44', 'Europe/London'], ['+49', 'Europe/Berlin'], ['+33', 'Europe/Paris'],
    ['+61', 'Australia/Sydney'], ['+65', 'Asia/Singapore'], ['+971', 'Asia/Dubai'], ['+81', 'Asia/Tokyo'],
    ['+55', 'America/Sao_Paulo'], ['+1', 'America/Los_Angeles'],
  ]
  return table.find(([code]) => p.startsWith(code))?.[1] ?? 'UTC'
}

export function validTz(tz: string) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** Whether Scoop may text first right now: their mode texts first, not paused, not quiet hours, under the cap. */
export function alertGate(o: { mode: string; tz: string; now: Date; sentToday: number; pausedUntil?: string | null }) {
  const cap = DAILY_CAP[o.mode as AlertMode] ?? 0
  if (!cap) return { ok: false, why: 'mode_never_texts_first' }
  if (paused(o.pausedUntil, o.now)) return { ok: false, why: 'paused' }
  if (isQuiet(o.tz, o.now)) return { ok: false, why: 'quiet_hours' }
  if (o.sentToday >= cap) return { ok: false, why: 'daily_cap' }
  return { ok: true, why: 'ok' }
}

export type AlertCandidate = { id: number; kind: string; score: number | null }

/**
 * The one finding worth texting about, or null. Scored findings must clear their mode's bar, best score first;
 * when the decision model gave no score, the finding kind decides, as before.
 */
export function pickAlert<T extends AlertCandidate>(candidates: T[], mode: string): T | null {
  const bar = ALERT_BAR[mode as AlertMode]
  if (bar === undefined) return null
  const kinds = interruptKinds(mode)
  const ok = candidates.filter(c => (c.score === null ? kinds.has(c.kind) : c.score >= bar))
  return ok.sort((a, b) => (b.score ?? bar) - (a.score ?? bar) || a.id - b.id)[0] ?? null
}

/** True while "pause" is on. pausedUntil is a D1 UTC datetime. */
function paused(pausedUntil: string | null | undefined, now: Date) {
  if (!pausedUntil) return false
  const until = Date.parse(/T/.test(pausedUntil) ? pausedUntil : `${pausedUntil.replace(' ', 'T')}Z`)
  return Number.isFinite(until) && until > now.getTime()
}

export type ReportSchedule = { status: string; day: number; hour: number }
export const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

/** A report hour inside the hours Scoop may text first (08:00 to 21:00 local). */
export function reportHour(hour: number) {
  return Math.min(QUIET_FROM - 1, Math.max(QUIET_TO, Math.round(hour)))
}

/** "monday 9am", for the plan bubble and the tool's answer. */
export function scheduleLabel(s: Pick<ReportSchedule, 'day' | 'hour'>) {
  const h = s.hour % 12 || 12
  return `${DAY_NAMES[s.day] ?? 'monday'} ${h}${s.hour < 12 ? 'am' : 'pm'}`
}

const DAY_RE = /\b(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)(?:day)?s?\b/
const TIME_RE = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\b(\d{1,2}):(\d{2})\b|\b(noon)\b/
const OFF_RE = /\b(no|stop|skip|cancel|kill|turn off|don'?t (?:send|want))\b[^.?!]*\breports?\b|\breports?\b[^.?!]*\boff\b/

/**
 * A weekly report answer read straight from their text, so a "fridays 4pm for the reports" is saved by code
 * even when the model only says "done". Needs the word report (or the plan question open) plus a day, a time
 * or a clear no. null when the text isn't about the report slot. hour is 24h local, before the quiet-hours clamp.
 */
export function parseReportAsk(text: string, planOpen = false): { weekly: boolean; day: number | null; hour: number | null } | null {
  const t = text.toLowerCase()
  if (!/\breports?\b/.test(t) && !planOpen) return null
  if (/\breports?\b/.test(t) && OFF_RE.test(t)) return { weekly: false, day: null, hour: null }
  const d = DAY_RE.exec(t)
  const day = d ? DAY_NAMES.findIndex(n => n.startsWith(d[1].slice(0, 3))) : -1
  const m = TIME_RE.exec(t)
  let hour: number | null = null
  if (m?.[6]) hour = 12
  else if (m?.[3]) hour = (Number(m[1]) % 12) + (m[3] === 'pm' ? 12 : 0)
  else if (m?.[4] && Number(m[4]) < 24) hour = Number(m[4])
  if (hour !== null && hour > 23) hour = null
  if (day < 0 && hour === null) return null
  return { weekly: true, day: day < 0 ? null : day, hour }
}

/**
 * Whether the report is due now, once per slot. daily mode: every day at their hour. Otherwise weekly at their
 * day and hour, unless they said no (status off). Never when alerts are off or paused.
 */
export function reportDue(o: { mode: string; schedule: ReportSchedule; tz: string; now: Date; hoursSinceLast: number | null; pausedUntil?: string | null }) {
  if (o.mode === 'off' || paused(o.pausedUntil, o.now)) return false
  if (o.hoursSinceLast !== null && o.hoursSinceLast < 20) return false
  const { hour, weekday } = localTime(o.tz, o.now)
  if (hour !== o.schedule.hour) return false
  if (o.mode === 'daily') return true
  return o.schedule.status !== 'off' && weekday === o.schedule.day
}
