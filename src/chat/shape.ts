// Shapes a chat reply into texts a person would send: a few short bubbles, one idea each, at most one
// question (the last thing said), and only as many links as the reply can back. Pure, no imports, unit tested.
// The model is asked for all of this; these rules hold even when it writes an essay anyway.

/** A bubble longer than this loses its trailing sentences. About five lines on a phone. */
export const BUBBLE_CHARS = 240
/** The whole reply, links not counted. Past this, middle bubbles go first. */
export const REPLY_CHARS = 520

const URL = /https?:\/\/\S+/g
const sentences = (t: string) => t.match(/[^.!?\n]+(?:[.!?]+["')\]]*|\n|$)\s*/g)?.map(x => x.trim()).filter(Boolean) ?? [t]
const prose = (t: string) => t.replace(URL, '').trim()

/**
 * Pause before the next bubble: about the time it takes to read the last one, so texts land at a human pace
 * instead of as a wall. A bubble with a link gets longer, since its preview card fills the screen.
 */
export function gapAfter(text: string) {
  const link = /https?:\/\//.test(text)
  return Math.round(Math.min(3_200, Math.max(1_400, 900 + prose(text).length * 9 + (link ? 900 : 0))))
}


/** Keeps leading sentences up to `max` characters; a single long sentence is cut on a word. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text
  let out = ''
  for (const s of sentences(text)) {
    if (out && out.length + 1 + s.length > max) break
    out = out ? `${out} ${s}` : s
  }
  if (out.length <= max) return out
  return `${out.slice(0, max).replace(/\s+\S*$/, '')}…`
}

/**
 * parts: the reply's paragraphs, in order. room: bubbles left in the turn. maxLinks: links the reply may carry.
 * Returns at most `room` bubbles.
 */
export function shapeReply(parts: string[], o: { room: number; maxLinks: number }): string[] {
  if (o.room <= 0) return []
  // Links: the first maxLinks survive, each alone on its own line at the end of its bubble.
  let links = 0
  let bubbles = parts.map(p => {
    const urls = p.match(URL) ?? []
    const keep = urls.filter(() => links++ < o.maxLinks)
    const text = prose(p).replace(/[ \t]+\n/g, '\n').replace(/\n{2,}/g, '\n').replace(/[ \t]{2,}/g, ' ').replace(/[:,\s]+$/, '').trim()
    return { text, urls: keep }
  })
  // One question, and it comes last: questions in earlier bubbles are dropped.
  const lastQ = bubbles.map(b => b.text.includes('?')).lastIndexOf(true)
  bubbles = bubbles.map((b, i) => (i < lastQ ? { ...b, text: sentences(b.text).filter(s => !s.includes('?')).join(' ') } : b))
  // Nothing after the question but its link.
  if (lastQ >= 0) {
    const tailLinks = bubbles.slice(lastQ + 1).flatMap(b => b.urls)
    bubbles = [...bubbles.slice(0, lastQ), { ...bubbles[lastQ]!, urls: [...bubbles[lastQ]!.urls, ...tailLinks] }]
  }
  bubbles = bubbles.filter(b => b.text || b.urls.length)
  // A bubble that is only links joins the one before it, so the link previews under what it backs.
  bubbles = bubbles.reduce<typeof bubbles>((acc, b) => {
    if (!b.text && acc.length) acc[acc.length - 1]!.urls.push(...b.urls)
    else acc.push(b)
    return acc
  }, [])
  bubbles = bubbles.map(b => ({ ...b, text: clip(b.text, BUBBLE_CHARS) }))
  // Too many bubbles or too long overall: drop from the middle, keeping the answer (first) and the question (last).
  const total = () => bubbles.reduce((n, b) => n + b.text.length, 0)
  while (bubbles.length > 1 && (bubbles.length > o.room || total() > REPLY_CHARS)) {
    const drop = bubbles.length > 2 ? bubbles.length - 2 : 1
    const [gone] = bubbles.splice(drop, 1)
    // A dropped bubble's link moves to the answer only if the answer has none.
    if (gone?.urls.length && !bubbles[0]!.urls.length) bubbles[0]!.urls.push(...gone.urls)
  }
  return bubbles.map(b => [b.text, ...b.urls].filter(Boolean).join('\n')).filter(Boolean)
}
