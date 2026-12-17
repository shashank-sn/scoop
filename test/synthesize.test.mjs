// Unit tests for the report's decision layer: ranking by decision-model score, priority labels, and the guard
// that only keeps play steps tied to a real finding. Run: npm test
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { acceptDraft, priorityOf, rankFindings } from '../src/report/synthesize.ts'
import { renderReport } from '../src/report/page.ts'
import { sample } from './report.test.mjs'

test('priorityOf maps decision scores to labels', () => {
  assert.equal(priorityOf(0.9), 'act')
  assert.equal(priorityOf(0.66), 'act')
  assert.equal(priorityOf(0.5), 'plan')
  assert.equal(priorityOf(0.1), 'watch')
  assert.equal(priorityOf(null), null)
})

test('rankFindings orders by score, keeps unscored after in original order', () => {
  const r = rankFindings(['a', 'b', 'c', 'd'], [0.2, null, 0.9, null])
  assert.deepEqual(r.map(x => x.item), ['c', 'a', 'b', 'd'])
  assert.deepEqual(rankFindings(['a', 'b'], null).map(x => x.item), ['a', 'b'])
})

test('acceptDraft drops steps that point at no finding, dupes, and caps at 3', () => {
  const findings = [
    { what: 'w0', why: 'y', todo: 't', link: 'https://a.test/0' },
    { what: 'w1', why: 'y', todo: 't', link: 'https://a.test/1' },
  ]
  const { bottomLine, play } = acceptDraft(
    {
      bottom_line: '  Buyers are shopping. Ship the guide.  ',
      play: [
        { i: 1, do: 'Post the guide', why: 'they are looking now' },
        { i: 1, do: 'dupe', why: '' },
        { i: 7, do: 'made up', why: '' },
        { i: 0, do: '', why: 'empty do' },
        { i: 0, do: 'Reply in thread', why: 'warm leads' },
      ],
    },
    findings,
  )
  assert.equal(bottomLine, 'Buyers are shopping. Ship the guide.')
  assert.deepEqual(play.map(p => [p.do, p.link]), [['Post the guide', 'https://a.test/1'], ['Reply in thread', 'https://a.test/0']])
  assert.deepEqual(acceptDraft(null, findings), { bottomLine: '', play: [] })
})

test('page shows bottom line, priority pill, play with source, and a plain footer', () => {
  const d = sample()
  d.findings[0].priority = 'act'
  d.bottomLine = 'SendGrid users are shopping. Publish a migration guide this week.'
  d.play = [{ do: 'Post a migration guide in r/webdev', why: 'indie devs are shopping now', link: d.findings[0].link }]
  d.models = { decide: 'jev-1.13', write: 'glm-5.3' }
  const html = renderReport(d, 'https://x.test/r/abc', 'https://x.test')
  assert.match(html, /class="bottom"/)
  assert.match(html, /Act this week/)
  assert.match(html, /Post a migration guide in r\/webdev/)
  assert.match(html, /<footer>.*Made by Scoop!<\/span><\/footer>/)
  assert.doesNotMatch(html, /jev-1\.13|glm-5\.3/)
  assert.doesNotMatch(html, /<script/i)
})

test('a chat-turn report reuses the synthesis the queue job cached, without calling a model', async () => {
  const { synthesize, synthKey } = await import('../src/report/synthesize.ts')
  const d = sample()
  const cached = { findings: d.findings.map(f => ({ ...f, priority: 'act' })), bottomLine: 'Cached line.', play: [], models: { decide: 'jev-1.13', write: 'glm-5.3' } }
  const asked = []
  const DB = { prepare: sql => ({ bind: (...args) => ({ first: async () => (asked.push([sql, args]), args[1] === synthKey(d) ? { data: JSON.stringify(cached) } : null) }) }) }
  const out = await synthesize({ DB }, d, {}, 10_000, 5)
  assert.equal(out.bottomLine, 'Cached line.')
  assert.equal(out.findings[0].priority, 'act')
  assert.equal(asked.length, 1)
})
