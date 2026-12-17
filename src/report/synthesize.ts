import type { Profile } from '../lib/db'
import type { Env } from '../env'
import { json } from '../lib/llm'
import { decideEach, decideModelId, modelIds } from '../lib/model'
import type { ReportData } from './report'

// The report's judgement layer. Code counts; models decide and write:
// 1. a decision model (SCOOP_MODEL_DECIDE, OpenCode SystemOne) scores each finding: does the team need to act on
//    it this week to win or keep buyers? The page orders findings by that score and labels them.
// 2. the write model turns the ranked findings and the real numbers into the bottom line and a three-step play,
//    each step tied to a finding so it carries that finding's source link. Nothing it says is used unless it
//    points at a finding that exists.
// Either step can fail or time out; the page then falls back to the code-built order and moves.

const ACT_NOW = 0.66
const PLAN = 0.33

export type Priority = 'act' | 'plan' | 'watch'
export const PRIORITY_LABEL: Record<Priority, string> = { act: 'Act this week', plan: 'Plan for it', watch: 'Keep an eye on it' }

export function priorityOf(p: number | null): Priority | null {
  if (p === null) return null
  return p >= ACT_NOW ? 'act' : p >= PLAN ? 'plan' : 'watch'
}

/** Pure: orders findings by the decision model's score, highest first; unscored ones keep their place after. */
export function rankFindings<T>(findings: T[], scores: (number | null)[] | null): { item: T; score: number | null }[] {
  const rows = findings.map((item, i) => ({ item, score: scores?.[i] ?? null, i }))
  return rows.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.i - b.i).map(({ item, score }) => ({ item, score }))
}

type Draft = { bottom_line?: string; play?: { i: number; do: string; why: string }[] }

/** Pure: keeps only play steps that point at a real finding, with that finding's link; trims lengths. */
export function acceptDraft(draft: Draft | null, findings: ReportData['findings']) {
  const bottomLine = typeof draft?.bottom_line === 'string' ? draft.bottom_line.trim().slice(0, 320) : ''
  const seen = new Set<number>()
  const play = (Array.isArray(draft?.play) ? draft!.play : [])
    .filter(s => Number.isInteger(s?.i) && findings[s.i] && typeof s.do === 'string' && s.do.trim() && !seen.has(s.i) && seen.add(s.i))
    .slice(0, 3)
    .map(s => ({ do: s.do.trim().slice(0, 140), why: String(s.why ?? '').trim().slice(0, 160), link: findings[s.i]!.link }))
  return { bottomLine, play }
}

type Synth = Pick<ReportData, 'findings' | 'bottomLine' | 'play' | 'models'>

/** What the synthesis depends on: the findings and the headline numbers. */
export function synthKey(data: ReportData) {
  return JSON.stringify([data.findings.map(f => f.what), data.total, data.sentiment, data.ai?.named ?? null])
}

/**
 * budgetMs is the whole wall time allowed. Inside a chat turn (small budget) it first looks for the copy a queue job
 * built after the last scan, and writes with the quick tag models if it has to write; with a big budget (the queue
 * job) it writes with the write models and caches the result.
 */
export async function synthesize(env: Env, data: ReportData, profile: Profile, budgetMs: number, brandId?: number): Promise<ReportData> {
  if (!data.findings.length || budgetMs < 3_000) return data
  const started = Date.now()
  const key = synthKey(data)
  const quick = budgetMs < 20_000
  if (brandId !== undefined && quick) {
    const hit = await env.DB.prepare('SELECT data FROM synth WHERE brand_id = ? AND key = ?').bind(brandId, key).first<{ data: string }>().catch(() => null)
    if (hit) {
      console.log('report_synth', JSON.stringify({ cached: true, ms: Date.now() - started }))
      return { ...data, ...(JSON.parse(hit.data) as Synth) }
    }
  }
  const knows = [
    `${data.brand}${data.url ? ` (${data.url})` : ''}.`,
    profile.icp && `Ideal customer: ${profile.icp}.`,
    profile.edge && `Their edge: ${profile.edge}.`,
    profile.loses_to && `They lose deals to: ${profile.loses_to}.`,
    profile.worries && `What keeps them up: ${profile.worries}.`,
  ]
    .filter(Boolean)
    .join(' ')
  const scores = await decideEach(
    env,
    `Market intelligence for ${knows}`,
    `Does the ${data.brand} team need to act on this finding within the next 7 days to win or keep buyers? Answer no for news that needs no move.`,
    data.findings.map(f => `${f.what}\nWhy: ${f.why}\nSuggested move: ${f.todo}`),
    Math.min(quick ? 5_000 : 15_000, budgetMs - 2_000),
  )
  const decideMs = Date.now() - started
  const ranked = rankFindings(data.findings, scores)
  const findings = ranked.map(r => ({ ...r.item, priority: priorityOf(r.score) }))
  const left = budgetMs - (Date.now() - started)
  let draft: Draft | null = null
  if (left >= 3_000) {
    const numbers = {
      window_days: data.days,
      mentions_about_you: data.total,
      sentiment: data.sentiment,
      share_of_voice: data.voice.map(v => `${v.name} ${v.n}`),
      ai_answers: data.ai ? { named_in: data.ai.named, of: data.ai.answers, first_in: data.ai.first } : 'not checked yet',
    }
    // json() gives each fallback model the full timeout, so split what is left between the two.
    draft = await json<Draft>(
      env,
      quick ? 'tag' : 'write',
      `You write the top of a one-page market report for the team that runs ${knows}
The findings are ranked by a decision model (priority: act = this week, plan, watch). Write:
- bottom_line: two short sentences a founder reads first. What changed in their market and the single most
  important thing to do about it. Use only the numbers and findings given; no hype, no jokes, no new facts.
- play: up to 3 steps in order of priority, each {i, do, why}: i is the index of the finding it acts on, do is one
  concrete move this week starting with a verb (under 100 characters), why is the payoff for their buyer (under 120).
Plain sentence case. Return {bottom_line, play}.`,
      JSON.stringify({ numbers, findings: findings.map((f, i) => ({ i, priority: f.priority, what: f.what, why: f.why, move: f.todo })) }),
      { timeoutMs: Math.min(quick ? 6_000 : 25_000, Math.floor((left - 1_000) / 2)) },
    )
  }
  const { bottomLine, play } = acceptDraft(draft, findings)
  if (!bottomLine) console.warn('report_synth_draft', JSON.stringify(draft)?.slice(0, 300) ?? 'null')
  console.log('report_synth', JSON.stringify({ cached: false, decided: !!scores, decideMs, wrote: !!bottomLine, steps: play.length, ms: Date.now() - started }))
  const synth: Synth = {
    findings,
    ...(bottomLine ? { bottomLine } : {}),
    ...(play.length ? { play } : {}),
    models: { decide: scores ? decideModelId(env) : null, write: bottomLine ? modelIds(env, quick ? 'tag' : 'write')[0]! : null },
  }
  if (brandId !== undefined && scores && bottomLine) {
    await env.DB.prepare(
      "INSERT INTO synth (brand_id, key, data) VALUES (?, ?, ?) ON CONFLICT(brand_id) DO UPDATE SET key = excluded.key, data = excluded.data, created_at = datetime('now')",
    )
      .bind(brandId, key, JSON.stringify(synth))
      .run()
      .catch(() => {})
  }
  return { ...data, ...synth }
}
