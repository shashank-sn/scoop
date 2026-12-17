// Unit tests for finding detection. Run: npm test
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { detect, titleKey } from '../src/scan/detect.ts'

const now = new Date('2026-12-16T12:00:00Z')
const hoursAgo = h => new Date(now.getTime() - h * 3_600_000).toISOString()
let id = 0
const m = (about, hours, tags = {}) => ({ id: ++id, about, url: `https://x.test/${id}`, title: `t${id}`, at: hoursAgo(hours), relevant: 1, sentiment: 'neutral', intent: 'other', theme: 'general', voice: 'customer', ...tags })

test('customers leaving the brand is the top finding', () => {
  const ms = [
    m('brand', 5, { intent: 'switching', sentiment: 'negative', theme: 'pricing' }),
    m('brand', 10, { intent: 'complaining', sentiment: 'negative', theme: 'pricing' }),
    m('category', 3, { intent: 'asking' }),
    m('category', 4, { intent: 'asking' }),
  ]
  const out = detect(ms, { now, mode: 'shift' })
  assert.equal(out[0].kind, 'leak')
  assert.equal(out[0].theme, 'pricing')
  assert.equal(out[0].recent, 2)
  assert.ok(out.some(c => c.kind === 'demand'))
})

test('rival heat needs a jump over its own baseline', () => {
  const quiet = Array.from({ length: 30 }, (_, i) => m('competitor:Paddle', 72 + i * 24))
  const spike = Array.from({ length: 6 }, (_, i) => m('competitor:Paddle', i + 1, { theme: 'launch' }))
  assert.ok(!detect(quiet, { now, mode: 'shift' }).some(c => c.kind === 'rival_heat'))
  const hot = detect([...quiet, ...spike], { now, mode: 'shift' }).find(c => c.kind === 'rival_heat')
  assert.ok(hot)
  assert.equal(hot.theme, 'launch')
})

test('unhappy rival customers are an opening, irrelevant mentions are ignored', () => {
  const ms = [
    m('competitor:Adyen', 2, { intent: 'switching', sentiment: 'negative' }),
    m('competitor:Adyen', 3, { intent: 'complaining', sentiment: 'negative' }),
    m('competitor:Adyen', 3, { intent: 'complaining', sentiment: 'negative', relevant: 0 }),
  ]
  const out = detect(ms, { now, mode: 'shift' })
  const opening = out.find(c => c.kind === 'opening')
  assert.equal(opening.recent, 2)
  assert.equal(out.filter(c => c.about === 'competitor:Adyen').length, 1)
})

test('repeated authors are flagged as possible seeding', () => {
  const ms = [1, 2, 3].map(h => m('competitor:Rivalco', h, { intent: 'recommending', sentiment: 'negative', author: 'u/same' }))
  assert.deepEqual(detect(ms, { now, mode: 'shift' })[0].seeding, ['u/same'])
})

test('disliked kinds rank lower', () => {
  const ms = [
    m('brand', 2, { intent: 'switching', sentiment: 'negative' }),
    m('brand', 3, { intent: 'switching', sentiment: 'negative' }),
    m('category', 2, { intent: 'asking' }),
    m('category', 3, { intent: 'asking' }),
  ]
  assert.equal(detect(ms, { now, mode: 'shift' })[0].kind, 'leak')
  assert.equal(detect(ms, { now, mode: 'shift', disliked: { leak: 2 } })[0].kind, 'demand')
})

test('press outlets repeating a story are not a customer complaint', () => {
  const ms = [1, 2].map(h => m('competitor:Jira', h, { intent: 'complaining', sentiment: 'negative', author: 'itsfoss', voice: 'press' }))
  assert.equal(detect(ms, { now, mode: 'shift' }).length, 0)
})

test('showcase pages that like the design are not praise; recommendations from people are', () => {
  const gallery = [1, 2, 3].map(h => m('brand', h, { intent: 'other', sentiment: 'positive', voice: 'vendor' }))
  assert.equal(detect(gallery, { now, mode: 'snapshot' }).length, 0)
  const fans = [1, 2].map(h => m('brand', h, { intent: 'recommending', sentiment: 'positive', voice: 'customer', author: `u${h}` }))
  assert.equal(detect(fans, { now, mode: 'snapshot' })[0].kind, 'praise')
})

test('snapshot reads the whole month and accepts single mentions', () => {
  const ms = [m('brand', 24 * 20, { intent: 'complaining', sentiment: 'negative' })]
  assert.equal(detect(ms, { now, mode: 'shift' }).length, 0)
  assert.equal(detect(ms, { now, mode: 'snapshot' })[0].kind, 'leak')
})

test('titleKey folds syndicated copies together', () => {
  assert.equal(titleKey('Stripe raises prices!'), titleKey('stripe  raises prices'))
})
