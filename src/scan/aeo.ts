import type { Brand } from '../lib/db'
import type { Cluster } from './detect'
import type { Env } from '../env'

// AEO/GEO: ask the answer engines a buyer's question and record which brands they name, in what order.
// All three are real engine output through Monid, not a model pretending to be one:
// - ChatGPT: dataforseo /ai/chatgpt-search, the public chatgpt.com answer for a signed-out user
// - Perplexity: dataforseo /ai/perplexity-response, the Sonar model with web search, through the API
// - Google AI Overview: litescrape /google/ai-overview, the overview on a google.com results page
// Listed prices on 2026-12-16: $0.004, about $0.006, $0.00015 per question.

export type Engine = 'chatgpt' | 'perplexity' | 'google_ai_overview'
export const ENGINE_LABEL: Record<Engine, string> = { chatgpt: 'ChatGPT', perplexity: 'Perplexity', google_ai_overview: 'Google AI Overview' }
/** The display name for a stored engine id, or the id itself if it is not one we know. */
export const engineLabel = (engine: string) => ENGINE_LABEL[engine as Engine] ?? engine

type Answer = { engine: Engine; question: string; text: string; url: string | null; others: string[] }

const REQUESTS: Record<Engine, (q: string) => { provider: string; endpoint: string; input: unknown }> = {
  // The ChatGPT app's own answer (logged out, web search on). Async on Monid: runs about 20 s, polled below.
  chatgpt: q => ({ provider: 'cloro', endpoint: '/chatgpt/ask', input: { body: { prompt: q, country: 'US' } } }),
  perplexity: q => ({ provider: 'dataforseo', endpoint: '/ai/perplexity-response', input: { body: { user_prompt: q, model_name: 'sonar', max_output_tokens: 600 } } }),
  google_ai_overview: q => ({ provider: 'litescrape', endpoint: '/google/ai-overview', input: { queryParams: { q, gl: 'us', hl: 'en' } } }),
}

async function ask(env: Env, engine: Engine, question: string, timeoutMs = 80_000): Promise<{ answer: Answer | null; costUsd: number }> {
  const res = await fetch('https://api.monid.ai/v1/run', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.MONID_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify(REQUESTS[engine](question)),
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) return { answer: null, costUsd: 0 }
  let body: any = await res.json()
  // Some providers answer RUNNING with a run id: poll it until it finishes or time runs out.
  const until = Date.now() + timeoutMs
  while ((body.status === 'RUNNING' || body.status === 'PENDING') && body.runId && Date.now() < until - 4_000) {
    await new Promise(r => setTimeout(r, 4_000))
    const poll = await fetch(`https://api.monid.ai/v1/runs/${encodeURIComponent(body.runId)}`, {
      headers: { authorization: `Bearer ${env.MONID_API_KEY}` },
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null)
    if (poll?.ok) body = await poll.json()
  }
  const costUsd = body.billing?.reportedCost?.value != null ? body.billing.reportedCost.value / 1_000_000 : (body.cost?.value ?? 0)
  if (body.status !== 'COMPLETED' || (body.providerResponse?.httpStatus ?? 200) >= 400) return { answer: null, costUsd }
  const out = body.output
  if (engine === 'chatgpt') {
    const r = out?.result ?? out
    const text = r?.text ?? r?.markdown
    if (!text) return { answer: null, costUsd }
    const others = (r.entities ?? []).map((b: any) => b?.name ?? b).filter((s: unknown) => typeof s === 'string')
    const url = r.citationPills?.[0]?.url ?? r.sources?.[0]?.url ?? null
    return { answer: { engine, question, text, url, others }, costUsd }
  }
  if (engine === 'perplexity') {
    const r = Array.isArray(out) ? out[0] : out
    const text = (r?.items ?? []).flatMap((i: any) => (i.sections ?? []).map((s: any) => s.text ?? '')).join('\n')
    const cited = (r?.items ?? []).flatMap((i: any) => (i.sections ?? []).flatMap((s: any) => (s.annotations ?? []).map((a: any) => a.url)))
    return text ? { answer: { engine, question, text, url: cited.find(Boolean) ?? null, others: [] }, costUsd } : { answer: null, costUsd }
  }
  const blocks = out?.ai_overview?.text_blocks ?? []
  const text = blocks
    .flatMap((b: any) => [b.snippet ?? '', ...(b.list ?? []).map((l: any) => `${l.title ?? ''} ${l.snippet ?? ''}`)])
    .join('\n')
  const url = out?.search_metadata?.google_url ?? null
  return text ? { answer: { engine, question, text, url, others: [] }, costUsd } : { answer: null, costUsd }
}

/** Tracked names in the order an answer first mentions them. */
export function namedInOrder(text: string, names: string[]): string[] {
  const lower = text.toLowerCase()
  return names
    .map(n => {
      const re = new RegExp(`(^|[^a-z0-9])${n.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`)
      const m = re.exec(lower)
      return { n, at: m ? m.index : -1 }
    })
    .filter(x => x.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map(x => x.n)
}

export async function runAeo(env: Env, brand: Brand, questions: string[], timeoutMs = 80_000): Promise<{ answers: number; costUsd: number; calls: number }> {
  const names = [brand.name, ...brand.competitors]
  const engines = Object.keys(REQUESTS) as Engine[]
  const jobs = questions.slice(0, 2).flatMap(q => engines.map(e => [e, q] as const))
  let costUsd = 0
  const results = await Promise.all(
    jobs.map(([e, q]) =>
      ask(env, e, q, timeoutMs)
        .then(r => ((costUsd += r.costUsd), r.answer))
        .catch(() => null),
    ),
  )
  const answers = results.filter((a): a is Answer => !!a)
  if (answers.length) {
    await env.DB.batch(
      answers.map(a =>
        env.DB.prepare('INSERT INTO ai_answer (brand_id, engine, question, named, others, url, excerpt) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(
          brand.id,
          a.engine,
          a.question,
          JSON.stringify(namedInOrder(a.text, names)),
          JSON.stringify(a.others.slice(0, 12)),
          a.url,
          a.text.slice(0, 600),
        ),
      ),
    )
  }
  await env.DB.prepare("UPDATE brand SET last_ai_at = datetime('now') WHERE id = ?").bind(brand.id).run()
  return { answers: answers.length, costUsd, calls: jobs.length }
}

type Row = { engine: string; question: string; named: string; url: string | null; run_at: string }

/**
 * Compares the latest run with the one before. A rival that newly shows up (or takes first place) in
 * more answers is "ai_rival_rise"; the brand missing where rivals are named is "ai_gap"; the brand
 * named first in most answers is "ai_lead".
 */
export function detectAeo(brand: Brand, latest: Row[], previous: Row[], day: string): Cluster[] {
  if (!latest.length) return []
  const share = (rows: Row[], name: string) => rows.filter(r => (JSON.parse(r.named) as string[]).includes(name)).length / Math.max(1, rows.length)
  const firsts = (rows: Row[], name: string) => rows.filter(r => (JSON.parse(r.named) as string[])[0] === name).length
  const evidence = (rows: Row[], name: string) =>
    rows
      .filter(r => (JSON.parse(r.named) as string[]).includes(name) || name === brand.name)
      .slice(0, 5)
      .map((r, i) => ({ id: -(i + 1), about: 'ai', url: r.url ?? '', title: `${engineLabel(r.engine)}: "${r.question}" names ${(JSON.parse(r.named) as string[]).join(', ') || 'none of you'}`, at: r.run_at }))
  const base = (kind: Cluster['kind'], about: string, theme: string, score: number, ev: Cluster['evidence']): Cluster => ({
    key: `${kind}:${about}:${theme}:${day}`, kind, about, theme, score, recent: latest.length, baseline: previous.length, negative: 0, voices: {}, seeding: [], evidence: ev,
  })
  const out: Cluster[] = []
  const ours = share(latest, brand.name)
  for (const rival of brand.competitors) {
    const now = share(latest, rival)
    const before = previous.length ? share(previous, rival) : now
    const gainedFirst = firsts(latest, rival) > (previous.length ? firsts(previous, rival) : firsts(latest, rival))
    if (previous.length && (now - before >= 0.3 || gainedFirst)) out.push(base('ai_rival_rise', `competitor:${rival}`, 'ai answers', 6, evidence(latest, rival)))
    if (now >= 0.5 && ours < now - 0.3) out.push(base('ai_gap', `competitor:${rival}`, 'ai answers', 5 + now, evidence(latest, rival)))
  }
  if (!previous.length && firsts(latest, brand.name) >= Math.ceil(latest.length / 2)) out.push(base('ai_lead', 'brand', 'ai answers', 2, evidence(latest, brand.name)))
  return out.sort((a, b) => b.score - a.score).slice(0, 1)
}

export async function aeoClusters(db: D1Database, brand: Brand): Promise<Cluster[]> {
  const runs = await db.prepare('SELECT DISTINCT substr(run_at, 1, 13) AS hour FROM ai_answer WHERE brand_id = ? ORDER BY hour DESC LIMIT 2').bind(brand.id).all<{ hour: string }>()
  const [latestHour, prevHour] = runs.results.map(r => r.hour)
  if (!latestHour) return []
  const rows = async (hour?: string) =>
    hour ? (await db.prepare('SELECT engine, question, named, url, run_at FROM ai_answer WHERE brand_id = ? AND substr(run_at, 1, 13) = ?').bind(brand.id, hour).all<Row>()).results : []
  return detectAeo(brand, await rows(latestHour), await rows(prevHour), new Date().toISOString().slice(0, 10))
}
