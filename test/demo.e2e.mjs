// End-to-end demo conversation, as a person would text it. Plays Keiki's side (signed turns, a mock
// turn API that records bubbles) against `wrangler dev` with a fresh local D1. Model and Monid calls
// are real, so it costs a few cents. Prints the whole chat.
//
//   OPENCODE_API_KEY=... MONID_API_KEY=... SCOOP_MODEL=glm-5.3-flash npm run test:demo
import { execFileSync, spawn } from 'node:child_process'
import { unquoteInvented } from '../src/chat/guards.ts'
/** Must match PLAN_MARK in src/chat/plan.ts (this script runs without the .ts loader). */
const PLAN_MARK = "here's what i'll keep an eye on"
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
/** The real check-in waits 210 s; the test shortens it. */
const CHECKIN_SECS = 6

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
const tapbacks = []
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
const optional = [`KEIKI_API_KEY=test_key`, `KEIKI_API_BASE=http://127.0.0.1:${mock.address().port}`, `SCOOP_CHECKIN_SECONDS=${CHECKIN_SECS}`]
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
/** Reads or writes the local D1 the Worker uses. */
const d1 = sql => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'scoop', '--local', '--persist-to', dir, '--json', '--command', sql], { env: { ...process.env, CI: '1' } }).toString())[0].results
const URLS = /https?:\/\/\S+/g
const prose = t => t.replace(URLS, '').trim()
/** Every chat reply checked for shape: short bubbles, one question, few links, a human pace. */
const shapes = []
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
    return { bubbles: t.bubbles, actions: t.actions, secs: (Date.now() - started) / 1000 }
  })
  lock = run.catch(() => {})
  return run
}

const show = (b, extra = '') => console.log(`scoop${extra}${b.replyToMessageId ? ' (in thread)' : ''} +${b.secs?.toFixed(1) ?? '?'}s: ${b.text.replace(/\n/g, '\n       ')}`)

async function text(words, opts = {}) {
  sendsSinceReply = 0
  const inId = `msg_in_${n + 1}`
  const msg = { text: words, content: words, messageId: inId, ...(opts.replyTo ? { replyTo: { messageId: opts.replyTo } } : {}) }
  const { bubbles, actions, secs } = await dispatch([msg], false)
  const taps = actions.filter(a => a.action === 'react' && a.messageId === inId).map(a => a.emoji)
  tapbacks.push({ words, taps })
  console.log(`\n[${clock()}] you: ${words}${opts.replyTo ? `   (threaded reply to ${opts.replyTo})` : ''}`)
  for (const b of bubbles) show(b)
  if (taps.length) console.log(`   [tapbacks on your text: ${taps.join(' then ')}]`)
  console.log(`   [turn ${secs.toFixed(1)}s, ${bubbles.length} bubbles]`)
  if (secs > 30) fail(`a turn took ${secs.toFixed(1)}s; turns must close in well under 30s`)
  // Shape: findings and the report carry their own fixed format; everything else is chat.
  const chat = bubbles.filter(b => !/\nwhy: /.test(b.text) && !/\/r\/[\w-]{22}/.test(b.text) && !b.text.startsWith('['))
  const longest = Math.max(0, ...chat.map(b => prose(b.text).length))
  const links = bubbles.flatMap(b => b.text.match(URLS) ?? []).length
  // Questions asked: bubbles that end with one, and every question in the last of them (a rhetorical one mid-bubble is fine).
  const asking = chat.filter(b => b.text.trim().endsWith('?'))
  const questions = asking.length + Math.max(0, (asking.at(-1)?.text.match(/\?/g)?.length ?? 0) - 1)
  const gaps = bubbles.slice(1).map((b, i) => (b.at && bubbles[i].at ? (b.at - bubbles[i].at) / 1000 : null)).filter(g => g !== null)
  shapes.push({ words, bubbles: bubbles.length, longest, links, questions, gaps })
  if (longest > 260) fail(`a chat bubble is ${longest} characters (want short texts): ${chat.find(b => prose(b.text).length === longest).text}`)
  if (links > (opts.replyTo ? 2 : 1) + bubbles.filter(b => /\nwhy: /.test(b.text)).length) fail(`too many links in one reply (${links})`)
  if (questions > 1) fail(`more than one question in one reply: ${chat.map(b => b.text).join(' | ')}`)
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

// They go quiet on the next question: Scoop checks in once, offering to start with what it knows.
let checkedIn = false
if (guess.at(-1)?.text.trim().endsWith('?')) {
  checkedIn = await waitFor(() => proactive.some(b => /say yes/i.test(b.text)), (CHECKIN_SECS + 30) * 1000)
  if (!checkedIn) {
    if (/checkin_held/.test(log)) console.log(`NOTE: check-in held (${log.match(/checkin_held \S+ (\S+)/)?.[1]}), so it was not tested this run`)
    else fail('no check-in after Scoop asked a question and the user went quiet')
  } else {
    await new Promise(r => setTimeout(r, (CHECKIN_SECS + 4) * 1000))
    if (proactive.filter(b => /say yes/i.test(b.text)).length !== 1) fail('more than one check-in')
  }
} else console.log('NOTE: the guess did not end with a question, so no check-in was due')
const allText = () => history.filter(h => h.role === 'assistant').map(h => h.content).join('\n')

// Get-to-know-you answers, then the go-ahead that starts the first scan. The scan runs on the queue:
// the turn says "on it" and closes, and findings arrive as their own texts in proactive turns.
const isFinding = b => /\nwhy: /.test(b.text)
let goAt = 0
let onIt = []
for (const answer of [...(checkedIn ? ['yeah go for it'] : []), EDGE, LOSES, WORRY, CONFIRM, 'yes, go']) {
  const at = Date.now()
  const got = await text(answer)
  if (got.some(b => /scanning|reading a month/i.test(b.text))) { goAt = at; onIt = got; break }
}
if (!goAt) fail('the first scan never started after onboarding')
if (onIt[0]?.secs > 10) fail(`first bubble after the go-ahead took ${onIt[0].secs}s`)
const plan = onIt.find(b => b.text.startsWith(PLAN_MARK))
if (!plan) fail('the go-ahead turn did not play back the watch list and the weekly slot')
if (!/monday 9am your time/.test(plan.text)) fail(`the plan bubble did not propose monday 9am: ${plan.text}`)
if (onIt.at(-1) !== plan) fail('the plan bubble was not the last text of the go-ahead turn')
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
if (findings.some(f => (f.text.match(URLS) ?? []).length !== 1)) fail('a finding carries more than one link')
// Link relevance: print each finding's claim next to the title of the page it links, for a human read.
for (const f of findings) {
  const link = f.text.match(URLS)[0]
  const title = d1(`SELECT title FROM mention WHERE url = '${link.replace(/'/g, "''")}' LIMIT 1`)[0]?.title ?? '(no stored mention)'
  console.log(`   [finding: ${f.text.split('\n')[0]}\n    links: ${title}]`)
}

if (findings[0]) {
  const proof = await text('wait show me proof', { replyTo: findings[0].messageId })
  if (!proof.some(b => /https?:\/\//.test(b.text))) fail('proof reply has no link')
}

// The plan question was the last thing Scoop asked: answer it with another slot.
await text('make it fridays at 4pm')
const slot = d1(`SELECT report_status, report_day, report_hour FROM workspace WHERE id = '${CONVO}'`)[0]
console.log(`   [weekly slot in D1: ${JSON.stringify(slot)}]`)
if (slot?.report_status !== 'on' || slot.report_day !== 5 || slot.report_hour !== 16) fail(`the weekly slot was not saved as friday 4pm: ${JSON.stringify(slot)}`)

// shashank's question from the screen recording: a tight answer and one question, not three essays.
const advice = await text('what do i do with this information?')
if (advice.length > 3) fail(`the advice answer took ${advice.length} bubbles`)
const adviceChars = advice.reduce((n, b) => n + prose(b.text).length, 0)
console.log(`   [advice answer: ${advice.length} bubbles, ${adviceChars} characters]`)
if (adviceChars > 560) fail(`the advice answer is ${adviceChars} characters (want a tight reply)`)

await text('how are people seeing us lately?')
const report = await text('send me the weekly report')
const linkBubble = report.find(b => /\/r\/[\w-]{22}\s*$/.test(b.text))
if (!linkBubble) fail('the report did not arrive as a text with a link')
if (report.length > 2) fail(`the report took ${report.length} bubbles (want the link bubble, at most one line more)`)
const reportUrl = linkBubble.text.trim().split('\n').at(-1)
if (!/\d/.test(linkBubble.text.split('\n')[1] ?? '')) fail('the report text has no headline numbers')
const page = await fetch(reportUrl)
const html = await page.text()
if (page.status !== 200) fail(`report page answered ${page.status}`)
for (const tag of ['og:title', 'og:description', 'og:image', 'class="chart"', 'Why it matters']) if (!html.includes(tag) && !(tag === 'class="chart"' && /No mentions about you/.test(html))) fail(`report page is missing ${tag}`)
if (/<script/i.test(html)) fail('report page has a script')
const og = await fetch(`${base}/og.png`)
if (og.status !== 200 || og.headers.get('content-type') !== 'image/png') fail('og.png is not served')
if ((await fetch(`${base}/r/not-a-real-report-id-000000`)).status !== 404) fail('an unknown report id does not 404')
console.log(`   [report page ${reportUrl}: ${html.length} bytes, og tags present]`)
const synth = log.match(/report_synth (\{.*\})/)?.[1]
console.log(`   [report synthesis: ${synth ?? 'not logged'}]`)
if (process.env.SCOOP_MODEL_DECIDE && !/"decided":true/.test(synth ?? '')) console.log('NOTE: the decision model did not score the findings this run')
if (process.env.SCOOP_TEST_SAVE) {
  // Keep the page and its frozen snapshot: "start over" below deletes the report row.
  const id = reportUrl.split('/').at(-1)
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'scoop', '--local', '--persist-to', dir, '--json', '--command', `SELECT data FROM report WHERE id='${id}'`], { env: { ...process.env, CI: '1' } }).toString()
  writeFileSync(`${process.env.SCOOP_TEST_SAVE}/report.html`, html)
  writeFileSync(`${process.env.SCOOP_TEST_SAVE}/report.json`, JSON.parse(out)[0].results[0].data)
}
const aeo = await text('do we show up when people ask chatgpt?')
if (!aeo.some(b => /chatgpt/i.test(b.text))) fail('the AI visibility answer does not say what ChatGPT said (or that it was not checked)')
if (/\b(we're|we are|our) (building|product|customers)\b/i.test(allText())) fail("Scoop spoke as the user's company")
await text(`anyone switching away from ${RIVAL}?`)
await text("hahaha ok that's actually useful")
await text('ok this is a lot, text me less')
await text('actually pause everything for a week')
const paused = d1(`SELECT alerts, paused_until FROM workspace WHERE id = '${CONVO}'`)[0]
console.log(`   [after pause: ${JSON.stringify(paused)}]`)
if (!paused?.paused_until) fail('pause did not pause')
await text('ok you can text me again')
const resumed = d1(`SELECT alerts, paused_until FROM workspace WHERE id = '${CONVO}'`)[0]
console.log(`   [after resume: ${JSON.stringify(resumed)}]`)
if (resumed?.paused_until) fail('resume did not resume')

// A proactive alert, end to end: a background finding the decision model scored as act-this-week, then the
// background chain runs (its row is made overdue, and any request restarts it). Scoop texts that one finding alone.
d1(`UPDATE workspace SET tz = 'Asia/Kolkata', alerts = 'urgent' WHERE id = '${CONVO}'`)
d1(`DELETE FROM notice WHERE workspace_id = '${CONVO}' AND kind = 'alert'`)
d1(`INSERT INTO finding (workspace_id, brand_id, key, kind, body, evidence, to_text, score) SELECT '${CONVO}', id, 'leak:test:alert:1', 'leak', '🚨 3 of your users say exports broke this week
why: teams that can''t export churn fast
do: post a status note and dm the three threads today
https://example.com/exports-broke', '[]', 0, 0.92 FROM brand WHERE workspace_id = '${CONVO}'`)
d1(`INSERT INTO finding (workspace_id, brand_id, key, kind, body, evidence, to_text, score) SELECT '${CONVO}', id, 'praise:test:alert:1', 'praise', '💚 two people recommended you
why: x
do: y
https://example.com/praise', '[]', 0, 0.2 FROM brand WHERE workspace_id = '${CONVO}'`)
d1('UPDATE tick SET due_at = 0')
const before = proactive.length
await fetch(base)
const alerted = await waitFor(() => proactive.slice(before).some(b => /exports broke/.test(b.text)), 60_000)
await new Promise(r => setTimeout(r, 4_000))
const alertBubbles = proactive.slice(before)
if (!alerted) fail('no proactive alert for an act-this-week finding')
if (alertBubbles.length !== 1) fail(`the alert sent ${alertBubbles.length} bubbles (want the one finding): ${alertBubbles.map(b => b.text).join(' | ')}`)
if (alertBubbles.some(b => /recommended you/.test(b.text))) fail('a low-priority finding was texted as an alert')
await fetch(base)
d1('UPDATE tick SET due_at = 0')
await fetch(base)
await new Promise(r => setTimeout(r, 6_000))
if (proactive.length !== before + 1) fail('the same finding was alerted twice')

// Tapbacks: 👀 on every text while Scoop thinks, then 👍 or the mood.
const missing = tapbacks.filter(t => t.taps[0] !== '👀' || t.taps.length < 2)
if (missing.length) fail(`tapbacks missing on: ${missing.map(t => `${t.words} (${t.taps.join(',') || 'none'})`).join('; ')}`)
const laugh = tapbacks.find(t => t.words.startsWith('hahaha'))
if (laugh?.taps.at(-1) !== 'laugh') fail(`a joke got ${laugh?.taps.at(-1)} instead of haha`)
if (!tapbacks.some(t => t.taps.at(-1) === 'like')) fail('no thumbs up after a plain text')
if (/\bpoll\b/i.test(allText())) fail('a reply mentions a poll (polls are off on the shared line)')
await text('start over')
const fresh = await text('hey')
if (fresh.some(b => b.text.toLowerCase().includes(BRAND.split('.')[0].toLowerCase()))) fail('start over did not forget the brand')

console.log('\n' + shapes.map(s => `   [shape] ${s.words.slice(0, 40).padEnd(40)} bubbles=${s.bubbles} longest=${s.longest} links=${s.links} q=${s.questions} gaps=${s.gaps.map(g => g.toFixed(1)).join(',')}`).join('\n'))
console.log('\n' + log.split('\n').filter(l => /scan \d+ |model_fallback|alert_|subrequests|notice|report_synth/.test(l)).join('\n'))
const over = [...log.matchAll(/subrequests (\S+) (\d+)/g)].filter(m => Number(m[2]) >= 50)
if (over.length) fail(`a job went over the Workers Free limit of 50 subrequests: ${over.map(m => m[0]).join(', ')}`)
console.log('\nPASS')
stop()
process.exit(0)
