import { Hono } from 'hono'
import { scanJob, scheduled, tickJob } from './schedule/jobs'
import type { Env, Job } from './env'
import { keikiTurn } from './keiki/webhook'
import { ensureTick } from './schedule/tick'
import { runTurn } from './chat/turn'
import { checkinJob } from './schedule/checkin'
import { FLOWER, notFoundPage, PAGE_HEADERS, renderReport } from './report/page'
import { getReport, prepReport } from './report/report'
import { OG_PNG_BASE64 } from './assets/og'
import { ALLO_WOFF2_BASE64 } from './assets/font'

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
  // Any visit restarts the background chain if it died (src/schedule/tick.ts); a live chain costs one read.
  c.executionCtx.waitUntil(ensureTick(c.env).catch(e => console.error('tick_seed_failed', e instanceof Error ? e.message : e)))
  return c.text('Scoop is up. Keiki sends turns to POST /keiki/turn.')
})
app.post('/keiki/turn', keikiTurn)

// Report pages: the link Scoop texts instead of a wall of bubbles (src/report/report.ts, src/report/page.ts).
app.get('/r/:id', async c => {
  const data = await getReport(c.env.DB, c.req.param('id'))
  const origin = new URL(c.req.url).origin
  if (!data) return c.body(notFoundPage(), 404, PAGE_HEADERS)
  return c.body(renderReport(data, `${origin}/r/${c.req.param('id')}`, origin), 200, PAGE_HEADERS)
})
// The link preview image iMessage shows above the report's title.
const ogPng = Uint8Array.from(atob(OG_PNG_BASE64), ch => ch.charCodeAt(0))
app.get('/og.png', c => c.body(ogPng, 200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' }))
const allo = Uint8Array.from(atob(ALLO_WOFF2_BASE64), ch => ch.charCodeAt(0))
app.get('/fonts/allo.woff2', c => c.body(allo, 200, { 'content-type': 'font/woff2', 'cache-control': 'public, max-age=31536000, immutable' }))
app.get('/favicon.svg', c =>
  c.body(FLOWER.replace('class="flower"', 'xmlns="http://www.w3.org/2000/svg"').replace(' aria-hidden="true"', ''), 200, { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=86400' }),
)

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
        if (job.type === 'turn') await runTurn(job.turn, job.turnToken, env, job.origin)
        else if (job.type === 'tick') await tickJob(env, job.token)
        else if (job.type === 'checkin') await checkinJob(env, job)
        else if (job.type === 'prep') await prepReport(env, job.brandId)
        else await scanJob(env, job)
      } catch (error) {
        console.error('job_failed', job.type, error instanceof Error ? error.message : error)
      }
      console.log(`subrequests ${job.type}${job.type === 'scan' ? `:${job.phase ?? 'fast'}` : ''} ${subrequests}`)
      message.ack() // never replay a turn: Keiki owns redelivery
    }
  },
} satisfies ExportedHandler<Env, Job>
