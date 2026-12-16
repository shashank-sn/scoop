// How often Scoop texts first. A founder should never feel spammed: Scoop interrupts only for findings
// that need a decision, never at night in their time zone, and at most a few times a day. They steer it
// in plain words ("text me less", "more", "only daily"), which the chat model maps to a mode.

export type AlertMode = 'less' | 'urgent' | 'more' | 'daily' | 'weekly' | 'off'
export const ALERT_MODES: AlertMode[] = ['less', 'urgent', 'more', 'daily', 'weekly', 'off']

/** Interrupting texts per rolling 24 hours, by mode. daily/weekly/off never interrupt. */
export const DAILY_CAP: Record<AlertMode, number> = { less: 1, urgent: 2, more: 4, daily: 0, weekly: 0, off: 0 }

/** Finding kinds worth an interruption, by mode. */
const HOT = ['leak', 'sentiment_drop', 'rival_heat']
const URGENT = [...HOT, 'opening', 'ai_gap', 'ai_rival_rise']
export function interruptKinds(mode: string): Set<string> {
  if (mode === 'less') return new Set(HOT)
  if (mode === 'more') return new Set([...URGENT, 'demand'])
  if (mode === 'urgent') return new Set(URGENT)
  return new Set()
}

/** Quiet hours in their local time: no texts first from 22:00 to 08:00. */
export const QUIET_FROM = 22
export const QUIET_TO = 8
/** The report goes out in this local hour. */
export const REPORT_HOUR = 9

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

/** Whether to interrupt now: right kind, not quiet hours, under today's cap. */
export function mayInterrupt(o: { mode: string; tz: string; now: Date; sentToday: number; kinds: string[] }) {
  const allowed = interruptKinds(o.mode)
  if (!o.kinds.some(k => allowed.has(k))) return { ok: false, why: 'not_urgent_enough' }
  if (isQuiet(o.tz, o.now)) return { ok: false, why: 'quiet_hours' }
  if (o.sentToday >= (DAILY_CAP[o.mode as AlertMode] ?? 0)) return { ok: false, why: 'daily_cap' }
  return { ok: true, why: 'ok' }
}

/** Whether the card report is due: 9am their time, daily on 'daily', Mondays otherwise, once per day. */
export function reportDue(o: { mode: string; tz: string; now: Date; hoursSinceLast: number | null }) {
  if (o.mode === 'off') return false
  const { hour, weekday } = localTime(o.tz, o.now)
  if (hour !== REPORT_HOUR) return false
  if (o.hoursSinceLast !== null && o.hoursSinceLast < 20) return false
  return o.mode === 'daily' || weekday === 1
}
