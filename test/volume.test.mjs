// Unit tests for alert volume: quiet hours, daily caps, which kinds interrupt, report timing. Run: npm test
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { guessTz, isQuiet, localTime, mayInterrupt, reportDue } from '../src/schedule/volume.ts'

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

test('interrupts only for the right kind, outside quiet hours, under the cap', () => {
  const base = { tz: 'Asia/Kolkata', now: mondayMorningIST, sentToday: 0 }
  assert.equal(mayInterrupt({ ...base, mode: 'urgent', kinds: ['praise'] }).why, 'not_urgent_enough')
  assert.equal(mayInterrupt({ ...base, mode: 'urgent', kinds: ['leak'] }).ok, true)
  assert.equal(mayInterrupt({ ...base, mode: 'urgent', sentToday: 2, kinds: ['leak'] }).why, 'daily_cap')
  assert.equal(mayInterrupt({ ...base, mode: 'less', kinds: ['opening'] }).why, 'not_urgent_enough')
  assert.equal(mayInterrupt({ ...base, mode: 'less', sentToday: 1, kinds: ['leak'] }).why, 'daily_cap')
  assert.equal(mayInterrupt({ ...base, mode: 'more', sentToday: 3, kinds: ['demand'] }).ok, true)
  assert.equal(mayInterrupt({ ...base, mode: 'daily', kinds: ['leak'] }).ok, false)
  assert.equal(mayInterrupt({ ...base, tz: 'Europe/London', mode: 'urgent', kinds: ['leak'] }).why, 'quiet_hours')
})

test('card report goes at 9am local: daily on daily, Mondays otherwise, once', () => {
  const base = { tz: 'Asia/Kolkata', now: mondayMorningIST, hoursSinceLast: null }
  assert.equal(reportDue({ ...base, mode: 'urgent' }), true)
  assert.equal(reportDue({ ...base, mode: 'urgent', hoursSinceLast: 2 }), false)
  assert.equal(reportDue({ ...base, mode: 'off' }), false)
  const tuesday = new Date('2026-12-15T03:30:00Z')
  assert.equal(reportDue({ ...base, now: tuesday, mode: 'urgent' }), false)
  assert.equal(reportDue({ ...base, now: tuesday, mode: 'daily' }), true)
  assert.equal(reportDue({ ...base, tz: 'America/New_York', mode: 'weekly' }), false)
})
