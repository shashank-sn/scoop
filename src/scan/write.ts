import { getWorkspace, type Brand } from '../lib/db'
import type { Cluster, Kind } from './detect'
import type { Env } from '../env'
import { json } from '../lib/llm'

// Turns detected clusters into findings: what happened, why it matters to the buyer, what to do.
// The model writes the three lines from the evidence only; the code adds the counts and the link,
// so every finding carries its source.

const EMOJI: Record<Kind, string> = {
  leak: '🚨',
  opening: '🎯',
  rival_heat: '🔥',
  demand: '🙋',
  sentiment_drop: '📉',
  praise: '💚',
  ai_gap: '🤖',
  ai_rival_rise: '🤖',
  ai_lead: '🤖',
}

const MEANING: Record<Kind, string> = {
  leak: "the user's own customers complaining or leaving",
  opening: "a competitor's customers complaining or leaving, a chance to win them",
  rival_heat: 'a competitor suddenly getting a lot more attention than usual',
  demand: 'buyers asking for a recommendation in the category, a chance to show up',
  sentiment_drop: "sentiment about the user's brand getting worse",
  praise: 'people recommending the brand, worth amplifying',
  ai_gap: 'AI answer engines (ChatGPT, Perplexity, Google AI Overview) name a competitor for a buyer question and leave the brand out',
  ai_rival_rise: 'a competitor now shows up in more AI answer engine answers, or first, than last time',
  ai_lead: 'AI answer engines name the brand first for a buyer question',
}

export type Written = { cluster: Cluster; body: string }

/** fast: write on the quick tag model first (for the first finding of a scan), then the write models. */
export async function writeFindings(env: Env, brand: Brand, clusters: Cluster[], opts: { fast?: boolean } = {}): Promise<Written[]> {
  if (!clusters.length) return []
  const input = clusters.map((c, i) => ({
    i,
    kind: c.kind,
    meaning: MEANING[c.kind],
    about: c.about === 'brand' ? brand.name : c.about.replace('competitor:', ''),
    theme: c.theme,
    mentions: c.recent,
    negative: c.negative,
    who: c.voices,
    repeated_authors: c.seeding,
    evidence: c.evidence.map((m, n) => ({ n, title: m.title, source: hostOf(m.url), sentiment: m.sentiment, intent: m.intent })),
    ...(c.kind.startsWith('ai_') ? { note: 'mentions = number of AI answers checked; say how many of them name whom, e.g. "named in 4 of 6 answers"' } : {}),
  }))
  const profile = (await getWorkspace(env.DB, brand.workspace_id).catch(() => null))?.profile ?? {}
  const knows = [
    profile.edge && `Their edge, in their words: ${profile.edge}.`,
    profile.loses_to && `They lose deals to: ${profile.loses_to}.`,
    profile.worries && `What keeps them up at night: ${profile.worries}.`,
  ]
    .filter(Boolean)
    .join(' ')
  const ask = (role: 'tag' | 'write', timeoutMs?: number) => json<{ i: number; what: string; why: string; do: string; proof?: number }[]>(
    env,
    role,
    `You write findings for the team that runs ${brand.name}, which sells ${brand.sells ?? 'unknown'} to ${brand.buyer ?? 'unknown'}.
The reader works at ${brand.name}. Actions are for them: marketing, product, support or sales moves by ${brand.name},
never advice to a customer. A competitor's customers leaving is a chance for ${brand.name} to win them.
${knows}
Think like a patient long-term investor looking at a business: does this widen or dent their moat (their edge),
cost them deals to the rival they lose to, or touch what they worry about? Say that in "why", with the number.
Calm and exact; no jokes in findings.
For each item write three short lines a founder reads on a phone:
- what: what happened, in plain words, with the number of mentions. Under 90 characters.
- why: why it matters to their buyer specifically. Under 90 characters.
- do: one concrete action this week, starting with a verb. Under 90 characters.
- proof: the n of the one evidence item that best shows what "what" says. The founder sees only that link, so
  "what" must describe something that item shows; a post about a different product or topic is not proof.
Use only the evidence given. If repeated_authors is not empty, say in "what" that it may be seeded, as an inference.
Write in lowercase, plain and direct, no hype, no hashtags. Return [{i, what, why, do, proof}].`,
    JSON.stringify(input),
    { timeoutMs },
  ).catch(() => null)
  let out = opts.fast ? await ask('tag', 12_000) : null
  if (!Array.isArray(out) || !out.length) out = await ask('write', 30_000)
  // Both write models can stall at once (seen 2026-12-16); the quick tag model still writes usable findings.
  if (!opts.fast && (!Array.isArray(out) || !out.length)) out = await ask('tag', 15_000)
  if (!Array.isArray(out)) return []
  const used = new Set<string>()
  return out
    .filter(o => clusters[o.i] && o.what && o.why && o.do)
    .map(o => {
      const c = clusters[o.i]!
      const link = pickProof(o.what, c.evidence, o.proof, used)
      used.add(link)
      return { cluster: c, body: `${EMOJI[c.kind]} ${o.what}\nwhy: ${o.why}\ndo: ${o.do}\n${link}`.trim() }
    })
}

const words = (t: string) => new Set((t.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter(w => !STOP.has(w)))
const STOP = new Set(['the', 'and', 'for', 'with', 'about', 'from', 'this', 'that', 'are', 'how', 'what', 'your', 'you', 'mentions', 'reddit'])

/**
 * The one link a finding carries: the evidence the writer named as proof, if it exists and isn't already linked
 * above; otherwise the unused item whose title shares the most words with "what". Pure, so it is unit tested.
 */
export function pickProof(what: string, evidence: { url: string; title: string }[], proof: number | undefined, used: Set<string>): string {
  const named = Number.isInteger(proof) ? evidence[proof!] : undefined
  if (named && !used.has(named.url)) return named.url
  const w = words(what)
  const overlap = (title: string) => [...words(title)].filter(x => w.has(x)).length
  const fresh = evidence.filter(e => !used.has(e.url))
  const best = [...fresh].sort((a, b) => overlap(b.title) - overlap(a.title))[0]
  return best?.url ?? named?.url ?? evidence[0]?.url ?? ''
}

export function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}
