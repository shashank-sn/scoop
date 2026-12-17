// Unit tests for how replies land on the phone: short bubbles, one question last, links only where they back the
// text, a human pace, the plan bubble, and the one link a finding carries. Run: npm test
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BUBBLE_CHARS, gapAfter, REPLY_CHARS, shapeReply } from '../src/chat/shape.ts'
import { PLAN_MARK, planText } from '../src/chat/plan.ts'
import { pickProof } from '../src/scan/write.ts'

const urls = t => t.match(/https?:\/\/\S+/g) ?? []
const prose = t => t.replace(/https?:\/\/\S+/g, '').trim()

// The reply shashank got to "What do I do with this information?": three long blocks and a closing offer.
const essay = [
  'okay so here is the real move. the grammarly-alternative roundups are where your buyers are shopping right now, and the people writing them are actively looking for tools to add. that is a free slot for ellora if you pitch it this week. i would start with contentgrip because they already rank for the query. would you want me to draft that?',
  'second, the reddit threads. there are five people asking how to make AI drafts sound like them. answer each one with a short demo of the voice profile, no hard sell, and track signups from reddit with a utm so you know if it works. this compounds because those threads keep ranking on google for months.',
  'third, the AI answer engines. chatgpt and perplexity named nobody for your buyer questions, which means the shelf is empty. the engines build answers from roundups and reviews, so the roundup pitch doubles as your AEO play. https://www.contentgrip.com/grammarly-alternatives/ https://www.reddit.com/r/copywriting/comments/1yefhw5/x',
  'want me to draft the pitch?',
]

test('an essay becomes a short reply: few bubbles, each short, one question at the end, one link', () => {
  const out = shapeReply(essay, { room: 3, maxLinks: 1 })
  assert.ok(out.length <= 3)
  for (const b of out) assert.ok(prose(b).length <= BUBBLE_CHARS + 1, `bubble too long: ${b}`)
  assert.ok(out.reduce((n, b) => n + prose(b).length, 0) <= REPLY_CHARS)
  assert.equal(out.join('\n').match(/\?/g)?.length, 1)
  assert.ok(out.at(-1).trim().endsWith('?'))
  assert.equal(urls(out.join('\n')).length, 1)
  // The answer comes first and survives.
  assert.match(out[0], /^okay so here is the real move/)
})

test('a short reply goes out as written', () => {
  const parts = ['done. only the hottest stuff now, one a day max.', 'say more anytime.']
  assert.deepEqual(shapeReply(parts, { room: 3, maxLinks: 1 }), parts)
})

test('a link-only paragraph previews under the text it backs', () => {
  const out = shapeReply(['two people ditched paid grammarly last month, both for free tools.', 'https://a.example/1\nhttps://b.example/2'], { room: 3, maxLinks: 1 })
  assert.deepEqual(out, ['two people ditched paid grammarly last month, both for free tools.\nhttps://a.example/1'])
})

test('proof on a finding may carry two links, never a list', () => {
  const out = shapeReply(['receipts:', 'https://a.example/1\nhttps://b.example/2\nhttps://c.example/3\nhttps://d.example/4'], { room: 3, maxLinks: 2 })
  assert.equal(urls(out.join('\n')).length, 2)
  assert.equal(out.length, 1)
})

test('no room means nothing is sent, and the reply fits the room', () => {
  assert.deepEqual(shapeReply(['a', 'b'], { room: 0, maxLinks: 1 }), [])
  assert.equal(shapeReply(['one.', 'two.', 'three.', 'four?'], { room: 2, maxLinks: 1 }).length, 2)
  assert.ok(shapeReply(['one.', 'two.', 'three.', 'four?'], { room: 2, maxLinks: 1 }).at(-1).endsWith('?'))
})

test('a long single sentence is cut on a word, not mid-word', () => {
  const long = Array.from({ length: 80 }, (_, i) => `word${i}`).join(' ')
  const [b] = shapeReply([long], { room: 3, maxLinks: 1 })
  assert.ok(b.length <= BUBBLE_CHARS + 1)
  assert.match(b, /word\d+…$/)
})

test('bubbles land at a reading pace, longer after a link card', () => {
  assert.equal(gapAfter('ok'), 1_400)
  assert.ok(gapAfter('x'.repeat(200)) > gapAfter('x'.repeat(50)))
  assert.ok(gapAfter('short\nhttps://example.com/a') > gapAfter('short'))
  assert.ok(gapAfter('x'.repeat(2_000)) <= 3_200)
})

test('the plan bubble names what Scoop watches and the slot, with one question', () => {
  const t = planText({ competitors: ['Grammarly', 'Writer', 'hand-prompted style guides', 'Jasper'], buyerProblems: ['Make AI writing sound human'], schedule: { day: 1, hour: 9 } })
  assert.ok(t.startsWith(PLAN_MARK))
  assert.match(t, /Grammarly, Writer and hand-prompted style guides/)
  assert.doesNotMatch(t, /Jasper/)
  assert.match(t, /buyers looking for a fix \(make ai writing sound human\)/)
  assert.match(t, /monday 9am your time/)
  assert.equal(t.match(/\?/g).length, 1)
  assert.ok(t.length <= 280, `${t.length} chars`)
  assert.doesNotMatch(t, /["\n]/)
  assert.match(planText({ competitors: [], buyerProblems: [], schedule: { day: 5, hour: 16 } }), /your competitors and who the AI answer engines recommend\. the full read lands friday 4pm/)
})

test('a finding links the evidence the writer named, else the one that matches what it says', () => {
  const ev = [
    { url: 'https://reddit.com/r/x/grammarly-alternative', title: 'best grammarly alternative for students?' },
    { url: 'https://news.example/grammarly-ai-flags', title: 'Grammarly AI detector flags human writing as AI' },
    { url: 'https://reddit.com/r/recruiting/video', title: 'recruiting video tips' },
  ]
  const what = "grammarly's ai detector flags human essays as ai: 6 mentions"
  assert.equal(pickProof(what, ev, 1, new Set()), ev[1].url)
  // Named proof missing or out of range: the best word match, not the first item.
  assert.equal(pickProof(what, ev, undefined, new Set()), ev[1].url)
  assert.equal(pickProof(what, ev, 9, new Set()), ev[1].url)
  // Already linked by the finding above: the next best.
  assert.equal(pickProof(what, ev, 1, new Set([ev[1].url])), ev[0].url)
})

test('a rhetorical question keeps the answer that follows it', () => {
  const out = shapeReply(["so what's the move? ship the export fix this week.", 'then post in the two threads and dm the 3 users.'], { room: 3, maxLinks: 1 })
  assert.equal(out.length, 2)
  assert.match(out[1], /dm the 3 users/)
})

test('the question that asks moves to the end, and earlier asks are dropped', () => {
  const out = shapeReply(['ship the fix. sound good?', 'want the draft?', 'the thread is here https://a.example/t'], { room: 3, maxLinks: 1 })
  assert.deepEqual(out, ['ship the fix.', 'the thread is here\nhttps://a.example/t', 'want the draft?'])
})

test('markdown links become the words and a clean url', () => {
  const [b] = shapeReply(['read [this thread](https://x.example/abc), it says it all.'], { room: 3, maxLinks: 1 })
  assert.equal(b, 'read this thread, it says it all.\nhttps://x.example/abc')
})

test('the e2e looks for the same plan words the code sends', () => {
  assert.equal(PLAN_MARK, "here's what i'll keep an eye on")
})

test('two questions in one bubble become one', () => {
  assert.deepEqual(shapeReply(["hey, i'm scoop.", 'so who am i talking to? what are you building?'], { room: 3, maxLinks: 1 }), ["hey, i'm scoop.", 'what are you building?'])
})
