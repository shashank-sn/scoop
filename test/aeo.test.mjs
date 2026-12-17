import assert from 'node:assert/strict'
import { test } from 'node:test'
import { detectAeo, namedInOrder } from '../src/scan/aeo.ts'

const brand = { id: 1, workspace_id: 'w', name: 'Linear', url: null, sells: 'issue tracking', buyer: 'startup eng teams', competitors: ['Jira', 'Shortcut'], confirmed: 1, last_scan_at: null, last_ai_at: null }
const row = (engine, named) => ({ engine, question: 'best issue tracker for startups', named: JSON.stringify(named), url: 'https://chatgpt.com/?prompt=x', run_at: '2026-12-16 05:00:00' })

test('names are found in order, on word boundaries', () => {
  assert.deepEqual(namedInOrder('Try Shortcut, or Linear. Jira-heavy teams...', ['Linear', 'Jira', 'Shortcut']), ['Shortcut', 'Linear', 'Jira'])
  assert.deepEqual(namedInOrder('nonlinear thinking', ['Linear']), [])
})

test('a rival gaining answers since last run is a rise', () => {
  const before = [row('chatgpt', ['Linear']), row('perplexity', ['Linear']), row('google_ai_overview', ['Linear'])]
  const after = [row('chatgpt', ['Shortcut', 'Linear']), row('perplexity', ['Linear', 'Shortcut']), row('google_ai_overview', ['Linear'])]
  const [c] = detectAeo(brand, after, before, '2026-12-16')
  assert.equal(c.kind, 'ai_rival_rise')
  assert.equal(c.about, 'competitor:Shortcut')
})

test('the brand missing where a rival is named is a gap', () => {
  const now = [row('chatgpt', ['Jira']), row('perplexity', ['Jira', 'Shortcut']), row('google_ai_overview', ['Jira'])]
  assert.equal(detectAeo(brand, now, [], '2026-12-16')[0].kind, 'ai_gap')
})

test('first look with the brand named first is a lead', () => {
  const now = [row('chatgpt', ['Linear', 'Jira']), row('perplexity', ['Linear']), row('google_ai_overview', ['Jira', 'Linear'])]
  assert.equal(detectAeo(brand, now, [], '2026-12-16')[0].kind, 'ai_lead')
})
