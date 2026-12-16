// End-to-end check for the day 1 loop (SCOPE.md section 13): a text gets a model reply.
//
// It plays Keiki's side: a local mock of the turn API, plus a signed `keiki.turn` pushed to the
// Worker running under `wrangler dev`. The model call is real, so it needs OPENCODE_API_KEY and
// SCOOP_MODEL in the environment. Nothing is sent to Keiki or to a phone.
//
//   OPENCODE_API_KEY=... SCOOP_MODEL=glm-5.3-flash npm run test:loop
import { execFileSync, spawn } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { OPENCODE_API_KEY, SCOOP_MODEL } = process.env
if (!OPENCODE_API_KEY || !SCOOP_MODEL) {
  console.error('Set OPENCODE_API_KEY and SCOOP_MODEL to run this test.')
  process.exit(2)
}

const WORKER_PORT = 8799
const SIGNING_SECRET = `whsec_test_${randomBytes(16).toString('hex')}`
const TURN_TOKEN = `ht_test_${randomBytes(16).toString('hex')}`
const TEXT = process.env.SCOOP_TEST_TEXT || 'stripe.com'

// Mock Keiki turn API: records every call the Worker makes for the turn.
const calls = []
let resolveComplete
const completed = new Promise(resolve => { resolveComplete = resolve })
const mock = createServer((req, res) => {
  let body = ''
  req.on('data', chunk => { body += chunk })
  req.on('end', () => {
    const call = { method: req.method, path: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : null }
    calls.push(call)
    res.setHeader('content-type', 'application/json')
    if (req.url.endsWith('/messages')) res.end(JSON.stringify({ ok: true, messageId: 'msg_out_1' }))
    else res.end(JSON.stringify({ ok: true }))
    if (req.url.endsWith('/complete')) resolveComplete(call)
  })
})
await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve))
const turnUrl = `http://127.0.0.1:${mock.address().port}/api/v1/turns/turn_test_1`

// Secrets for wrangler dev go in a temp env file, never in the repo.
const dir = mkdtempSync(join(tmpdir(), 'scoop-loop-'))
const envFile = join(dir, '.dev.vars')
writeFileSync(envFile, [
  `OPENCODE_API_KEY=${OPENCODE_API_KEY}`,
  `SCOOP_MODEL=${SCOOP_MODEL}`,
  `KEIKI_SIGNING_SECRET=${SIGNING_SECRET}`,
  process.env.OPENCODE_BASE_URL ? `OPENCODE_BASE_URL=${process.env.OPENCODE_BASE_URL}` : '',
  process.env.MONID_API_KEY ? `MONID_API_KEY=${process.env.MONID_API_KEY}` : '',
].join('\n'))

// A fresh local D1 with the schema, so the turn can create its workspace.
execFileSync('npx', ['wrangler', 'd1', 'migrations', 'apply', 'scoop', '--local', '--persist-to', dir], { stdio: 'ignore', env: { ...process.env, CI: '1' } })
const worker = spawn('npx', ['wrangler', 'dev', '--port', String(WORKER_PORT), '--ip', '127.0.0.1', '--env-file', envFile, '--persist-to', dir], {
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true, // own process group, so stopping it also stops workerd
})
const stopWorker = () => { try { process.kill(-worker.pid, 'SIGTERM') } catch {} }
let workerLog = ''
worker.stdout.on('data', d => { workerLog += d })
worker.stderr.on('data', d => { workerLog += d })

const fail = message => {
  console.error(`FAIL: ${message}`)
  console.error('--- wrangler output ---\n' + workerLog.slice(-4000))
  stopWorker()
  mock.close()
  process.exit(1)
}

const base = `http://127.0.0.1:${WORKER_PORT}`
for (let i = 0; ; i++) {
  try { if ((await fetch(base)).ok) break } catch {}
  if (i > 120) fail('wrangler dev did not start within 60 seconds')
  await new Promise(r => setTimeout(r, 500))
}

const turn = {
  type: 'keiki.turn',
  version: 1,
  turnId: 'turn_test_1',
  agentId: 'agent_test',
  conversationId: '+15555550123',
  heldBack: false,
  silent: false,
  quietLoop: false,
  channel: { channel: 'imessage' },
  messages: [{ text: TEXT, content: TEXT, messageId: 'msg_in_1' }],
  history: [],
  context: {},
  instructions: '',
  keiki: { apiBase: 'http://127.0.0.1/api/v1', turnUrl, mcpUrl: 'http://127.0.0.1/api/v1/harness/mcp' },
  deadline: new Date(Date.now() + 120_000).toISOString(),
}
const rawBody = JSON.stringify(turn)
const sign = (body, secret) => {
  const t = Math.floor(Date.now() / 1000)
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`
}
const push = signature => fetch(`${base}/keiki/turn`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'Keiki-Signature': signature, 'Keiki-Turn-Id': turn.turnId, 'Keiki-Turn-Token': TURN_TOKEN },
  body: rawBody,
})

// 1. A request signed with the wrong secret is refused and starts no turn.
const forged = await push(sign(rawBody, 'whsec_wrong'))
if (forged.status !== 401) fail(`forged request got ${forged.status}, want 401`)
if (calls.length) fail('forged request reached the turn API')

// 2. A correctly signed turn is acknowledged with 202 ...
const accepted = await push(sign(rawBody, SIGNING_SECRET))
if (accepted.status !== 202) fail(`signed request got ${accepted.status}, want 202`)

// 3. ... and the Worker sends the model reply as one to three bubbles, then completes the turn.
const complete = await Promise.race([completed, new Promise(r => setTimeout(() => r(null), 90_000))])
if (!complete) fail('turn was not completed within 90 seconds')
const messages = calls.filter(c => c.path.endsWith('/messages'))
if (complete.body.status !== 'completed') fail(`turn completed as ${complete.body.status}: ${complete.body.error}`)
if (messages.length < 1 || messages.length > 3) fail(`want 1-3 reply bubbles, got ${messages.length}`)
const reply = messages.map(m => m.body.text).join('\n\n')
if (typeof reply !== 'string' || !reply.trim()) fail('reply text is empty')
// Turn 1 must hold the guess itself: Scoop can't text first, so a promise to come back is a dead end.
if (/\b(i'?ll|i will|let me) (read|check|look|dig|get back|come back)|come back (to you|with)|get back to you/i.test(reply)) fail(`reply promises a later message: ${reply}`)
if (calls.some(c => c.auth !== `Bearer ${TURN_TOKEN}`)) fail('a turn API call did not carry the turn token')

console.log(`PASS: "${TEXT}" -> ${JSON.stringify(reply)}`)
console.log(`model: ${complete.body.usage?.model}, tokens in/out: ${complete.body.usage?.tokensIn}/${complete.body.usage?.tokensOut}`)
console.log(`turn API calls: ${calls.map(c => c.path.split('/').pop()).join(', ')}`)
stopWorker()
mock.close()
process.exit(0)
