import type { Env } from './env'

// Source adapters on Monid (SCOPE.md section 10). Each one searches and normalizes to RawMention.
// Prices are Monid's list prices read on 2026-12-16; the real cost is whatever Monid bills.

export type Source = 'reddit' | 'news' | 'web' | 'x'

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
  request: (q: string, fresh: 'hour' | 'day' | 'week') => { provider: string; endpoint: string; input: unknown }
  normalize: (output: any) => RawMention[]
}

const ADAPTERS: Record<Source, Adapter> = {
  reddit: {
    priceUsd: 0.00015,
    request: (q, fresh) => ({
      provider: 'litescrape',
      endpoint: '/reddit/search',
      input: { queryParams: { q, limit: 25, sort: 'new', time: fresh } },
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
      input: { body: { query: q, max_results: 10, time_range: fresh === 'week' ? 'week' : 'day' } },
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
      input: { body: { query: q, numResults: 10, freshness: fresh === 'week' ? 'last_week' : 'last_24_hours' } },
    }),
    normalize: out =>
      (out?.results ?? []).map((r: any) => ({
        source: 'web' as const,
        url: r.url,
        title: r.title ?? '',
        snippet: r.description || undefined,
      })),
  },
  // Kept for the product; off in the hackathon entry (SCOPE.md section 10). Enable with SCOOP_SOURCES.
  x: {
    priceUsd: 0.00188,
    request: q => ({ provider: 'scrapecreators', endpoint: '/twitter/search-posts', input: { queryParams: { query: q } } }),
    normalize: out =>
      (out?.tweets ?? out?.results ?? []).map((t: any) => ({
        source: 'x' as const,
        url: t.url ?? t.link,
        title: (t.text ?? t.full_text ?? '').slice(0, 200),
        author: t.author?.username ?? t.user?.screen_name,
        publishedAt: t.created_at,
      })),
  },
}

export function enabledSources(env: Env): Source[] {
  const list = (env.SCOOP_SOURCES ?? 'reddit,news,web').split(',').map(s => s.trim()) as Source[]
  return list.filter(s => s in ADAPTERS)
}

export type SearchResult = { mentions: RawMention[]; costUsd: number; calls: number; errors: string[] }

export async function search(env: Env, source: Source, q: string, fresh: 'hour' | 'day' | 'week'): Promise<SearchResult> {
  if (!env.MONID_API_KEY) throw new Error('config_missing:MONID_API_KEY')
  const adapter = ADAPTERS[source]
  const res = await fetch('https://api.monid.ai/v1/run', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.MONID_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify(adapter.request(q, fresh)),
    signal: AbortSignal.timeout(55_000),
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
