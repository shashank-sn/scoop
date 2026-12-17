import type { Env } from '../env'

// Background schedule as a queue chain instead of Cron Triggers (the account has no free cron slot).
// One row in `tick` names the only tick message allowed to run. A tick claims itself by swapping the
// token (compare-and-set), then enqueues the next tick with a delay, then does the work. So:
// - a duplicate delivery or an old chain fails the swap and does nothing (no runaway, one chain)
// - if a link is lost, the row goes overdue and the next request to the Worker starts a new chain
export const TICK_SECONDS = 30 * 60
/** How long past due before a chain counts as dead. Queue delivery can lag a little. */
export const GRACE_MS = 10 * 60_000
/** 03:30 UTC is 9:00 IST. */
const DIGEST_MINUTE = 3 * 60 + 30

type Row = { token: string; due_at: number; digest_day: string }

export function chainDead(row: Pick<Row, 'due_at'> | null, now: number) {
  return !row || row.due_at < now - GRACE_MS
}

/** The UTC day whose brief is due at `now`, or null if it isn't time yet or it already went out. */
export function digestDay(now: number, lastDay: string) {
  const d = new Date(now)
  const day = d.toISOString().slice(0, 10)
  return d.getUTCHours() * 60 + d.getUTCMinutes() >= DIGEST_MINUTE && lastDay !== day ? day : null
}

const read = (env: Env) => env.DB.prepare('SELECT token, due_at, digest_day FROM tick WHERE id = 1').first<Row>()

/** Start a chain if none is alive. Cheap when one is: one indexed read. Safe to call on every request. */
export async function ensureTick(env: Env, now = Date.now()) {
  const row = await read(env)
  if (!chainDead(row, now)) return false
  const token = crypto.randomUUID()
  const claim = row
    ? env.DB.prepare('UPDATE tick SET token = ?, due_at = ? WHERE id = 1 AND token = ?').bind(token, now + 60_000, row.token)
    : env.DB.prepare('INSERT OR IGNORE INTO tick (id, token, due_at) VALUES (1, ?, ?)').bind(token, now + 60_000)
  if ((await claim.run()).meta.changes !== 1) return false // another request started it
  await env.JOBS.send({ type: 'tick', token })
  console.log('tick_seeded')
  return true
}

/** Run one tick if it is still the chain's current link. Returns the work to do, or null to drop it. */
export async function claimTick(env: Env, token: string, now = Date.now()) {
  const next = crypto.randomUUID()
  const swapped = await env.DB.prepare('UPDATE tick SET token = ?, due_at = ? WHERE id = 1 AND token = ?')
    .bind(next, now + TICK_SECONDS * 1000, token)
    .run()
  if (swapped.meta.changes !== 1) {
    console.log('tick_stale')
    return null
  }
  // Enqueue the next link before the work, so a failing scan can't break the chain.
  await env.JOBS.send({ type: 'tick', token: next }, { delaySeconds: TICK_SECONDS })
  return { digest: await claimDigest(env, now) }
}

/** True once per UTC day after 03:30, for whichever caller wins the swap. */
export async function claimDigest(env: Env, now = Date.now()) {
  const row = await read(env)
  const day = digestDay(now, row?.digest_day ?? '')
  if (!day) return false
  const won = await env.DB.prepare('UPDATE tick SET digest_day = ? WHERE id = 1 AND digest_day != ?').bind(day, day).run()
  return won.meta.changes === 1
}
