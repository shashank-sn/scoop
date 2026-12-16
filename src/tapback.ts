// Tapbacks, the way a person uses them. 👀 lands on their message the moment Scoop starts thinking; when the
// reply is out it becomes 👍, or a mood reaction when their message calls for one: haha for a joke, 🔥 for a
// compliment, ❤️ for something sweet. One reaction per message at a time: on iMessage a new tapback from the
// same sender replaces the old one, and Keiki takes an emoji or a tapback name (onkeiki.com/docs/external-harness.md).

export type Mood = 'laugh' | 'fire' | 'love'

export const THINKING = '👀'
export const DONE = 'like'
/** What each mood sends to Keiki: tapback names where iMessage has one, the emoji where it doesn't. */
const MOOD_EMOJI: Record<Mood, string> = { laugh: 'laugh', fire: '🔥', love: 'love' }

const LAUGH = /(\b(a?ha(ha)+h?|hehe+|lol+|lmao+|lmfao|rofl|i'?m dead|dying)\b|💀|😂|🤣|😹)/i
const SWEET = /(\b(aw+|cute|sweet(heart)?|adorable|wholesome|love (you|u|ya)|miss(ed)? (you|u)|thank(s| you)( so much)?|thx|ty|you'?re the best|ur the best|appreciate (it|you|u))\b|❤️|♥️|🥹|🥰|😍|💜|🫶|🤗)/i
const PRAISE =
  /(\b(you('?re| are)|ur|u r|this('?s| is)|that('?s| is| was)|scoop('?s| is)?)\s+(so |really |actually |honestly |kinda |lowkey )?(amazing|awesome|great|incredible|insane|sick|fire|goated|brilliant|genius|smart|sharp|good|so good|clutch|legit|elite|cracked|impressive|the goat)\b|\b(love (this|it|that)|nailed it|killing it|crushing it|chef'?s kiss|10\/10|banger|so useful|super useful|great job|good job|well done|nice work|great work)\b|🔥|🙌|💯|👏)/i

/** The mood in their words, or null for plain chat. A joke beats a compliment, a compliment beats a thank-you. */
export function moodOf(text: string): Mood | null {
  const t = text.trim()
  if (!t) return null
  if (LAUGH.test(t)) return 'laugh'
  if (PRAISE.test(t)) return 'fire'
  if (SWEET.test(t)) return 'love'
  return null
}

/** The tapback that replaces 👀 once the reply is out: the model's read of the mood, else the words', else 👍. */
export function finalTapback(modelMood: Mood | null | undefined, text: string): string {
  const mood = modelMood ?? moodOf(text)
  return mood ? MOOD_EMOJI[mood] : DONE
}
