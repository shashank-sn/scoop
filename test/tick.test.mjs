// Unit tests for the background queue chain. Run: npm test
// D1 is stood in for by node:sqlite with the real migration, so the compare-and-set SQL is what runs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { chainDead, claimDigest, claimTick, digestDay, ensureTick, GRACE_MS, TICK_SECONDS } from '../src/schedule/tick.ts'

function fakeEnv() {
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync(new URL('../migrations/0002_tick.sql', import.meta.url), 'utf8'))
  const sent = []
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  })
  return { sent, db, env: { DB: { prepare: sql => stmt(sql) }, JOBS: { send: async (body, opts) => sent.push({ body, opts }) } } }
}
const T0 = Date.parse('2026-12-16T02:00:00Z')

test('chainDead only after the grace period', () => {
  assert.equal(chainDead(null, T0), true)
  assert.equal(chainDead({ due_at: T0 }, T0), false)
  assert.equal(chainDead({ due_at: T0 - GRACE_MS + 1 }, T0), false)
  assert.equal(chainDead({ due_at: T0 - GRACE_MS - 1 }, T0), true)
})

test('digest is due once per UTC day from 03:30', () => {
  assert.equal(digestDay(Date.parse('2026-12-16T03:29:00Z'), ''), null)
  assert.equal(digestDay(Date.parse('2026-12-16T03:30:00Z'), ''), '2026-12-16')
  assert.equal(digestDay(Date.parse('2026-12-16T20:00:00Z'), '2026-12-16'), null)
  assert.equal(digestDay(Date.parse('2026-12-17T03:45:00Z'), '2026-12-16'), '2026-12-17')
})

test('seeding starts exactly one chain, and only when it is dead', async () => {
  const { env, sent } = fakeEnv()
  assert.equal(await ensureTick(env, T0), true)
  assert.equal(await ensureTick(env, T0 + 1000), false)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].body.type, 'tick')
})

test('a tick swaps its token, enqueues one delayed successor, and a replay does nothing', async () => {
  const { env, sent } = fakeEnv()
  await ensureTick(env, T0)
  const first = sent[0].body.token
  assert.deepEqual(await claimTick(env, first, T0), { digest: false })
  assert.equal(sent.length, 2)
  assert.equal(sent[1].opts.delaySeconds, TICK_SECONDS)
  assert.notEqual(sent[1].body.token, first)
  // duplicate delivery of the same message, or a tick from an old chain
  assert.equal(await claimTick(env, first, T0 + 5), null)
  assert.equal(await claimTick(env, 'old-chain', T0 + 5), null)
  assert.equal(sent.length, 2)
  // a live chain is not reseeded
  assert.equal(await ensureTick(env, T0 + 60_000), false)
})

test('a lost link is replaced after the grace period and the old token dies', async () => {
  const { env, sent } = fakeEnv()
  await ensureTick(env, T0)
  await claimTick(env, sent[0].body.token, T0)
  const lost = sent[1].body.token // never delivered
  const later = T0 + TICK_SECONDS * 1000 + GRACE_MS + 1
  assert.equal(await ensureTick(env, later), true)
  assert.equal(await claimTick(env, lost, later), null)
  assert.ok(await claimTick(env, sent[2].body.token, later))
})

test('the daily brief is claimed once per day', async () => {
  const { env } = fakeEnv()
  await ensureTick(env, T0)
  const at = Date.parse('2026-12-16T03:31:00Z')
  assert.equal(await claimDigest(env, at), true)
  assert.equal(await claimDigest(env, at + 1000), false)
  assert.equal(await claimDigest(env, Date.parse('2026-12-17T04:00:00Z')), true)
})
