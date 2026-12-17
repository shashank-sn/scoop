import { getBrandById, getWorkspace, mentionsSince, type Brand } from '../lib/db'
import { synthesize } from './synthesize'
import type { Env } from '../env'
import { perception } from './perceive'
import type { Outbox } from '../keiki/send'
import { ENGINE_LABEL } from '../scan/aeo'
import { hostOf } from '../scan/write'

// The report as a link. iMessage on the shared line has no cards or app UI, so the report is a short text
// (two lines of the headline numbers) plus a link to a one-page read with charts, served by this Worker at
// /r/<id> (src/report/page.ts). The page is a frozen snapshot, built by code from stored mentions, findings and AI
// answers, so every number is real and every claim carries its source link.

type AiRow = { engine: string; question: string; named: string; url: string | null }
type Count = { name: string; n: number }

export type ReportData = {
  v: 1
  brand: string
  url: string | null
  days: number
  /** ISO time the snapshot was taken. */
  at: string
  total: number
  sentiment: { positive: number; neutral: number; negative: number }
  /** Mentions about them per UTC day, oldest first, every day of the window. */
  daily: { day: string; positive: number; neutral: number; negative: number }[]
  /** Share of voice: them and their named rivals, most mentioned first. */
  voice: (Count & { you: boolean })[]
  themes: Count[]
  voices: Count[]
  ai: null | {
    answers: number
    named: number
    first: number
    engines: string[]
    /** How many answers named each brand, them included. */
    names: (Count & { you: boolean })[]
    rows: { engine: string; question: string; named: string[]; url: string | null }[]
  }
  findings: { what: string; why: string; todo: string; link: string | null; priority?: 'act' | 'plan' | 'watch' | null }[]
  /** Written by the write model from the ranked findings and the numbers (src/report/synthesize.ts). */
  bottomLine?: string
  play?: { do: string; why: string; link: string | null }[]
  /** Which models ranked and wrote this report, shown on the page. */
  models?: { decide: string | null; write: string | null }
  sources: { title: string; url: string; host: string; sentiment: string | null }[]
}

/** Splits a finding body ("🚨 what\nwhy: …\ndo: …\nlink") into its parts. */
function parseFinding(body: string) {
  const lines = body.split('\n').map(l => l.trim()).filter(Boolean)
  const link = lines.find(l => /^https?:\/\//.test(l)) ?? null
  const why = lines.find(l => l.startsWith('why:'))?.slice(4).trim() ?? ''
  const todo = lines.find(l => l.startsWith('do:'))?.slice(3).trim() ?? ''
  const what = lines.find(l => l !== link && !l.startsWith('why:') && !l.startsWith('do:')) ?? ''
  return { what, why, todo, link }
}

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0)
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

export type ReportInput = {
  brand: Pick<Brand, 'name' | 'url'>
  days: number
  now: Date
  mentions: { about: string; sentiment?: string | null; at: string }[]
  perception: Awaited<ReturnType<typeof perception>>
  findings: { body: string }[]
  ai: AiRow[]
}

/** Pure: stored rows in, the report snapshot out. */
export function composeReport(i: ReportInput): ReportData {
  const { brand, days, now, perception: p } = i
  const ours = i.mentions.filter(m => m.about === 'brand')
  const s = p.sentiment
  const sentiment = { positive: s.positive ?? 0, negative: s.negative ?? 0, neutral: p.mentions_about_you - (s.positive ?? 0) - (s.negative ?? 0) }

  const daily: ReportData['daily'] = []
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  for (let d = days - 1; d >= 0; d--) daily.push({ day: new Date(today - d * 86_400_000).toISOString().slice(0, 10), positive: 0, neutral: 0, negative: 0 })
  for (const m of ours) {
    const slot = daily.find(d => d.day === m.at.slice(0, 10))
    if (!slot) continue
    if (m.sentiment === 'positive') slot.positive++
    else if (m.sentiment === 'negative') slot.negative++
    else slot.neutral++
  }

  const voice = Object.entries(p.share_of_voice_mentions_vs_rivals).map(([name, n]) => ({ name, n, you: same(name, brand.name) }))
  if (!voice.some(v => v.you)) voice.push({ name: brand.name, n: 0, you: true })
  voice.sort((a, b) => b.n - a.n)

  let ai: ReportData['ai'] = null
  if (i.ai.length) {
    const rows = i.ai.map(a => ({ engine: ENGINE_LABEL[a.engine as keyof typeof ENGINE_LABEL] ?? a.engine, question: a.question, named: JSON.parse(a.named) as string[], url: a.url }))
    const counts = new Map<string, number>()
    for (const r of rows) for (const n of new Set(r.named)) counts.set(n, (counts.get(n) ?? 0) + 1)
    const names = [...counts].map(([name, n]) => ({ name, n, you: same(name, brand.name) }))
    if (!names.some(n => n.you)) names.push({ name: brand.name, n: 0, you: true })
    names.sort((a, b) => b.n - a.n)
    ai = {
      answers: rows.length,
      named: rows.filter(r => r.named.some(n => same(n, brand.name))).length,
      first: rows.filter(r => r.named[0] && same(r.named[0], brand.name)).length,
      engines: [...new Set(rows.map(r => r.engine))],
      names: names.slice(0, 6),
      rows,
    }
  }

  const findings = i.findings.slice(0, 5).map(f => parseFinding(f.body))
  const sources = [
    ...findings.filter(f => f.link).map(f => ({ title: f.what, url: f.link!, host: hostOf(f.link!), sentiment: null })),
    ...p.examples.map(e => ({ title: e.title, url: e.url, host: e.source, sentiment: e.sentiment ?? null })),
  ].filter((x, k, all) => /^https?:\/\//.test(x.url) && all.findIndex(y => y.url === x.url) === k)

  const strip = (o: Record<string, number>) => Object.entries(o).filter(([k]) => k !== 'unknown').map(([name, n]) => ({ name, n })).slice(0, 5)
  return {
    v: 1,
    brand: brand.name,
    url: brand.url,
    days,
    at: now.toISOString(),
    total: p.mentions_about_you,
    sentiment,
    daily,
    voice: voice.slice(0, 6),
    themes: strip(p.themes),
    voices: strip(p.who_is_talking),
    ai,
    findings,
    sources: sources.slice(0, 8),
  }
}

/** The two lines that go in the text with the link. Numbers only, no filler. */
export function summaryLines(d: ReportData): string[] {
  const lines = [`your ${d.days}-day read on ${d.brand} is up 📈`]
  const facts: string[] = []
  facts.push(d.total ? `${d.total} mentions about you, ${pct(d.sentiment.positive, d.total)}% positive` : 'quiet stretch, nobody talked about you yet')
  const rival = d.voice.find(v => !v.you)
  const you = d.voice.find(v => v.you)
  if (rival && you) facts.push(`you ${you.n} vs ${rival.name} ${rival.n} on share of voice`)
  if (d.ai) facts.push(`named in ${d.ai.named} of ${d.ai.answers} AI answers`)
  lines.push(`${facts.join(', ')}. charts, the play and receipts are on the page`)
  return lines
}

/** Builds the snapshot from stored rows, then lets the decision and write models rank it and write the play within budgetMs. */
export async function buildReport(env: Env, brand: Brand, days: number, budgetMs = 12_000, now = new Date()): Promise<{ data: ReportData; findingIds: number[] }> {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString()
  const [p, mentions, findings, ai] = await Promise.all([
    perception(env.DB, brand, days),
    mentionsSince(env.DB, brand.id, since).then(ms => ms.filter(m => m.tagged && m.relevant !== 0)),
    env.DB.prepare(`SELECT id, body FROM finding WHERE brand_id = ? AND created_at >= datetime('now', ?) ORDER BY delivered_at IS NOT NULL, id DESC LIMIT 5`)
      .bind(brand.id, `-${days} days`)
      .all<{ id: number; body: string }>()
      .then(r => r.results),
    env.DB.prepare(
      `SELECT engine, question, named, url FROM ai_answer WHERE brand_id = ? AND run_at >= (SELECT datetime(max(run_at), '-2 hours') FROM ai_answer WHERE brand_id = ?)`,
    )
      .bind(brand.id, brand.id)
      .all<AiRow>()
      .then(r => r.results),
  ])
  const base = composeReport({ brand, days, now, mentions, perception: p, findings, ai })
  const profile = (await getWorkspace(env.DB, brand.workspace_id).catch(() => null))?.profile ?? {}
  const data = await synthesize(env, base, profile, budgetMs, brand.id).catch(error => {
    console.warn('report_synth_failed', error instanceof Error ? error.message.slice(0, 200) : error)
    return base
  })
  return { data, findingIds: findings.map(f => f.id) }
}

/** 128 random bits, url-safe: the link is the only key to the page. */
export function reportId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export async function getReport(db: D1Database, id: string): Promise<ReportData | null> {
  if (!/^[\w-]{20,40}$/.test(id)) return null
  const row = await db.prepare('SELECT data FROM report WHERE id = ?').bind(id).first<{ data: string }>()
  return row ? (JSON.parse(row.data) as ReportData) : null
}

/**
 * Saves the snapshot and texts one bubble: the headline numbers, then the link alone on the last line so
 * iMessage shows its preview. Marks the findings on the page as delivered. Returns the link, or null.
 */
export async function sendReport(env: Env, out: Outbox, report: { data: ReportData; findingIds: number[] }, workspaceId: string, brandId: number, origin: string | undefined) {
  const base = (origin || env.SCOOP_PUBLIC_URL || '').replace(/\/$/, '')
  if (!base || out.room() <= 0) return null
  const id = reportId()
  await env.DB.prepare('INSERT INTO report (id, workspace_id, brand_id, data) VALUES (?, ?, ?, ?)').bind(id, workspaceId, brandId, JSON.stringify(report.data)).run()
  const link = `${base}/r/${id}`
  const messageId = await out.send({ text: [...summaryLines(report.data), link].join('\n') })
  for (const fid of report.findingIds) {
    await env.DB.prepare("UPDATE finding SET delivered_at = coalesce(delivered_at, datetime('now')), message_id = coalesce(message_id, ?) WHERE id = ?").bind(messageId, fid).run()
  }
  return link
}

/** Queue job after a full scan: builds the 7-day synthesis with the write models, unhurried, so it is cached. */
export async function prepReport(env: Env, brandId: number) {
  const brand = await getBrandById(env.DB, brandId)
  if (brand) await buildReport(env, brand, 7, 50_000)
}
