import { Hono } from 'hono'
import { scanJob, scheduled, tickJob } from './cron'
import type { Env, Job } from './env'
import { keikiTurn } from './keiki'
import { ensureTick } from './tick'
import { runTurn } from './turn'

// Workers Free allows 50 subrequests per invocation. Count them per queue job so a job that gets close
// shows up in the logs (the demo test fails on any job over the limit).
const realFetch = globalThis.fetch
let subrequests = 0
globalThis.fetch = ((...args: Parameters<typeof fetch>) => {
  subrequests++
  return realFetch(...args)
}) as typeof fetch

const app = new Hono<{ Bindings: Env }>()

app.get('/', c => {
  // Any visit restarts the background chain if it died (src/tick.ts); a live chain costs one read.
  c.executionCtx.waitUntil(ensureTick(c.env).catch(e => console.error('tick_seed_failed', e instanceof Error ? e.message : e)))
  return c.text('Scoop is up. Keiki sends turns to POST /keiki/turn.')
})
app.post('/keiki/turn', keikiTurn)

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(scheduled(event.cron, env))
  },
  async queue(batch: MessageBatch<Job>, env: Env) {
    for (const message of batch.messages) {
      const job = message.body
      subrequests = 0
      try {
        if (job.type === 'turn') await runTurn(job.turn, job.turnToken, env)
        else if (job.type === 'tick') await tickJob(env, job.token)
        else await scanJob(env, job)
      } catch (error) {
        console.error('job_failed', job.type, error instanceof Error ? error.message : error)
      }
      console.log(`subrequests ${job.type}${job.type === 'scan' ? `:${job.phase ?? 'fast'}` : ''} ${subrequests}`)
      message.ack() // never replay a turn: Keiki owns redelivery
    }
  },
} satisfies ExportedHandler<Env, Job>
