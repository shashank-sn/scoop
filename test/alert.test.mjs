// Unit tests for proactive alerts (src/schedule/jobs.ts maybeAlert). D1 is node:sqlite with the real migrations,
// Keiki's notice API is a fake fetch. No decision model is configured, so the finding kind decides. Run: npm test
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { maybeAlert } from '../src/schedule/jobs.ts'
import { pendingFindings } from '../src/lib/db.ts'

const WS = '+15555550100'
const NOON_UTC = new Date('2026-12-16T12:00:00Z')

function fakeEnv() {
  const db = new DatabaseSync(':memory:')
  for (const f of readdirSync(new URL('../migrations/', import.meta.url)).sort()) db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'))
  db.prepare("INSERT INTO workspace (id, agent_id, tz) VALUES (?, 'agent_1', 'UTC')").run(WS)
  db.prepare("INSERT INTO brand (workspace_id, name, sells, buyer, competitors, confirmed) VALUES (?, 'Ellora', 'an AI editor', 'marketing teams', '[]', 1)").run(WS)
  const notices = []
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  })
  globalThis.fetch = async (url, init) => {
    notices.push(JSON.parse(init.body).text)
    return new Response(JSON.stringify({ status: 'sent' }), { status: 200 })
  }
  const env = { DB: { prepare: sql => stmt(sql) }, JOBS: { send: async () => {} }, KEIKI_API_KEY: 'k', KEIKI_API_BASE: 'http://keiki.test' }
  const finding = (kind, toText = 0) =>
    Number(db.prepare("INSERT INTO finding (workspace_id, brand_id, key, kind, body, evidence, to_text) VALUES (?, 1, ?, ?, ?, '[]', ?)").run(WS, `${kind}:${Math.random()}`, kind, `🚨 ${kind}\nwhy: x\ndo: y\nhttps://example.com/${kind}`, toText).lastInsertRowid)
  return { db, env, notices, finding }
}

test('one alert, for the finding that needs a move, and never the same finding twice', async () => {
  const f = fakeEnv()
  f.finding('praise')
  const leak = f.finding('leak')
  await maybeAlert(f.env, WS, NOON_UTC)
  assert.deepEqual(f.notices, [`scoop: alert ${leak}`])
  // The alert turn sends exactly that finding.
  assert.deepEqual((await pendingFindings(f.env.DB, WS, 5)).map(r => r.id), [leak])
  // The next tick finds nothing new worth a text: praise doesn't interrupt, the leak is claimed.
  await maybeAlert(f.env, WS, NOON_UTC)
  assert.equal(f.notices.length, 1)
})

test('background findings that are not picked stay off the chat (they live on the report page)', async () => {
  const f = fakeEnv()
  f.finding('praise')
  f.finding('demand')
  await maybeAlert(f.env, WS, NOON_UTC)
  assert.equal(f.notices.length, 0)
  assert.equal((await pendingFindings(f.env.DB, WS, 5)).length, 0)
})

test('more lets buyer demand through; less keeps only the hottest', async () => {
  const more = fakeEnv()
  more.db.prepare("UPDATE workspace SET alerts = 'more'").run()
  more.finding('demand')
  await maybeAlert(more.env, WS, NOON_UTC)
  assert.equal(more.notices.length, 1)
  const less = fakeEnv()
  less.db.prepare("UPDATE workspace SET alerts = 'less'").run()
  less.finding('opening')
  await maybeAlert(less.env, WS, NOON_UTC)
  assert.equal(less.notices.length, 0)
})

test('pause, quiet hours and the daily cap hold the alert, and it goes once they lift', async () => {
  const f = fakeEnv()
  f.finding('leak')
  f.db.prepare("UPDATE workspace SET paused_until = '2026-12-20 00:00:00'").run()
  await maybeAlert(f.env, WS, NOON_UTC)
  assert.equal(f.notices.length, 0)
  f.db.prepare('UPDATE workspace SET paused_until = NULL').run()
  await maybeAlert(f.env, WS, new Date('2026-12-16T23:00:00Z'))
  assert.equal(f.notices.length, 0, 'quiet hours')
  f.db.prepare("INSERT INTO notice (workspace_id, kind, result) VALUES (?, 'alert', 'sent'), (?, 'alert', 'sent')").run(WS, WS)
  await maybeAlert(f.env, WS, NOON_UTC)
  assert.equal(f.notices.length, 0, 'daily cap')
  f.db.prepare('DELETE FROM notice').run()
  await maybeAlert(f.env, WS, NOON_UTC)
  assert.equal(f.notices.length, 1)
})

test('findings from a scan they asked for are not alerted again', async () => {
  const f = fakeEnv()
  f.finding('leak', 1)
  await maybeAlert(f.env, WS, NOON_UTC)
  assert.equal(f.notices.length, 0)
})
