import { tool } from 'ai'
import { z } from 'zod'
import { getBrand, getWorkspace, remember, resetWorkspace, saveBrand, saveProfile, setAlerts, setPause, setSchedule, setTz, type Brand } from '../lib/db'
import type { Env } from '../env'
import { ENGINE_LABEL, engineLabel } from '../scan/aeo'
import { onboardingTools } from './onboard'
import { perception, searchMentions } from '../report/perceive'
import { startScan, warmScan } from '../schedule/jobs'
import type { Mood } from './tapback'
import { ALERT_MODES, DAILY_CAP, DAY_NAMES, QUIET_FROM, QUIET_TO, reportHour, scheduleLabel, validTz } from '../schedule/volume'

// The tools Scoop's chat model can call. Findings a scan produces are not written by the chat model:
// they are queued on `brief` and sent as their own bubbles after the reply, with their links.

export type TurnState = {
  /** Findings sent during this turn, as they were ready. */
  sent: number
  /** Sends a bubble now. Returns false when the turn has no room left (Keiki allows 3 per turn). */
  say: (text: string, findingId?: number) => Promise<boolean>
  onScanStart?: () => Promise<void>
  /** Builds the report page from stored numbers and texts its link with the headline numbers. */
  report?: (days: number) => Promise<string>
  /** Set when this turn started a scan: the turn waits briefly for its first finding. */
  scan?: { brandId: number; since: string }
  /** True once a report went out in this turn: it speaks for itself, so the model's text is dropped. */
  reported?: boolean
  /** The model's read of their message's mood, for the tapback (src/chat/tapback.ts). */
  mood?: Mood | null
}

/** What Scoop still doesn't know about them, in the order a person would ask. */
export function onboardingGaps(o: { brand: Brand | null; profile: Record<string, string | undefined> }) {
  const gaps: string[] = []
  if (!o.profile.name) gaps.push('their name')
  if (!o.brand) gaps.push('what the company does and its website')
  if (!o.profile.edge) gaps.push('how they are better than their competitors (their edge)')
  if (!o.profile.loses_to) gaps.push('who they lose deals to, and why')
  if (!o.profile.worries) gaps.push('what keeps them up at night about the market')
  return gaps
}

const ON_IT = [
  "ok i'm in. reading a month of reddit, news, X and what the AI answer engines say about you. first find in a few seconds, the rest as they land",
  'say less. scanning now, findings come in one at a time',
]

export function scoopTools(env: Env, workspaceId: string, state: TurnState) {
  const brand = () => getBrand(env.DB, workspaceId)
  const needBrand = 'No brand set up yet. Ask what they are building, or for their site.'

  // The scan never runs inside the turn: it goes on the queue and its findings arrive as their own texts.
  const scan = async (b: Brand) => {
    await state.onScanStart?.()
    await state.say(ON_IT[b.last_scan_at ? 1 : 0]!)
    const since = new Date().toISOString().replace('T', ' ').slice(0, 19)
    await startScan(env, b.id, !b.last_scan_at)
    state.sent++
    state.scan = { brandId: b.id, since }
    return {
      scan_started: true,
      note: 'Your "on it" text is already on their phone, and each finding arrives as its own text within a minute. Write nothing more: no count, no summary, no promise.',
    }
  }

  return {
    ...onboardingTools(env),
    save_brand: tool({
      description:
        'Save or update what you know about their business. Call it with your best guess as soon as you have one (confirmed=false), and again with confirmed=true once they agree or correct it. On the first confirmation it runs the first scan.',
      inputSchema: z.object({
        name: z.string().describe('Brand or company name'),
        url: z.string().optional(),
        sells: z.string().describe('What they sell, one line'),
        buyer: z.string().describe('Who buys it most, one line'),
        competitors: z.array(z.string()).describe('Competitor names, including homemade workarounds if that is the real rival. Up to 6.'),
        brand_terms: z.array(z.string()).describe('1-2 extra search phrases that find talk about this brand and not other meanings of the word, like "Linear app" for Linear'),
        buyer_problems: z.array(z.string()).describe('2-3 short phrases their buyers type when looking for a fix, like "best invoicing app for freelancers"'),
        confirmed: z.boolean(),
        start_now: z.boolean().optional().describe('true only if they asked to skip the questions and start watching now'),
      }),
      execute: async input => {
        const before = await brand()
        if (input.confirmed && !input.start_now) {
          const ws = await getWorkspace(env.DB, workspaceId)
          const gaps = onboardingGaps({ brand: before ?? ({} as Brand), profile: ws?.profile ?? {} }).filter(g => !g.startsWith('their name'))
          if (gaps.length >= 2) {
            input.confirmed = false
            const saved = await saveBrand(env.DB, workspaceId, { ...input, brandTerms: input.brand_terms, buyerProblems: input.buyer_problems })
            if (!before || before.name !== saved.name) await warmScan(env, saved.id)
            return {
              saved: true,
              scanned: false,
              note: `Saved as a draft. You don't know them well enough to start watching yet. Still missing: ${gaps.join('; ')}. Ask about the first one, one casual question. If they want to skip, call again with start_now=true.`,
            }
          }
        }
        const saved = await saveBrand(env.DB, workspaceId, {
          name: input.name,
          url: input.url,
          sells: input.sells,
          buyer: input.buyer,
          competitors: input.competitors,
          confirmed: input.confirmed,
          brandTerms: input.brand_terms,
          buyerProblems: input.buyer_problems,
        })
        // While they answer the get-to-know-you questions, search ahead so the first finding is instant.
        if (!input.confirmed && (!before || before.name !== saved.name)) await warmScan(env, saved.id)
        const firstConfirm = input.confirmed && !(before?.confirmed && before.name === saved.name && before.last_scan_at)
        if (!firstConfirm) return { saved: true, scanned: false }
        return { saved: true, scanned: true, ...(await scan({ ...saved, confirmed: 1 })) }
      },
    }),
    scan_now: tool({
      description: 'Check everything right now for new mentions and changes. Use when they ask what is new, to check, or for a report.',
      inputSchema: z.object({}),
      execute: async () => {
        const b = await brand()
        return b ? scan(b) : needBrand
      },
    }),
    how_are_we_seen: tool({
      description: 'Perception summary from stored mentions: sentiment, themes, who is talking, share of voice vs competitors. Use the default 7 days (the same window as the report) unless they ask for another, and name the window in your answer.',
      inputSchema: z.object({ days: z.number().int().min(1).max(60).default(7) }),
      execute: async ({ days }) => {
        const b = await brand()
        return b ? perception(env.DB, b, days) : needBrand
      },
    }),
    ai_visibility: tool({
      description:
        'What AI answer engines (ChatGPT, Perplexity, Google AI Overview) said for their buyer questions on the latest check: who they named, in what order, with links. Real engine answers, not a simulation.',
      inputSchema: z.object({}),
      execute: async () => {
        const b = await brand()
        if (!b) return needBrand
        const rows = await env.DB.prepare(
          'SELECT engine, question, named, others, url, run_at FROM ai_answer WHERE brand_id = ? ORDER BY id DESC LIMIT 12',
        )
          .bind(b.id)
          .all<{ engine: string; question: string; named: string; others: string; url: string | null; run_at: string }>()
        if (!rows.results.length) return 'No AI answer check yet. scan_now runs one.'
        const latest = rows.results[0]!.run_at.slice(0, 13)
        const run = rows.results.filter(r => r.run_at.slice(0, 13) === latest)
        const checked = [...new Set(run.map(r => engineLabel(r.engine)))]
        const missing = Object.values(ENGINE_LABEL).filter(e => !checked.includes(e))
        return {
          engines_answered_in_latest_check: checked,
          engines_with_no_answer_this_time: missing,
          note: missing.length
            ? `Say plainly that ${missing.join(' and ')} did not answer in this check, and only report what the engines above said.`
            : 'All three engines answered.',
          checked_at_utc: run[0]!.run_at,
          answers: run.map(r => ({
            engine: engineLabel(r.engine),
            question: r.question,
            named_in_order: JSON.parse(r.named),
            other_brands_named: JSON.parse(r.others),
            link: r.url,
          })),
        }
      },
    }),
    search_mentions: tool({
      description:
        'Search stored mentions. Turn their question into filters: "people leaving paddle" = about paddle, intent switching. Answer with the links.',
      inputSchema: z.object({
        text: z.string().optional().describe('words to match'),
        about: z.string().optional().describe('brand or competitor name'),
        sentiment: z.enum(['positive', 'negative', 'neutral', 'mixed']).optional(),
        intent: z.enum(['asking', 'complaining', 'switching', 'recommending', 'comparing', 'announcing', 'other']).optional(),
        theme: z.string().optional(),
        days: z.number().int().min(1).max(60).optional(),
      }),
      execute: async filters => {
        const b = await brand()
        return b ? searchMentions(env.DB, b, filters) : needBrand
      },
    }),
    correct_mention: tool({
      description: 'Fix a label Scoop got wrong when they say so, like "that one is not about us" or "that was positive".',
      inputSchema: z.object({
        id: z.number().int(),
        relevant: z.boolean().optional(),
        sentiment: z.enum(['positive', 'negative', 'neutral', 'mixed']).optional(),
      }),
      execute: async ({ id, relevant, sentiment }) => {
        await env.DB.prepare(
          'UPDATE mention SET corrected = 1, relevant = coalesce(?, relevant), sentiment = coalesce(?, sentiment) WHERE id = ? AND workspace_id = ?',
        )
          .bind(relevant === undefined ? null : relevant ? 1 : 0, sentiment ?? null, id, workspaceId)
          .run()
        return 'fixed'
      },
    }),
    save_profile: tool({
      description:
        'Save what you learn about them while getting to know them: their name, role, their edge over competitors, who they lose deals to, what keeps them up at night, and your one-line read of their ideal customer (icp). Call it every time they tell you one of these.',
      inputSchema: z.object({
        name: z.string().optional(),
        role: z.string().optional(),
        edge: z.string().optional().describe('how they say they are better than competitors, in their words'),
        loses_to: z.string().optional().describe('who they lose deals to and why'),
        worries: z.string().optional().describe('what keeps them up at night'),
        icp: z.string().optional().describe('your read of their ideal customer, one line'),
      }),
      execute: async patch => {
        const profile = await saveProfile(env.DB, workspaceId, patch)
        const gaps = onboardingGaps({ brand: await brand(), profile })
        return { saved: true, still_unknown: gaps, note: 'If you already wrote your reply, stop. Otherwise one short reaction and at most one question.' }
      },
    }),
    send_report: tool({
      description:
        'Send the report: one text with the headline numbers and a link to a one-page read with charts (sentiment by day, share of mentions vs competitors, AI answer visibility), the findings (what happened, why it matters, what to do), the play for the week and the source links. Use when they ask for a report, recap, summary or "the numbers".',
      inputSchema: z.object({ days: z.number().int().min(1).max(30).default(7) }),
      execute: async ({ days }) => {
        if (!(await brand())) return needBrand
        if (!state.report) return 'Reports are not available in this turn.'
        return state.report(days)
      },
    }),
    tapback: tool({
      description:
        'Set the tapback Scoop leaves on their message once your reply is out. laugh when they joked or were funny, fire when they complimented you or your work, love when they said something sweet or thanked you. Leave it out for plain chat: they get a thumbs up.',
      inputSchema: z.object({ mood: z.enum(['laugh', 'fire', 'love']) }),
      execute: async ({ mood }) => {
        state.mood = mood
        return 'set'
      },
    }),
    start_over: tool({
      description: 'Forget their business and everything learned about it, to start fresh. Only when they say "start over", "/new" or "reset".',
      inputSchema: z.object({}),
      execute: async () => {
        await resetWorkspace(env.DB, workspaceId)
        return 'Wiped. Greet them like it is the first time and ask who they are and what they are building.'
      },
    }),
    remember: tool({
      description: 'Keep something they told you for later: their name, role, goals, how they like updates, a rival to ignore.',
      inputSchema: z.object({ note: z.string().max(200) }),
      execute: async ({ note }) => {
        await remember(env.DB, workspaceId, note)
        return 'noted'
      },
    }),
    set_alerts: tool({
      description: `How often Scoop texts first about findings. less: only the hottest stuff, at most ${DAILY_CAP.less} a day. urgent (default): when something needs a decision this week, at most ${DAILY_CAP.urgent} a day. more: also things worth planning for, at most ${DAILY_CAP.more} a day. daily: no interruptions, a report link every morning. weekly: the weekly report only. off: never text first. Map "text me less" to less, "more" to more. pause_days: "pause", "quiet for a bit", "stop for a week" (default 7; nothing goes out first, report included). resume: "unpause", "back on". Pass tz (IANA, like America/New_York) when they say where they are. Never texts first between ${QUIET_FROM}:00 and ${QUIET_TO}:00 their time.`,
      inputSchema: z.object({
        mode: z.enum(ALERT_MODES as [string, ...string[]]).optional(),
        pause_days: z.number().int().min(1).max(60).optional(),
        resume: z.boolean().optional(),
        tz: z.string().optional(),
      }),
      execute: async ({ mode, pause_days, resume, tz }) => {
        if (mode) await setAlerts(env.DB, workspaceId, mode)
        if (pause_days) await setPause(env.DB, workspaceId, pause_days)
        else if (resume) await setPause(env.DB, workspaceId, null)
        if (tz && validTz(tz)) await setTz(env.DB, workspaceId, tz)
        const ws = await getWorkspace(env.DB, workspaceId)
        return {
          alerts: ws?.alerts,
          cap_per_day: DAILY_CAP[(ws?.alerts ?? 'urgent') as keyof typeof DAILY_CAP],
          paused_until_utc: ws?.paused_until ?? null,
          quiet_hours: `${QUIET_FROM}:00-${QUIET_TO}:00`,
          tz: ws?.tz,
          note: 'Confirm in one short line, no question.',
        }
      },
    }),
    set_report_schedule: tool({
      description:
        'Save their answer about the weekly report. yes/ok/sure -> weekly=true. A different day or time ("fridays", "tuesday 4pm") -> weekly=true with that day and hour (24h, their local time). no/skip -> weekly=false. Pass tz (IANA) if they say where they are.',
      inputSchema: z.object({
        weekly: z.boolean(),
        day: z.enum(DAY_NAMES as [string, ...string[]]).optional(),
        hour: z.number().int().min(0).max(23).optional(),
        tz: z.string().optional(),
      }),
      execute: async ({ weekly, day, hour, tz }) => {
        if (tz && validTz(tz)) await setTz(env.DB, workspaceId, tz)
        const h = hour === undefined ? null : reportHour(hour)
        await setSchedule(env.DB, workspaceId, { status: weekly ? 'on' : 'off', day: day ? DAY_NAMES.indexOf(day) : null, hour: h })
        const ws = await getWorkspace(env.DB, workspaceId)
        const when = ws ? scheduleLabel(ws.schedule) : null
        return weekly
          ? {
              weekly: true,
              when: `${when} their time (${ws?.tz})`,
              note: `${h !== null && h !== hour ? `You don't text between ${QUIET_FROM}:00 and ${QUIET_TO}:00, so it moved to ${when}. Say so. ` : ''}Confirm in one short line with the day and time. No question.`,
            }
          : { weekly: false, note: 'Confirm in one short line: no weekly report; they can text "report" anytime. No question.' }
      },
    }),
  }
}
