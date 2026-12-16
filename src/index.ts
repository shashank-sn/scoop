import { Hono } from 'hono'
import { scanJob, scheduled } from './cron'
import type { Env, Job } from './env'
import { keikiTurn } from './keiki'
import { runTurn } from './turn'

const app = new Hono<{ Bindings: Env }>()

app.get('/', c => c.text('Scoop is up. Keiki sends turns to POST /keiki/turn.'))
app.post('/keiki/turn', keikiTurn)

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(scheduled(event.cron, env))
  },
  async queue(batch: MessageBatch<Job>, env: Env) {
    for (const message of batch.messages) {
      const job = message.body
      try {
        if (job.type === 'turn') await runTurn(job.turn, job.turnToken, env)
        else await scanJob(env, job.brandId)
      } catch (error) {
        console.error('job_failed', job.type, error instanceof Error ? error.message : error)
      }
      message.ack() // never replay a turn: Keiki owns redelivery
    }
  },
} satisfies ExportedHandler<Env, Job>
