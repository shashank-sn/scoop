// iMessage delivery for one turn, through Keiki's turn API. Keeps the messages a turn sends to three
// bubbles (Keiki's shared-line rule allows 3 sends before the contact replies) and returns message ids,
// which the stock client drops, so tapbacks and threaded replies can be mapped back to findings.

export type Bubble = { text: string; replyTo?: string; findingId?: number }

/** Pause between bubbles in one turn, so they land as separate texts at a human pace, not a burst. */
export const BUBBLE_GAP_MS = 1_400

export class Outbox {
  bubbles: Bubble[] = []
  private lastAt = 0
  /** What Keiki said about each send, for the delivery debug log. */
  results: { held: boolean; delivered: boolean | null; id: string | null; error?: string }[] = []
  constructor(
    private turnUrl: string,
    private token: string,
    private turnId: string,
    readonly max = 3,
  ) {}

  room() {
    return this.max - this.bubbles.length
  }

  /** Sends one bubble now. Returns its Keiki message id, or null when it was not sent. */
  async send(bubble: Bubble): Promise<string | null> {
    if (!bubble.text.trim() || this.room() <= 0) return null
    const wait = this.lastAt + BUBBLE_GAP_MS - Date.now()
    if (this.lastAt && wait > 0) await new Promise(r => setTimeout(r, wait))
    const n = this.bubbles.push(bubble)
    this.lastAt = Date.now()
    const res = await fetch(`${this.turnUrl}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        text: bubble.text.trim(),
        idempotencyKey: `${this.turnId}:b${n}`,
        ...(bubble.replyTo ? { replyToMessageId: bubble.replyTo } : {}),
      }),
    })
    const body: any = await res.json().catch(() => ({}))
    if (!res.ok) {
      this.lastAt = 0
      this.results.push({ held: false, delivered: false, id: null, error: String(body?.error ?? res.status) })
      throw new Error(`message_delivery_failed:${body?.error ?? res.status}`)
    }
    const id = body?.messageId ?? body?.result?.messageId ?? null
    // Playground and other held-back turns capture messages as the turn's answer instead of sending them.
    this.results.push({ held: body?.held === true, delivered: typeof body?.delivered === 'boolean' ? body.delivered : null, id })
    return id
  }

  /** Marks a bubble sent by another path (a card stack) so the pacing and the room count include it. */
  sentElsewhere(label: string) {
    this.bubbles.push({ text: label })
    this.lastAt = Date.now()
  }

  /** A tapback on a message. Best effort: a channel without tapbacks is not an error. */
  async react(messageId: string, emoji: string) {
    await fetch(`${this.turnUrl}/actions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'react', messageId, emoji, idempotencyKey: `${this.turnId}:react:${messageId}` }),
    }).catch(() => undefined)
  }
}

/**
 * Splits a model reply into at most `max` bubbles on blank lines, the way people text. When there are
 * more parts than room, the extra parts join the last bubble on single line breaks, never blank lines.
 */
export function toBubbles(text: string, max: number): string[] {
  const parts = text.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean)
  if (max <= 0) return []
  if (parts.length <= max) return parts
  return [...parts.slice(0, max - 1), parts.slice(max - 1).join('\n')]
}
