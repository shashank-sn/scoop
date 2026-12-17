// Unit tests for alert volume: quiet hours, daily caps, pause, which finding alerts, report slot. Run: npm test
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { alertGate, guessTz, isQuiet, localTime, parseReportAsk, pickAlert, reportDue, reportHour, scheduleLabel } from '../src/schedule/volume.ts'

// 2026-12-14 is a Monday. 03:30 UTC = 09:00 IST.
const mondayMorningIST = new Date('2026-12-14T03:30:00Z')

test('local time follows the time zone', () => {
  assert.deepEqual(localTime('Asia/Kolkata', mondayMorningIST), { hour: 9, weekday: 1 })
  assert.equal(localTime('America/Los_Angeles', mondayMorningIST).hour, 19)
  assert.equal(localTime('Not/AZone', mondayMorningIST).hour, 3)
})

test('quiet hours are 22:00 to 08:00 local', () => {
  assert.equal(isQuiet('Asia/Kolkata', mondayMorningIST), false)
  assert.equal(isQuiet('Europe/London', mondayMorningIST), true) // 03:30
  assert.equal(isQuiet('America/Los_Angeles', new Date('2026-12-14T06:30:00Z')), true) // 22:30
})

test('phone country code gives a starting time zone', () => {
  assert.equal(guessTz('+910000000000'), 'Asia/Kolkata')
  assert.equal(guessTz('+15555550199'), 'America/Los_Angeles')
  assert.equal(guessTz('+4420'), 'Europe/London')
  assert.equal(guessTz('someone@example.com'), 'UTC')
})

test('texting first: their mode, pause, quiet hours and the cap', () => {
  const base = { tz: 'Asia/Kolkata', now: mondayMorningIST, sentToday: 0 }
  assert.equal(alertGate({ ...base, mode: 'urgent' }).ok, true)
  assert.equal(alertGate({ ...base, mode: 'urgent', sentToday: 2 }).why, 'daily_cap')
  assert.equal(alertGate({ ...base, mode: 'less', sentToday: 1 }).why, 'daily_cap')
  assert.equal(alertGate({ ...base, mode: 'more', sentToday: 3 }).ok, true)
  assert.equal(alertGate({ ...base, mode: 'daily' }).ok, false)
  assert.equal(alertGate({ ...base, tz: 'Europe/London', mode: 'urgent' }).why, 'quiet_hours')
  assert.equal(alertGate({ ...base, mode: 'urgent', pausedUntil: '2026-12-20 00:00:00' }).why, 'paused')
  assert.equal(alertGate({ ...base, mode: 'urgent', pausedUntil: '2026-12-01 00:00:00' }).ok, true)
})

test('the alert is the one finding that clears their bar, best score first', () => {
  const f = [
    { id: 1, kind: 'praise', score: 0.7 },
    { id: 2, kind: 'leak', score: 0.9 },
    { id: 3, kind: 'demand', score: 0.4 },
  ]
  assert.equal(pickAlert(f, 'urgent').id, 2)
  assert.equal(pickAlert(f, 'less').id, 2)
  assert.equal(pickAlert([f[0], f[2]], 'less'), null)
  assert.equal(pickAlert([f[2]], 'urgent'), null)
  assert.equal(pickAlert([f[2]], 'more').id, 3)
  assert.equal(pickAlert(f, 'weekly'), null)
  // No decision model: the kind decides, as before.
  assert.equal(pickAlert([{ id: 4, kind: 'praise', score: null }], 'urgent'), null)
  assert.equal(pickAlert([{ id: 5, kind: 'opening', score: null }], 'urgent').id, 5)
  assert.equal(pickAlert([{ id: 5, kind: 'opening', score: null }], 'less'), null)
})

test('the report goes in their slot: weekly by default, daily on daily, never when off or paused', () => {
  const schedule = { status: 'unasked', day: 1, hour: 9 }
  const base = { tz: 'Asia/Kolkata', now: mondayMorningIST, hoursSinceLast: null, schedule }
  assert.equal(reportDue({ ...base, mode: 'urgent' }), true)
  assert.equal(reportDue({ ...base, mode: 'urgent', hoursSinceLast: 2 }), false)
  assert.equal(reportDue({ ...base, mode: 'off' }), false)
  assert.equal(reportDue({ ...base, mode: 'urgent', schedule: { ...schedule, status: 'off' } }), false)
  assert.equal(reportDue({ ...base, mode: 'urgent', pausedUntil: '2026-12-20 00:00:00' }), false)
  const tuesday = new Date('2026-12-15T03:30:00Z')
  assert.equal(reportDue({ ...base, now: tuesday, mode: 'urgent' }), false)
  assert.equal(reportDue({ ...base, now: tuesday, mode: 'daily' }), true)
  assert.equal(reportDue({ ...base, now: tuesday, mode: 'urgent', schedule: { status: 'on', day: 2, hour: 9 } }), true)
  // Friday 4pm IST is 10:30 UTC.
  const friday4pm = new Date('2026-12-18T10:30:00Z')
  assert.equal(reportDue({ ...base, now: friday4pm, mode: 'weekly', schedule: { status: 'on', day: 5, hour: 16 } }), true)
  assert.equal(reportDue({ ...base, tz: 'America/New_York', mode: 'weekly' }), false)
})

test('report hours stay outside quiet hours, and read like a person would say them', () => {
  assert.equal(reportHour(6), 8)
  assert.equal(reportHour(23), 21)
  assert.equal(reportHour(16), 16)
  assert.equal(scheduleLabel({ day: 1, hour: 9 }), 'monday 9am')
  assert.equal(scheduleLabel({ day: 5, hour: 16 }), 'friday 4pm')
  assert.equal(scheduleLabel({ day: 0, hour: 12 }), 'sunday 12pm')
})

test('a report day and time in their text is read by code, not left to the model', () => {
  assert.deepEqual(parseReportAsk('cool, also fridays 4pm for the reports please'), { weekly: true, day: 5, hour: 16 })
  assert.deepEqual(parseReportAsk('move my report to 10:30'), { weekly: true, day: null, hour: 10 })
  assert.deepEqual(parseReportAsk('weekly report on tuesdays'), { weekly: true, day: 2, hour: null })
  assert.deepEqual(parseReportAsk('report at noon on wed'), { weekly: true, day: 3, hour: 12 })
  assert.deepEqual(parseReportAsk('12am report sunday'), { weekly: true, day: 0, hour: 0 })
  assert.deepEqual(parseReportAsk('no weekly report thanks'), { weekly: false, day: null, hour: null })
  assert.deepEqual(parseReportAsk('turn the reports off'), { weekly: false, day: null, hour: null })
  assert.deepEqual(parseReportAsk('thursday 9am works'), null) // no "report" and no open plan question
  assert.deepEqual(parseReportAsk('thursday 9am works', true), { weekly: true, day: 4, hour: 9 })
  assert.equal(parseReportAsk('what about the weekly report?'), null)
  assert.equal(parseReportAsk('send me the report'), null)
})
