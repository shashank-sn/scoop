// Unit tests for the reply guards: no made-up quotes, "mixed" only with both sides. Run: npm test
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { unquoteInvented } from '../src/guards.ts'
import { toneNote } from '../src/guards.ts'

const said = 'pretty much, edge is a tiny script and no cookie banner needed, EU-hosted too'

test('quotes around words the user never wrote are dropped', () => {
  const [out] = unquoteInvented(['so your buyer wants "small, quiet, european". sound right?'], said)
  assert.equal(out, 'so your buyer wants small, quiet, european. sound right?')
})

test("the user's verbatim words keep their quotes, curly or straight", () => {
  const parts = ['love "no cookie banner needed" as a pitch', 'and “tiny script” is the hook']
  assert.deepEqual(unquoteInvented(parts, said), parts)
})

test('commands and linked sources keep their quotes', () => {
  const parts = ['text "less" anytime', 'one post calls it "the quiet one" https://reddit.com/r/x/1']
  assert.deepEqual(unquoteInvented(parts, said), parts)
})

test('mixed only when both sides exist', () => {
  assert.match(toneNote([{ sentiment: 'positive' }, { sentiment: 'negative' }]), /may call the tone mixed/)
  assert.match(toneNote([{ sentiment: 'positive' }, { sentiment: 'neutral' }]), /do not call it mixed/)
  assert.match(toneNote([{ sentiment: 'neutral' }]), /do not call it mixed/)
})
