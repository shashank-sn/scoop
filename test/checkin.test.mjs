// Unit tests for the onboarding check-in. D1 is node:sqlite with the real migrations. Run: npm test
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { cancelCheckin, CHECKIN_SECONDS, checkinJob, checkinOpen, nudgeText, scheduleCheckin } from '../src/schedule/checkin.ts'
import { alertGate } from '../src/schedule/volume.ts'

const WS = '+15555550100'
const NOON_UTC = new Date('2026-12-16T12:00:00Z')

function fakeEnv() {
  const db = new DatabaseSync(':memory:')
  for (const f of readdirSync(new URL('../migrations/', import.meta.url)).sort()) db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'))
  db.prepare("INSERT INTO workspace (id, agent_id, tz) VALUES (?, 'agent_1', 'UTC')").run(WS)
  db.prepare("INSERT INTO brand (workspace_id, name, competitors) VALUES (?, 'Ellora', '[\"Writer\",\"Grammarly\",\"custom GPTs\"]')").run(WS)
  const jobs = []
  const notices = []
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  })
  globalThis.fetch = async (url, init) => {
    notices.push({ url: String(url), body: JSON.parse(init.body) })
    return new Response(JSON.stringify({ status: 'sent' }), { status: 200 })
  }
  const env = { DB: { prepare: sql => stmt(sql) }, JOBS: { send: async (body, opts) => jobs.push({ body, opts }) }, KEIKI_API_KEY: 'k', KEIKI_API_BASE: 'http://keiki.test' }
  return { db, env, jobs, notices }
}

test('a check-in is queued with the delay, and fires once', async () => {
  const { env, jobs, notices } = fakeEnv()
  assert.equal(await scheduleCheckin(env, WS), true)
  assert.equal(jobs.length, 1)
  assert.equal(jobs[0].opts.delaySeconds, CHECKIN_SECONDS)
  assert.ok(CHECKIN_SECONDS >= 180 && CHECKIN_SECONDS <= 240)
  await checkinJob(env, jobs[0].body, NOON_UTC)
  assert.equal(notices.length, 1)
  assert.match(notices[0].body.text, /check-in/)
  assert.equal(await checkinOpen(env.DB, WS), true)
  // Never a second nudge in the same conversation.
  assert.equal(await scheduleCheckin(env, WS), false)
  await checkinJob(env, jobs[0].body, NOON_UTC)
  assert.equal(notices.length, 1)
})

test('a reply cancels the pending check-in', async () => {
  const { env, jobs, notices } = fakeEnv()
  await scheduleCheckin(env, WS)
  await cancelCheckin(env.DB, WS)
  await checkinJob(env, jobs[0].body, NOON_UTC)
  assert.equal(notices.length, 0)
})

test('only the latest scheduled check-in can fire', async () => {
  const { env, jobs, notices } = fakeEnv()
  await scheduleCheckin(env, WS)
  await scheduleCheckin(env, WS)
  await checkinJob(env, jobs[0].body, NOON_UTC)
  assert.equal(notices.length, 0)
  await checkinJob(env, jobs[1].body, NOON_UTC)
  assert.equal(notices.length, 1)
})

test('no check-in once onboarding is confirmed, in quiet hours, or past the daily cap', async () => {
  let f = fakeEnv()
  f.db.prepare('UPDATE brand SET confirmed = 1').run()
  await scheduleCheckin(f.env, WS)
  await checkinJob(f.env, f.jobs[0].body, NOON_UTC)
  assert.equal(f.notices.length, 0)

  f = fakeEnv()
  await scheduleCheckin(f.env, WS)
  await checkinJob(f.env, f.jobs[0].body, new Date('2026-12-16T23:30:00Z'))
  assert.equal(f.notices.length, 0)

  f = fakeEnv()
  f.db.prepare("INSERT INTO notice (workspace_id, kind, result) VALUES (?, 'alert', 'sent'), (?, 'alert', 'sent')").run(WS, WS)
  await scheduleCheckin(f.env, WS)
  await checkinJob(f.env, f.jobs[0].body, NOON_UTC)
  assert.equal(f.notices.length, 0)
})

test('the gate follows their volume mode', () => {
  const at = { tz: 'UTC', now: NOON_UTC, sentToday: 0 }
  assert.equal(alertGate({ ...at, mode: 'urgent' }).ok, true)
  assert.equal(alertGate({ ...at, mode: 'off' }).why, 'mode_never_texts_first')
  assert.equal(alertGate({ ...at, mode: 'weekly' }).ok, false)
  assert.equal(alertGate({ ...at, mode: 'less', sentToday: 1 }).why, 'daily_cap')
  assert.equal(alertGate({ ...at, mode: 'urgent', tz: 'Asia/Kolkata', now: new Date('2026-12-16T18:00:00Z') }).why, 'quiet_hours')
})

test('the nudge offers to start with what Scoop knows, one question, no blank lines', () => {
  const t = nudgeText({ name: 'Ellora', competitors: ['Writer', 'Grammarly', 'custom GPTs', 'Jasper'] })
  assert.match(t, /Writer, Grammarly and custom GPTs/)
  assert.match(t, /say yes/)
  assert.equal((t.match(/\?/g) ?? []).length, 1)
  assert.doesNotMatch(t, /\n/)
  assert.match(nudgeText({ name: 'X', competitors: [] }), /your competitors/)
  assert.match(nudgeText(null), /what you're building/)
  assert.match(nudgeText(null, true), /your competitors.*say yes/)
})
