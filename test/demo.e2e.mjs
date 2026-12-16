// End-to-end demo conversation, as a person would text it. Plays Keiki's side (signed turns, a mock
// turn API that records bubbles) against `wrangler dev` with a fresh local D1. Model and Monid calls
// are real, so it costs a few cents. Prints the whole chat.
//
//   OPENCODE_API_KEY=... MONID_API_KEY=... SCOOP_MODEL=glm-5.3-flash npm run test:demo
import { execFileSync, spawn } from 'node:child_process'
import { unquoteInvented } from '../src/guards.ts'
import { createHmac, randomBytes } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { OPENCODE_API_KEY, MONID_API_KEY, SCOOP_MODEL } = process.env
if (!OPENCODE_API_KEY || !MONID_API_KEY || !SCOOP_MODEL) {
  console.error('Set OPENCODE_API_KEY, MONID_API_KEY and SCOOP_MODEL to run this test.')
  process.exit(2)
}
// The onboarding script: who they are, the site, their edge, who they lose to, what keeps them up.
const T = (k, d) => process.env[`SCOOP_TEST_${k}`] || d
const INTRO = T('INTRO', "i'm sam, i run an email api for developers")
const BRAND = T('TEXT', 'resend.com')
const EDGE = T('EDGE', 'honestly the dx. our sdk is way nicer and deliverability just works. sendgrid feels like 2012')
const LOSES = T('LOSES', 'we lose to postmark mostly on deliverability rep, sometimes to ses on price')
const WORRY = T('WORRY', "that devs think we're a side project and not serious infra")
const CONFIRM = T('CONFIRM', "yep that's us. mostly indie devs and small saas teams")
const RIVAL = T('RIVAL', 'sendgrid')
const PORT = 8798
const SECRET = `whsec_test_${randomBytes(16).toString('hex')}`
const CONVO = '+15555550199'

// Mock Keiki turn API. Each turn has its own URL; bubbles get message ids like a real line.
const turns = new Map()
let msgSeq = 0
// Keiki's shared-line rule: up to 3 send turns since the contact's last reply.
let sendsSinceReply = 0
const claimSend = t => {
  if (t.counted) return true
  if (sendsSinceReply >= 3) return false
  t.counted = true
  sendsSinceReply++
  return true
}
const proactive = []
const mock = createServer((req, res) => {
  let body = ''
  req.on('data', c => { body += c })
  req.on('end', () => {
    const json = body ? JSON.parse(body) : null
    res.setHeader('content-type', 'application/json')
    // Proactive turns: Keiki answers the notice, then starts a silent turn in the conversation.
    if (/\/api\/v1\/developer\/agents\/[^/]+\/notice$/.test(req.url)) {
      res.end(JSON.stringify({ status: 'sent' }))
      setTimeout(() => noticeTurn(json.text), 20)
      return
    }
    // Mock of Keiki's turn MCP server: offers a native poll, the way an iMessage line does.
    if (req.url.startsWith('/api/v1/harness/mcp')) {
      const turn = [...turns.values()].at(-1)
      const reply = result => res.end(JSON.stringify({ jsonrpc: '2.0', id: json.id, result }))
      if (json.method === 'tools/list') return reply({ tools: [
        { name: 'ask_question', description: 'Send a native iMessage poll to the contact.', inputSchema: { type: 'object', properties: { question: { type: 'string' }, options: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 4 } }, required: ['question', 'options'] } },
        { name: 'render_cards', description: 'Render swipeable image cards.', inputSchema: { type: 'object', properties: { slides: { type: 'array' }, caption: { type: 'string' }, fallback_text: { type: 'string' } }, required: ['slides'] } },
      ] })
      if (json.method === 'tools/call' && json.params.name === 'render_cards') {
        const { slides, caption } = json.params.arguments
        if (!claimSend(turn)) return reply({ content: [{ type: 'text', text: '{"success":false,"error":"recipient_reply_required"}' }] })
        const messageId = `cards_${++msgSeq}`
        turn.bubbles.push({ text: `[cards] ${caption ?? ''}\n${slides.map(s => `  [${s.slideNumber}/${s.totalSlides}] ${s.title} | ${s.body.replace(/\n/g, ' / ')}`).join('\n')}`, messageId, at: Date.now(), cards: slides })
        return reply({ content: [{ type: 'text', text: JSON.stringify({ success: true, cards_sent: slides.length, cards_delivered_as_media: true, message_id: messageId }) }] })
      }
      if (json.method === 'tools/call') { turn.bubbles.push({ text: `[poll] ${json.params.arguments.question} ${JSON.stringify(json.params.arguments.options)}`, messageId: `poll_${++msgSeq}` }); return reply({ content: [{ type: 'text', text: '{"ok":true,"sent":"poll"}' }] }) }
      return reply({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'mock-keiki' } })
    }
    const [, , , , turnId, op] = req.url.split('/')
    const t = turns.get(turnId)
    if (!t) { res.statusCode = 404; return res.end('{}') }
    if (op === 'messages') {
      if (!claimSend(t)) { res.statusCode = 429; return res.end(JSON.stringify({ error: 'recipient_reply_required', retryable: false })) }
      const messageId = `msg_out_${++msgSeq}`
      t.bubbles.push({ ...json, messageId, at: Date.now() })
      return res.end(JSON.stringify({ ok: true, messageId }))
    }
    if (op === 'actions') t.actions.push(json)
    res.end(JSON.stringify({ ok: true }))
    if (op === 'complete') t.done(json)
  })
})
await new Promise(r => mock.listen(0, '127.0.0.1', r))
const apiBase = `http://127.0.0.1:${mock.address().port}/api/v1`

const dir = mkdtempSync(join(tmpdir(), 'scoop-demo-'))
const envFile = join(dir, '.dev.vars')
const optional = [`KEIKI_API_KEY=test_key`, `KEIKI_API_BASE=http://127.0.0.1:${mock.address().port}`]
const routing = ['SCOOP_MODEL_WRITE', 'SCOOP_MODEL_TAG', 'SCOOP_MODEL_DECIDE', 'SCOOP_SOURCES'].filter(k => process.env[k]).map(k => `${k}=${process.env[k]}`)
optional.push(...routing)
writeFileSync(envFile, [`OPENCODE_API_KEY=${OPENCODE_API_KEY}`, `MONID_API_KEY=${MONID_API_KEY}`, `SCOOP_MODEL=${SCOOP_MODEL}`, `KEIKI_SIGNING_SECRET=${SECRET}`, ...optional].join('\n'))
execFileSync('npx', ['wrangler', 'd1', 'migrations', 'apply', 'scoop', '--local', '--persist-to', dir], { stdio: 'ignore', env: { ...process.env, CI: '1' } })
const worker = spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--env-file', envFile, '--persist-to', dir, '--test-scheduled'], {
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
})
let log = ''
worker.stdout.on('data', d => { log += d })
worker.stderr.on('data', d => { log += d })
const stop = () => { try { process.kill(-worker.pid, 'SIGTERM') } catch {} ; mock.close() }
const fail = msg => { console.error(`\nFAIL: ${msg}\n--- wrangler ---\n${log.slice(-3000)}`); stop(); process.exit(1) }

const base = `http://127.0.0.1:${PORT}`
for (let i = 0; ; i++) {
  try { if ((await fetch(base)).ok) break } catch {}
  if (i > 120) fail('wrangler dev did not start')
  await new Promise(r => setTimeout(r, 500))
}

const history = []
let n = 0
let lock = Promise.resolve()
const t0 = Date.now()
const clock = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`

/** Sends one signed turn to the Worker and waits for /complete. Keiki runs one turn per conversation at a time. */
function dispatch(messages, silent) {
  const run = lock.then(async () => {
    const turnId = `turn_${++n}`
    let done
    const finished = new Promise(r => { done = r })
    turns.set(turnId, { bubbles: [], actions: [], done })
    const turn = {
      type: 'keiki.turn', version: 1, turnId, agentId: 'agent_test', conversationId: CONVO,
      heldBack: false, silent, quietLoop: false, channel: { channel: 'imessage' },
      messages, history: [...history], context: {}, instructions: '',
      keiki: { apiBase, turnUrl: `${apiBase}/turns/${turnId}`, mcpUrl: `${apiBase}/harness/mcp` },
      deadline: new Date(Date.now() + 240_000).toISOString(),
    }
    const raw = JSON.stringify(turn)
    const ts = Math.floor(Date.now() / 1000)
    const sig = `t=${ts},v1=${createHmac('sha256', SECRET).update(`${ts}.${raw}`).digest('hex')}`
    const started = Date.now()
    const res = await fetch(`${base}/keiki/turn`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'Keiki-Signature': sig, 'Keiki-Turn-Id': turnId, 'Keiki-Turn-Token': 'ht_test' },
      body: raw,
    })
    if (res.status !== 202) fail(`${turnId} got ${res.status}`)
    const complete = await Promise.race([finished, new Promise(r => setTimeout(() => r(null), 240_000))])
    if (!complete) fail(`${turnId} timed out (Keiki kills a turn at its deadline)`)
    if (complete.status !== 'completed') fail(`${turnId} failed: ${complete.error}`)
    const t = turns.get(turnId)
    for (const b of t.bubbles) b.secs = b.at ? (b.at - started) / 1000 : null
    if (t.bubbles.some(b => /\n\s*\n/.test(b.text))) fail(`${turnId} sent a bubble with a blank line inside (should be separate bubbles)`)
    if (t.bubbles.length > 3) fail(`${turnId}: more than 3 bubbles in one turn`)
    return { bubbles: t.bubbles, secs: (Date.now() - started) / 1000 }
  })
  lock = run.catch(() => {})
  return run
}

const show = (b, extra = '') => console.log(`scoop${extra}${b.replyToMessageId ? ' (in thread)' : ''} +${b.secs?.toFixed(1) ?? '?'}s: ${b.text.replace(/\n/g, '\n       ')}`)

async function text(words, opts = {}) {
  sendsSinceReply = 0
  const inId = `msg_in_${n + 1}`
  const msg = { text: words, content: words, messageId: inId, ...(opts.replyTo ? { replyTo: { messageId: opts.replyTo } } : {}) }
  const { bubbles, secs } = await dispatch([msg], false)
  console.log(`\n[${clock()}] you: ${words}${opts.replyTo ? `   (threaded reply to ${opts.replyTo})` : ''}`)
  for (const b of bubbles) show(b)
  console.log(`   [turn ${secs.toFixed(1)}s, ${bubbles.length} bubbles]`)
  if (secs > 30) fail(`a turn took ${secs.toFixed(1)}s; turns must close in well under 30s`)
  const userSaid = [...history.filter(h => h.role === 'user').map(h => h.content), words].join('\n')
  const quoted = bubbles.find(b => unquoteInvented([b.text], userSaid)[0] !== b.text)
  if (quoted) fail(`Scoop put words in quotes the user never said: ${quoted.text}`)
  history.push({ role: 'user', content: words })
  history.push({ role: 'assistant', content: bubbles.map(b => b.text).join('\n\n') })
  return bubbles
}

async function noticeTurn(note) {
  const msg = { text: `[Platform notice] ${note}`, content: `[Platform notice] ${note}`, messageId: `notice_${++msgSeq}`, silent: true, notice: { text: note } }
  const { bubbles } = await dispatch([msg], true)
  const at = Date.now()
  console.log(`\n[${clock()}] (notice: ${note})`)
  for (const b of bubbles) show(b, ' [texted first]')
  for (const b of bubbles) proactive.push({ ...b, arrived: b.at ?? at })
  if (bubbles.length) history.push({ role: 'assistant', content: bubbles.map(b => b.text).join('\n\n') })
}

const waitFor = async (cond, ms) => {
  const until = Date.now() + ms
  while (Date.now() < until) { if (cond()) return true; await new Promise(r => setTimeout(r, 500)) }
  return cond()
}

const promise = /\b(i'?ll|i will|let me) (read|check|look|dig|get back|come back)|come back (to you|with)|get back to you/i

const hi = await text('hey what is this')
if (!hi.length) fail('no greeting')
if (hi.some(b => /\b(link|url|website)\b|\.com\b/i.test(b.text))) fail('first message asks for a link')

await text(INTRO)
const guess = await text(BRAND)
if (!guess.length) fail('no guess')
if (guess.some(b => promise.test(b.text))) fail('guess promises a later message')
if (!guess.some(b => !b.text.startsWith('[') && b.text.length > 80)) fail('no guess of what they sell after the site')
if (guess[0]?.text.startsWith('[poll]')) fail('the poll arrived before the guess')
const allText = () => history.filter(h => h.role === 'assistant').map(h => h.content).join('\n')

// Get-to-know-you answers, then the go-ahead that starts the first scan. The scan runs on the queue:
// the turn says "on it" and closes, and findings arrive as their own texts in proactive turns.
const isFinding = b => /\nwhy: /.test(b.text)
let goAt = 0
let onIt = []
for (const answer of [EDGE, LOSES, WORRY, CONFIRM, 'yes, go']) {
  const at = Date.now()
  const got = await text(answer)
  if (got.some(b => /scanning|reading a month/i.test(b.text))) { goAt = at; onIt = got; break }
}
if (!goAt) fail('the first scan never started after onboarding')
if (onIt[0]?.secs > 10) fail(`first bubble after the go-ahead took ${onIt[0].secs}s`)
const counted = onIt.map(b => b.text.match(/\b(two|three|four|five|2|3|4|5) (things|findings|signals)\b/i)).find(Boolean)
if (counted) fail(`lead-in states a count ("${counted[0]}")`)
// The first finding should come in the go-ahead turn itself (Keiki Tests only shows a turn's own reply).
const inTurn = onIt.find(isFinding)
if (!inTurn) await waitFor(() => proactive.some(isFinding), 60_000)
const firstFinding = inTurn ? { arrived: inTurn.at } : proactive.find(isFinding)
if (!inTurn) console.log('NOTE: the first finding did not make it into the go-ahead turn')
if (!firstFinding) console.log('NOTE: first scan produced no finding in its fast phase')
else {
  const secs = (firstFinding.arrived - goAt) / 1000
  console.log(`\n   [first finding ${secs.toFixed(1)}s after the go-ahead]`)
  if (secs > 30) fail(`first finding took ${secs.toFixed(1)}s (want under 30s)`)
}
// Let the rest phase finish and text its findings too.
await waitFor(() => /scan \d+ rest wrote/.test(log), 150_000)
await new Promise(r => setTimeout(r, 8_000))
await lock
const findings = [...onIt.filter(isFinding), ...proactive.filter(isFinding)]
if (findings.some(f => !/https?:\/\//.test(f.text))) fail('a finding has no source link')

if (findings[0]) {
  const proof = await text('wait show me proof', { replyTo: findings[0].messageId })
  if (!proof.some(b => /https?:\/\//.test(b.text))) fail('proof reply has no link')
}

await text('how are people seeing us lately?')
const report = await text('send me the weekly report')
const cards = report.find(b => b.cards)
if (!cards) fail('no card stack for the report')
if (cards.cards.length < 4) fail(`card stack has ${cards.cards.length} slides (iMessage needs 4+ for a swipeable stack)`)
if (!report.some(b => /receipts/i.test(b.text) && /https?:\/\//.test(b.text))) fail('no receipts bubble with links after the cards')
const aeo = await text('do we show up when people ask chatgpt?')
if (!aeo.some(b => /chatgpt/i.test(b.text))) fail('the AI visibility answer does not say what ChatGPT said (or that it was not checked)')
if (/\b(we're|we are|our) (building|product|customers)\b/i.test(allText())) fail("Scoop spoke as the user's company")
await text(`anyone switching away from ${RIVAL}?`)
await text('ok this is a lot, text me less')

if (/\bpoll\b/i.test(allText())) fail('a reply mentions a poll (polls are off on the shared line)')
await text('start over')
const fresh = await text('hey')
if (fresh.some(b => /resend/i.test(b.text))) fail('start over did not forget the brand')

console.log('\n' + log.split('\n').filter(l => /scan \d+ |model_fallback|interrupt|subrequests|notice/.test(l)).join('\n'))
const over = [...log.matchAll(/subrequests (\S+) (\d+)/g)].filter(m => Number(m[2]) >= 50)
if (over.length) fail(`a job went over the Workers Free limit of 50 subrequests: ${over.map(m => m[0]).join(', ')}`)
console.log('\nPASS')
stop()
process.exit(0)
