// Unit tests for the report link: the snapshot numbers, the text that carries the link, and the page. Run: npm test
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { composeReport, reportId, summaryLines } from '../src/report/report.ts'
import { renderReport } from '../src/report/page.ts'

const now = new Date('2026-12-16T12:00:00Z')
export const sample = () => {
  const mentions = [
    ...Array.from({ length: 9 }, (_, i) => ({ about: 'brand', sentiment: 'positive', at: `2026-12-${String(10 + (i % 7)).padStart(2, '0')}T09:00:00Z` })),
    ...Array.from({ length: 3 }, (_, i) => ({ about: 'brand', sentiment: 'negative', at: `2026-12-1${4 + i}T09:00:00Z` })),
    { about: 'brand', sentiment: 'neutral', at: '2026-12-15T09:00:00Z' },
    { about: 'brand', sentiment: 'positive', at: '2026-11-01T09:00:00Z' },
  ]
  return composeReport({
    brand: { name: 'Resend', url: 'resend.com' },
    days: 7,
    now,
    mentions,
    perception: {
      mentions_about_you: 13,
      sentiment: { positive: 9, negative: 3, neutral: 1 },
      themes: { 'developer experience': 6, deliverability: 4, unknown: 3 },
      who_is_talking: { customer: 7, prospect: 3 },
      share_of_voice_mentions_vs_rivals: { SendGrid: 17, Resend: 13, Postmark: 6 },
      examples: [
        { title: 'Resend made our onboarding emails painless', url: 'https://www.reddit.com/r/saas/comments/abc', sentiment: 'positive', source: 'reddit.com' },
        { title: 'Resend <script>alert(1)</script> bounced', url: 'javascript:alert(1)', sentiment: 'negative', source: 'x' },
      ],
    },
    findings: [
      { body: '🚨 SendGrid users are asking for alternatives after the price change\nwhy: your buyer is indie devs, and they are shopping right now\ndo: post a migration guide in r/webdev this week\nhttps://www.reddit.com/r/webdev/comments/xyz' },
    ],
    ai: [
      { engine: 'chatgpt', question: 'best email api for developers', named: '["SendGrid","Resend","Postmark"]', url: 'https://chatgpt.com/share/1' },
      { engine: 'perplexity', question: 'best email api for developers', named: '["Postmark","SendGrid"]', url: 'https://www.perplexity.ai/search/1' },
      { engine: 'google_ai_overview', question: 'transactional email api', named: '["Resend"]', url: null },
    ],
  })
}

test('the snapshot counts what was stored, every day of the window', () => {
  const d = sample()
  assert.equal(d.total, 13)
  assert.deepEqual(d.sentiment, { positive: 9, negative: 3, neutral: 1 })
  assert.equal(d.daily.length, 7)
  assert.equal(d.daily[0].day, '2026-12-10')
  assert.equal(d.daily.at(-1).day, '2026-12-16')
  assert.equal(d.daily.reduce((s, x) => s + x.positive + x.negative + x.neutral, 0), 13) // the November one is outside
  assert.deepEqual(d.voice.map(v => [v.name, v.n, v.you]), [['SendGrid', 17, false], ['Resend', 13, true], ['Postmark', 6, false]])
  assert.equal(d.ai.answers, 3)
  assert.equal(d.ai.named, 2)
  assert.equal(d.ai.first, 1)
  assert.deepEqual(d.ai.engines, ['ChatGPT', 'Perplexity', 'Google AI Overview'])
  assert.equal(d.findings[0].todo, 'post a migration guide in r/webdev this week')
  assert.ok(d.sources.every(s => /^https?:\/\//.test(s.url)), 'no non-http sources')
  assert.deepEqual(d.themes.map(t => t.name), ['developer experience', 'deliverability'])
})

test('the text is two short lines with real numbers', () => {
  const lines = summaryLines(sample())
  assert.equal(lines.length, 2)
  assert.match(lines[1], /13 mentions about you, 69% positive/)
  assert.match(lines[1], /you 13 vs SendGrid 17/)
  assert.match(lines[1], /named in 2 of 3 AI answers/)
  assert.ok(lines.every(l => !l.includes('\n')))
})

test('report ids are long, url-safe and random', () => {
  const ids = new Set(Array.from({ length: 200 }, reportId))
  assert.equal(ids.size, 200)
  for (const id of ids) assert.match(id, /^[\w-]{22}$/)
})

test('the page has the link preview tags, the charts and safe links', () => {
  const html = renderReport(sample(), 'https://scoop.test/r/abc', 'https://scoop.test')
  assert.match(html, /<meta property="og:title" content="Resend: the read, last 7 days">/)
  assert.match(html, /<meta property="og:image" content="https:\/\/scoop.test\/og.png">/)
  assert.match(html, /og:description" content="13 mentions about you/)
  assert.match(html, /class="chart"/)
  assert.match(html, /class="col" tabindex="0"/)
  assert.match(html, /Why it matters/)
  assert.match(html, /Do next/)
  assert.match(html, /What AI answer engines say/)
  assert.doesNotMatch(html, /prefers-color-scheme/)
  assert.match(html, /font-family:Allo/)
  assert.doesNotMatch(html, /<script/i)
  assert.doesNotMatch(html, /javascript:/i)
  assert.match(html, /rel="noopener noreferrer nofollow"/)
  assert.doesNotMatch(html, /https?:\/\/(?!scoop\.test|www\.reddit|chatgpt|www\.perplexity|resend\.com)[\w.-]+\.(com|net|io)\/[\w/.-]*\.(js|css|woff2?)/, 'loads nothing from elsewhere')
})

test('an empty week still renders without charts that lie', () => {
  const d = composeReport({
    brand: { name: 'Quiet', url: null },
    days: 7,
    now,
    mentions: [],
    perception: { mentions_about_you: 0, sentiment: {}, themes: {}, who_is_talking: {}, share_of_voice_mentions_vs_rivals: {}, examples: [] },
    findings: [],
    ai: [],
  })
  assert.equal(d.ai, null)
  assert.match(summaryLines(d)[1], /quiet stretch/)
  const html = renderReport(d, 'https://scoop.test/r/x', 'https://scoop.test')
  assert.match(html, /No mentions about you in this window yet/)
  assert.match(html, /nothing needs a move right now/)
})
