import type { Env } from '../env'

// Source adapters on Monid (SCOPE.md section 10). Each one searches and normalizes to RawMention.
// Prices are Monid's list prices read on 2026-12-16; the real cost is whatever Monid bills.

export type Source = 'reddit' | 'news' | 'web' | 'x'
export type Fresh = 'day' | 'week' | 'month'

export type RawMention = {
  source: Source
  url: string
  title: string
  snippet?: string
  author?: string
  publishedAt?: string
}

type Adapter = {
  priceUsd: number
  request: (q: string, fresh: Fresh) => { provider: string; endpoint: string; input: unknown }
  normalize: (output: any) => RawMention[]
}

const ADAPTERS: Record<Source, Adapter> = {
  reddit: {
    priceUsd: 0.00015,
    request: (q, fresh) => ({
      provider: 'litescrape',
      endpoint: '/reddit/search',
      input: { queryParams: { q, limit: 20, sort: fresh === 'month' ? 'relevance' : 'new', time: fresh } },
    }),
    normalize: out =>
      (out?.posts ?? []).map((p: any) => ({
        source: 'reddit' as const,
        url: p.link,
        title: p.title ?? '',
        snippet: stripHtml(p.content_html ?? '').slice(0, 400) || undefined,
        author: p.author,
        publishedAt: p.published_at,
      })),
  },
  news: {
    priceUsd: 0.0005,
    request: (q, fresh) => ({
      provider: 'search1api',
      endpoint: '/promo/news',
      input: { body: { query: q, max_results: 10, time_range: fresh } },
    }),
    normalize: out =>
      (out?.results ?? []).map((r: any) => ({
        source: 'news' as const,
        url: r.link,
        title: r.title ?? '',
        snippet: r.snippet || undefined,
        publishedAt: r.published_date,
      })),
  },
  web: {
    priceUsd: 0.002,
    request: (q, fresh) => ({
      provider: 'context.dev',
      endpoint: '/web/search',
      input: { body: { query: q, numResults: 10, freshness: fresh === 'month' ? 'last_month' : fresh === 'week' ? 'last_week' : 'last_24_hours' } },
    }),
    normalize: out =>
      (out?.results ?? []).map((r: any) => ({
        source: 'web' as const,
        url: r.url,
        title: r.title ?? '',
        snippet: r.description || undefined,
      })),
  },
  // On for the demo by shashank's call (2026-12-16), despite the organizers asking to avoid X scraping.
  // Monid has no licensed X endpoint; this one finds public X posts through Google Search, so coverage
  // is partial. Turn it off with SCOOP_SOURCES=reddit,news,web.
  x: {
    priceUsd: 0.00188,
    request: q => ({ provider: 'scrapecreators', endpoint: '/twitter/search-posts', input: { queryParams: { query: q } } }),
    normalize: out =>
      (out?.posts ?? out?.tweets ?? []).map((t: any) => {
        const text = t.note_tweet?.note_tweet_results?.result?.text ?? t.legacy?.full_text ?? t.text ?? ''
        return {
          source: 'x' as const,
          url: t.url ?? (t.rest_id ? `https://x.com/i/status/${t.rest_id}` : ''),
          title: text.slice(0, 200),
          snippet: text.slice(200, 600) || undefined,
          author: t.core?.user_results?.result?.core?.screen_name ?? t.core?.user_results?.result?.legacy?.screen_name ?? t.user?.screen_name,
          publishedAt: t.legacy?.created_at ? new Date(t.legacy.created_at).toISOString() : undefined,
        }
      }),
  },
}

export function enabledSources(env: Env): Source[] {
  const list = (env.SCOOP_SOURCES || 'reddit,news,web,x').split(',').map(s => s.trim()) as Source[]
  return list.filter(s => s in ADAPTERS)
}

export type SearchResult = { mentions: RawMention[]; costUsd: number; calls: number; errors: string[] }

export async function search(env: Env, source: Source, q: string, fresh: Fresh, timeoutMs = 55_000): Promise<SearchResult> {
  if (!env.MONID_API_KEY) throw new Error('config_missing:MONID_API_KEY')
  const adapter = ADAPTERS[source]
  const res = await fetch('https://api.monid.ai/v1/run', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.MONID_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify(adapter.request(q, fresh)),
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (res.status !== 200) return { mentions: [], costUsd: 0, calls: 1, errors: [`${source}:http_${res.status}`] }
  const body: any = await res.json()
  if (body.status !== 'COMPLETED' || (body.providerResponse?.httpStatus ?? 200) >= 400) {
    return { mentions: [], costUsd: 0, calls: 1, errors: [`${source}:${body.status}:${body.providerResponse?.httpStatus}`] }
  }
  const billed = body.billing?.reportedCost?.value
  const costUsd = typeof billed === 'number' ? billed / 1_000_000 : adapter.priceUsd
  const mentions = adapter.normalize(body.output).filter(m => m.url && m.title)
  return { mentions, costUsd, calls: 1, errors: [] }
}

function stripHtml(html: string) {
  return html.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim()
}
