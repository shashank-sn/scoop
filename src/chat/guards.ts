// Pure reply guards with no imports, so unit tests load them directly.

// Words Scoop tells them to text ("say \"less\" anytime") are fine in quotes.
const COMMANDS = new Set(['less', 'more', 'report', 'recap', 'weekly', 'daily', 'urgent', 'only urgent stuff', 'start over', 'new', 'reset', 'proof', 'why', '1', 'go', 'just start', 'stop', 'pause', 'resume', 'what s new', "what's new", 'vibe check'])
const QUOTED = /["\u201c]([^"\u201c\u201d\n]{1,80})["\u201d]/g
const norm = (t: string) => t.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim()

/**
 * Drops quotation marks around words the user never wrote. Quotes are only for their verbatim words; a
 * paraphrase in quotes reads as putting words in their mouth. Paragraphs with a link (a quoted source) are kept.
 */
export function unquoteInvented(parts: string[], userSaid: string): string[] {
  const said = ` ${norm(userSaid)} `
  return parts.map(p => {
    if (/https?:\/\//.test(p)) return p
    return p.replace(QUOTED, (whole, inner: string) => {
      const n = norm(inner)
      return n && (said.includes(` ${n} `) || COMMANDS.has(n)) ? whole : inner
    })
  })
}

/** What tone word the data supports. "mixed" only when there is at least one positive and one negative mention. */
export function toneNote(ours: { sentiment?: string | null }[]): string {
  const pos = ours.filter(m => m.sentiment === 'positive').length
  const neg = ours.filter(m => m.sentiment === 'negative').length
  if (!ours.length) return 'No mentions in this window: say it is quiet.'
  if (pos && neg) return 'Both sides exist: you may call the tone mixed, and show one positive and one negative example.'
  if (pos) return 'Only positive or neutral mentions: do not call it mixed. Say mostly positive (or quiet) and show a positive example.'
  if (neg) return 'Only negative or neutral mentions: do not call it mixed. Say it leans negative and show a negative example.'
  return 'All neutral: do not call it mixed or positive. Say people mention you without much feeling either way.'
}
