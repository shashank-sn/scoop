// Unit tests for tapbacks: which mood a message has, and what replaces 👀 once the reply is out. Run: npm test
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DONE, finalTapback, moodOf, THINKING } from '../src/chat/tapback.ts'

test('jokes get haha', () => {
  for (const t of ['hahaha', 'lmao fair', 'lol ok', "i'm dead 💀", 'ahahah that is rude', '😂😂']) assert.equal(moodOf(t), 'laugh', t)
})

test('compliments get fire', () => {
  for (const t of ["you're amazing", 'this is fire', 'scoop is goated', 'nailed it', 'love this', 'ok that was sharp', '🔥🔥', 'great job']) assert.equal(moodOf(t), 'fire', t)
})

test('sweet things and thanks get a heart', () => {
  for (const t of ['thanks!', 'thank you so much', 'aww', 'ty', 'love you scoop', '🥹', 'appreciate it']) assert.equal(moodOf(t), 'love', t)
})

test('plain chat has no mood', () => {
  for (const t of ["i'm sam, i run an email api", 'resend.com', 'we lose to postmark on deliverability', 'send me the weekly report', 'they are thanksgiving shoppers mostly', 'tylenol brand', '']) assert.equal(moodOf(t), null, t)
})

test('a joke beats a compliment', () => {
  assert.equal(moodOf("haha you're amazing"), 'laugh')
})

test('👀 first, then 👍, unless the model or the words say otherwise', () => {
  assert.equal(THINKING, '👀')
  assert.equal(finalTapback(undefined, 'resend.com'), DONE)
  assert.equal(DONE, 'like')
  assert.equal(finalTapback(undefined, 'lol'), 'laugh')
  assert.equal(finalTapback('fire', 'resend.com'), '🔥')
  assert.equal(finalTapback(undefined, 'thank you'), 'love')
})
