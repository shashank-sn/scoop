// End-to-end demo conversation, as a person would text it. Plays Keiki's side (signed turns, a mock
// turn API that records bubbles) against `wrangler dev` with a fresh local D1. Model and Monid calls
// are real, so it costs a few cents. Prints the whole chat.
//
//   OPENCODE_API_KEY=... MONID_API_KEY=... SCOOP_MODEL=glm-5.3-flash npm run test:demo
import { execFileSync, spawn } from 'node:child_process'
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
const BRAND = process.env.SCOOP_TEST_TEXT || 'linear.app'
const CONFIRM = process.env.SCOOP_TEST_CONFIRM || 'yeah mostly startup eng teams. main rivals are jira and shortcut'
const RIVAL = process.env.SCOOP_TEST_RIVAL || 'jira'
const PORT = 8798
const SECRET = `whsec_test_${randomBytes(16).toString('hex')}`
const CONVO = '+15555550199'

// Mock Keiki turn API. Each turn has its own URL; bubbles get message ids like a real line.
const turns = new Map()
let msgSeq = 0
const mock = createServer((req, res) => {
  let body = ''
  req.on('data', c => { body += c })
  req.on('end', () => {
    const json = body ? JSON.parse(body) : null
    res.setHeader('content-type', 'application/json')
    // Mock of Keiki's turn MCP server: offers a native poll, the way an iMessage line does.
    if (req.url.startsWith('/api/v1/harness/mcp')) {
      const turn = [...turns.values()].at(-1)
      const reply = result => res.end(JSON.stringify({ jsonrpc: '2.0', id: json.id, result }))
      if (json.method === 'tools/list') return reply({ tools: [{ name: 'ask_question', description: 'Send a native iMessage poll to the contact.', inputSchema: { type: 'object', properties: { question: { type: 'string' }, options: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 4 } }, required: ['question', 'options'] } }] })
      if (json.method === 'tools/call') { turn.bubbles.push({ text: `[poll] ${json.params.arguments.question} ${JSON.stringify(json.params.arguments.options)}`, messageId: `poll_${++msgSeq}` }); return reply({ content: [{ type: 'text', text: '{"ok":true,"sent":"poll"}' }] }) }
      return reply({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'mock-keiki' } })
    }
    const [, , , , turnId, op] = req.url.split('/')
    const t = turns.get(turnId)
    if (!t) { res.statusCode = 404; return res.end('{}') }
    if (op === 'messages') {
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
const optional = ['SCOOP_MODEL_WRITE', 'SCOOP_MODEL_TAG', 'SCOOP_MODEL_DECIDE', 'SCOOP_SOURCES'].filter(k => process.env[k]).map(k => `${k}=${process.env[k]}`)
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
async function text(words, opts = {}) {
  const turnId = `turn_${++n}`
  let done
  const finished = new Promise(r => { done = r })
  turns.set(turnId, { bubbles: [], actions: [], done })
  const inId = `msg_in_${n}`
  const turn = {
    type: 'keiki.turn', version: 1, turnId, agentId: 'agent_test', conversationId: CONVO,
    heldBack: false, silent: false, quietLoop: false, channel: { channel: 'imessage' },
    messages: [{ text: words, content: words, messageId: inId, ...(opts.replyTo ? { replyTo: { messageId: opts.replyTo } } : {}) }],
    history: [...history], context: {}, instructions: '',
    keiki: { apiBase, turnUrl: `${apiBase}/turns/${turnId}`, mcpUrl: `${apiBase}/harness/mcp` },
    deadline: new Date(Date.now() + 240_000).toISOString(),
  }
  const raw = JSON.stringify(turn)
  const ts = Math.floor(Date.now() / 1000)
  const sig = `t=${ts},v1=${createHmac('sha256', SECRET).update(`${ts}.${raw}`).digest('hex')}`
  const res = await fetch(`${base}/keiki/turn`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Keiki-Signature': sig, 'Keiki-Turn-Id': turnId, 'Keiki-Turn-Token': 'ht_test' },
    body: raw,
  })
  if (res.status !== 202) fail(`turn ${n} got ${res.status}`)
  const started = Date.now()
  const complete = await Promise.race([finished, new Promise(r => setTimeout(() => r(null), 240_000))])
  if (!complete) fail(`turn ${n} timed out`)
  if (complete.status !== 'completed') fail(`turn ${n} failed: ${complete.error}`)
  const t = turns.get(turnId)
  console.log(`\nyou: ${words}${opts.replyTo ? `   (threaded reply to ${opts.replyTo})` : ''}`)
  for (const b of t.bubbles) console.log(`scoop${b.replyToMessageId ? ' (in thread)' : ''} +${b.at ? ((b.at - started) / 1000).toFixed(1) : '?'}s: ${b.text.replace(/\n/g, '\n       ')}`)
  if (t.bubbles.some(b => /\n\s*\n/.test(b.text))) fail(`turn ${n} sent a bubble with a blank line inside (should be separate bubbles)`)
  for (const b of t.bubbles) b.secs = b.at ? (b.at - started) / 1000 : null
  console.log(`   [${((Date.now() - started) / 1000).toFixed(1)}s, ${t.bubbles.length} bubbles]`)
  if (t.bubbles.length > 3) fail('more than 3 bubbles in one turn')
  history.push({ role: 'user', content: words })
  history.push({ role: 'assistant', content: t.bubbles.map(b => b.text).join('\n\n') })
  return t.bubbles
}

const promise = /\b(i'?ll|i will|let me) (read|check|look|dig|get back|come back)|come back (to you|with)|get back to you/i

const hi = await text('hey what is this')
if (!hi.length) fail('no greeting')

const guess = await text(BRAND)
if (!guess.length) fail('no guess')
if (guess.some(b => promise.test(b.text))) fail('guess promises a later message')
if (!guess.some(b => !b.text.startsWith('[poll]') && b.text.length > 80)) fail('turn 2 has no guess of what they sell')
if (guess[0]?.text.startsWith('[poll]')) fail('the poll arrived before the guess')

const brief = await text(CONFIRM)
const findings = brief.filter(b => /\nwhy: /.test(b.text))
if (!findings.length) console.log('NOTE: first scan produced no findings (quiet month or tagging miss)')
if (findings.some(f => !/https?:\/\//.test(f.text))) fail('a finding has no source link')
if (brief[0]?.secs > 10) fail(`first bubble after the correction took ${brief[0].secs}s`)
if (findings[0] && findings[0].secs > 30) fail(`first finding took ${findings[0].secs}s (want under 30s)`)
const counted = brief.map(b => b.text.match(/\b(two|three|four|five|2|3|4|5) (things|findings|signals)\b/i)).find(Boolean)
if (counted) fail(`lead-in states a count ("${counted[0]}")`)

if (findings[0]) {
  const proof = await text('wait show me proof', { replyTo: findings[0].messageId })
  if (!proof.some(b => /https?:\/\//.test(b.text))) fail('proof reply has no link')
}

await text('how are people seeing us lately?')
await text('do we show up when people ask chatgpt for a tracker?')
await text(`anyone switching away from ${RIVAL}?`)

console.log('\n' + log.split('\n').filter(l => /scan \d+ |model_fallback|interrupt/.test(l)).join('\n'))
console.log('\nPASS')
stop()
process.exit(0)
