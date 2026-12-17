import { tool } from 'ai'
import { z } from 'zod'
import type { Env } from '../env'
import { search } from '../scan/monid'
import { normalizeUrl, readSite, type SiteRead } from './site'

// Onboarding: the first reply must already hold the guess (what they sell, who buys it),
// so the user only corrects it. Nothing here promises a later message.

const URL_IN_TEXT = /(?:https?:\/\/)?(?:[\w-]+\.)+[a-z]{2,}(?:\/[^\s]*)?/i

/** If the user's text has a url, read it before the model runs, so the guess never depends on a tool call. */
export async function prefetchSite(text: string): Promise<SiteRead | null> {
  const match = URL_IN_TEXT.exec(text)
  if (!match || !normalizeUrl(match[0])) return null
  return readSite(match[0])
}

export function siteContext(site: SiteRead): string {
  if (!site.ok) return `Tried to read ${site.url} and it failed (${site.error}). Use search_web, or your own knowledge labelled as a guess.`
  return [
    `Homepage read just now: ${site.url}`,
    site.title && `Title: ${site.title}`,
    site.description && `Description: ${site.description}`,
    site.headings.length ? `Headings: ${site.headings.join(' | ')}` : '',
    `Text: ${site.text}`,
  ]
    .filter(Boolean)
    .join('\n')
}

export function onboardingTools(env: Env) {
  return {
    read_site: tool({
      description: "Read a company's homepage (title, description, headings, text). Use for any url or domain.",
      inputSchema: z.object({ url: z.string().describe('A url or bare domain, like stripe.com') }),
      execute: async ({ url }) => {
        const site = await readSite(url)
        return siteContext(site)
      },
    }),
    search_web: tool({
      description: 'Search the web for a brand name to learn what it sells. Use when the user gives a name and no url.',
      inputSchema: z.object({ query: z.string() }),
      execute: async ({ query }) => {
        if (!env.MONID_API_KEY) return 'Web search is not configured. Use your own knowledge and label it as a guess.'
        const result = await search(env, 'web', query, 'week').catch(() => null)
        if (!result?.mentions.length) return 'No results. Use your own knowledge and label it as a guess.'
        return result.mentions
          .slice(0, 5)
          .map(m => `${m.title} (${m.url}): ${m.snippet ?? ''}`)
          .join('\n')
      },
    }),
  }
}
