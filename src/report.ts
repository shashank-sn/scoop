import type { Brand, FindingRow } from './db'
import type { Env } from './env'
import type { KeikiMcp } from './mcp'
import { perception } from './perceive'
import type { Outbox } from './send'
import { ENGINE_LABEL } from './aeo'

// The card report: a swipeable stack of 4-6 cards on iMessage (Keiki's official Cards capability,
// render_cards), built by code from stored mentions, findings and AI answers, so every number is real.
// Cards are images and can't hold tappable links, so a "receipts" bubble with the sources follows them.
// Without Cards on the line (or if rendering fails) the same report goes out as three tidy bubbles.

export type Slide = { title: string; body: string; slideNumber: number; totalSlides: number }
export type Report = { slides: Slide[]; caption: string; fallback: string[]; receipts: string[]; findingIds: number[] }

type Perception = Awaited<ReturnType<typeof perception>>
type AiRow = { engine: string; question: string; named: string; url: string | null }

/** Splits a finding body ("🚨 what\nwhy: …\ndo: …\nlink") into its parts. */
export function parseFinding(body: string) {
  const lines = body.split('\n').map(l => l.trim()).filter(Boolean)
  const link = lines.find(l => /^https?:\/\//.test(l)) ?? null
  const why = lines.find(l => l.startsWith('why:'))?.slice(4).trim() ?? ''
  const todo = lines.find(l => l.startsWith('do:'))?.slice(3).trim() ?? ''
  const what = lines.find(l => l !== link && !l.startsWith('why:') && !l.startsWith('do:')) ?? ''
  return { what, why, todo, link }
}

const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : '0%')

/** Pure: turns stored numbers into slides, fallback bubbles and receipts. */
export function composeReport(brand: Brand, p: Perception, findings: Pick<FindingRow, 'id' | 'body'>[], ai: AiRow[], days: number): Report {
  const cards: { title: string; body: string }[] = []
  const total = p.mentions_about_you
  const pos = p.sentiment.positive ?? 0
  const neg = p.sentiment.negative ?? 0
  const voice = Object.entries(p.share_of_voice_mentions_vs_rivals)
  const rivals = voice.filter(([name]) => name !== brand.name).slice(0, 2)
  const sov = voice.length > 1 ? ` share of voice: you ${p.share_of_voice_mentions_vs_rivals[brand.name] ?? 0}, ${rivals.map(([n, c]) => `${n} ${c}`).join(', ')}.` : ''
  cards.push({
    title: `${brand.name}, last ${days} days`,
    body: total
      ? `${total} mentions about you. ${pct(pos, total)} positive, ${pct(neg, total)} negative.${sov}`
      : `quiet stretch: no mentions about you yet.${sov}`,
  })

  const parsed = findings.slice(0, 3).map(f => ({ id: f.id, ...parseFinding(f.body) }))
  for (const f of parsed) cards.push({ title: f.what, body: [f.why && `why it matters: ${f.why}`, f.todo && `move: ${f.todo}`].filter(Boolean).join('\n') })

  if (ai.length) {
    const named = ai.filter(a => (JSON.parse(a.named) as string[]).some(n => n.toLowerCase() === brand.name.toLowerCase()))
    const first = ai.filter(a => (JSON.parse(a.named) as string[])[0]?.toLowerCase() === brand.name.toLowerCase())
    const rivalCounts: Record<string, number> = {}
    for (const a of ai) for (const n of JSON.parse(a.named) as string[]) if (n.toLowerCase() !== brand.name.toLowerCase()) rivalCounts[n] = (rivalCounts[n] ?? 0) + 1
    const topRival = Object.entries(rivalCounts).sort((a, b) => b[1] - a[1])[0]
    const engines = [...new Set(ai.map(a => ENGINE_LABEL[a.engine as keyof typeof ENGINE_LABEL] ?? a.engine))].join(', ')
    cards.push({
      title: 'what the AI answer engines say',
      body: `named in ${named.length} of ${ai.length} answers, first in ${first.length}.${topRival ? ` most named rival: ${topRival[0]} (${topRival[1]} of ${ai.length}).` : ''} checked: ${engines}.`,
    })
  }

  const themes = Object.entries(p.themes).filter(([t]) => t !== 'unknown').slice(0, 3)
  const voices = Object.entries(p.who_is_talking).filter(([v]) => v !== 'unknown').slice(0, 2)
  if (themes.length) {
    cards.push({
      title: 'what people talk about',
      body: `${themes.map(([t, n]) => `${t} (${n})`).join(', ')}.${voices.length ? ` mostly ${voices.map(([v, n]) => `${v} (${n})`).join(', ')}.` : ''}`,
    })
  }

  const moves = parsed.map(f => f.todo).filter(Boolean).slice(0, 2)
  cards.push({
    title: 'the play this week',
    body: moves.length ? moves.map((m, i) => `${i + 1}. ${m}`).join('\n') : 'nothing needs a move. keep shipping, i keep watching.',
  })

  const slides = cards.slice(0, 6).map((c, i, all) => ({ ...c, slideNumber: i + 1, totalSlides: all.length }))
  const receipts = [...parsed.map(f => f.link), ...p.examples.map(e => e.url), ...ai.map(a => a.url)]
    .filter((u, i, all): u is string => !!u && all.indexOf(u) === i)
    .slice(0, 4)

  // Text version: three bubbles, single line breaks inside each.
  const head = `${slides[0]!.title}\n${slides[0]!.body}`
  const middle = slides
    .slice(1, -1)
    .map(s => `${s.title}\n${s.body}`)
    .join('\n')
  const fallback = [head, middle, `${slides.at(-1)!.title}\n${slides.at(-1)!.body}`].filter(Boolean)
  return { slides, caption: `${brand.name}: the read`, fallback, receipts, findingIds: parsed.map(f => f.id) }
}

export async function buildReport(env: Env, brand: Brand, days: number): Promise<Report> {
  const p = await perception(env.DB, brand, days)
  const findings = (
    await env.DB.prepare(
      `SELECT id, body FROM finding WHERE brand_id = ? AND created_at >= datetime('now', ?) ORDER BY delivered_at IS NOT NULL, id DESC LIMIT 3`,
    )
      .bind(brand.id, `-${days} days`)
      .all<{ id: number; body: string }>()
  ).results
  const ai = (
    await env.DB.prepare(
      `SELECT engine, question, named, url FROM ai_answer WHERE brand_id = ? AND run_at >= (SELECT datetime(max(run_at), '-2 hours') FROM ai_answer WHERE brand_id = ?)`,
    )
      .bind(brand.id, brand.id)
      .all<AiRow>()
  ).results
  return composeReport(brand, p, findings, ai, days)
}

/**
 * Sends the report: cards when the line has them, else bubbles; then the receipts. Marks the findings
 * it carries as delivered. Returns how it went out.
 */
export async function sendReport(env: Env, out: Outbox, mcp: KeikiMcp, report: Report): Promise<'cards' | 'text' | 'none'> {
  let how: 'cards' | 'text' | 'none' = 'none'
  let messageId: string | null = null
  if (report.slides.length >= 4 && out.room() >= 2 && (await mcp.has('render_cards'))) {
    try {
      const raw = await mcp.call('render_cards', {
        slides: report.slides,
        caption: report.caption,
        fallback_text: report.fallback.join('\n\n'),
      })
      const r = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? '{}')
      out.sentElsewhere('[cards]')
      if (r.cards_delivered_as_media) how = 'cards'
      else if (r.fell_back_to_text) how = 'text' // Keiki already sent the fallback text
      messageId = r.message_id ?? null
    } catch (error) {
      console.warn('render_cards_failed', error instanceof Error ? error.message : error)
    }
  }
  if (how === 'none') {
    const room = Math.max(0, out.room() - (report.receipts.length ? 1 : 0))
    const parts = report.fallback.length > room ? [...report.fallback.slice(0, Math.max(room - 1, 0)), report.fallback.slice(Math.max(room - 1, 0)).join('\n')] : report.fallback
    for (const part of parts.slice(0, room)) messageId = (await out.send({ text: part })) ?? messageId
    if (room) how = 'text'
  }
  if (report.receipts.length && out.room() > 0) {
    const id = await out.send({ text: `receipts 🧾\n${report.receipts.join('\n')}` })
    messageId ??= id
  }
  if (how !== 'none') {
    for (const id of report.findingIds) {
      await env.DB.prepare("UPDATE finding SET delivered_at = coalesce(delivered_at, datetime('now')), message_id = coalesce(message_id, ?) WHERE id = ?").bind(messageId, id).run()
    }
  }
  return how
}
