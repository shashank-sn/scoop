// Reads a company's homepage so the first reply can already guess what they sell and who buys it.
// A plain fetch costs nothing; Monid web search is the fallback for bare brand names or blocked sites.

export type SiteRead = { ok: true; url: string; title: string; description: string; headings: string[]; text: string } | { ok: false; url: string; error: string }

export function normalizeUrl(input: string): string | null {
  const raw = input.trim().replace(/[<>]/g, '')
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) && !/^[\w-]+(\.[\w-]+)+(\/.*)?$/i.test(raw)) return null
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null
  } catch {
    return null
  }
}

export async function readSite(input: string): Promise<SiteRead> {
  const url = normalizeUrl(input)
  if (!url) return { ok: false, url: input, error: 'not_a_url' }
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; ScoopBot/0.1)', accept: 'text/html' },
      signal: AbortSignal.timeout(8_000),
    })
    if (!res.ok) return { ok: false, url, error: `http_${res.status}` }
    const html = (await res.text()).slice(0, 400_000)
    const pick = (re: RegExp) => decode(re.exec(html)?.[1] ?? '').trim()
    const title = pick(/<title[^>]*>([\s\S]*?)<\/title>/i)
    const description =
      pick(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ||
      pick(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["']/i) ||
      pick(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i)
    const headings = [...html.matchAll(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/gi)]
      .map(m => decode(m[1]!.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim())
      .filter(h => h.length > 2)
      .slice(0, 8)
    const text = decode(
      html
        .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]+>/g, ' '),
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 1_500)
    if (!title && !description && !text) return { ok: false, url: res.url || url, error: 'empty_page' }
    return { ok: true, url: res.url || url, title, description, headings, text }
  } catch (error) {
    return { ok: false, url, error: error instanceof Error ? error.name : 'fetch_failed' }
  }
}

function decode(s: string) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
}
