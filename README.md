# Scoop

Scoop is a market intelligence agent you text on iMessage. Send it your site or brand name. It guesses what you sell and who buys it in the same reply, you correct it in plain chat, and from then on it watches how people and AI answer engines talk about you and your competitors. It texts you only when something needs a decision, and every finding says what happened, why it matters to your buyer, and what to do, with its source link. [SCOPE.md](SCOPE.md) is the source of truth.

The story: a founder who doesn't have to worry about a rival going viral or customers quietly leaving, because Scoop watches both sides.

## Demo script

Text the agent's line from an iPhone. Times are from the local end-to-end run (`npm run test:demo`) with the models below.

| you text | Scoop does | about |
|---|---|---|
| `hey what is this` | says what it is in one line, asks what you're building | 1s |
| `resend.com` | reads the homepage, guesses "email API for developers, bought by startup devs and indie hackers", sends a native poll "who buys most?" | 8s |
| `right, mostly indie devs and small saas teams. rivals are sendgrid and postmark` | tapbacks your message, scans a month of reddit, news, web and three AI answer engines, sends up to 3 findings as their own bubbles | 65s |
| reply in the thread of a finding: `show me proof` | answers in that thread with the source links | 7s |
| `how are people seeing us lately?` | sentiment, themes, who's talking, share of voice vs rivals, one example link | 2s |
| `do we show up when people ask chatgpt?` | which engine named whom, in what order, for your buyer's questions | 4s |
| `anyone switching away from sendgrid?` | searches stored mentions with the right filters, answers with links | 2s |
| tapback 👎 on a finding | that kind of finding ranks lower from then on | 0s |

## What a finding looks like

```
🎯 a prospect asked for a mailgun alternative for specific industries
why: someone is actively leaving a competitor and shopping now, a direct win chance
do: comment on the thread with how resend handles their industry's deliverability
https://www.reddit.com/r/email/comments/1yhmm7t/mailgun_alternative_for_specific_industries/
```

| emoji | kind | side |
|---|---|---|
| 🚨 | your customers complaining or leaving (`leak`) | customer |
| 📉 | sentiment about you sliding against the last 30 days (`sentiment_drop`) | customer |
| 🎯 | a rival's customers complaining or leaving: your chance (`opening`) | customer |
| 🙋 | buyers asking which product to pick (`demand`) | customer |
| 🔥 | a rival suddenly talked about far more than its baseline (`rival_heat`) | rival |
| 🤖 | AI answer engines: a rival rising, you missing, or you leading (`ai_rival_rise`, `ai_gap`, `ai_lead`) | rival |
| 💚 | people recommending you, worth amplifying (`praise`) | customer |

Repeated recommenders inside one cluster are flagged "may be seeded", which is labelled as inference.

## How it works

1. **Turn** ([`src/keiki.ts`](src/keiki.ts), [`src/turn.ts`](src/turn.ts)). Keiki pushes a signed turn. The Worker answers 202 and puts the turn on a Queue, because Workers stop `waitUntil` work 30 seconds after the response and a first scan takes about a minute. The consumer runs the chat model with Scoop's tools and sends the reply as at most 3 bubbles.
2. **Profile** ([`src/onboard.ts`](src/onboard.ts), [`src/db.ts`](src/db.ts)). A url in the text is read before the model runs, so the guess never waits on a tool call. `save_brand` stores what you sell, the buyer, rivals (including homemade workarounds), and derives the hidden search queries. You never manage keywords.
3. **Scan** ([`src/scan.ts`](src/scan.ts), [`src/monid.ts`](src/monid.ts), [`src/aeo.ts`](src/aeo.ts)). Up to 30 Monid calls in parallel: reddit for everything, news for you and rivals, web on the first scan, and the buyer's questions to ChatGPT, Perplexity and Google AI Overview about once a day. Syndicated copies are folded by title.
4. **Tag** ([`src/tag.ts`](src/tag.ts)). Batches of 20 mentions, in parallel, get relevance, sentiment, intent (asking, complaining, switching, recommending, comparing, announcing), theme and voice (customer, prospect, press, ...).
5. **Detect** ([`src/detect.ts`](src/detect.ts)). Pure, unit tested. First scan reads the last month; later scans compare the last 48 hours with the 30 days before. One finding per subject per scan.
6. **Write** ([`src/write.ts`](src/write.ts)). The write model turns each cluster into what / why / do from the evidence only, written for the team that runs the brand. The code adds the emoji and the link.
7. **Background** ([`src/cron.ts`](src/cron.ts)). Every 30 minutes, due brands get a scan job. Urgent findings go to a decision model ("is this worth texting them now?"); above 0.55 Scoop starts a turn with a Keiki notice. 09:00 IST sends the daily brief to anyone with undelivered findings.

## Models

Every job reads a comma list of OpenCode Zen model ids and falls back down the list on errors. Nothing is hardcoded ([`src/model.ts`](src/model.ts)).

| job | variable | tested choice | why |
|---|---|---|---|
| conversation and tool calls | `SCOOP_MODEL` | `glm-5.3-flash` | good tool calling, natural tone, about 2-6 seconds a turn |
| finding write-ups | `SCOOP_MODEL_WRITE` | `glm-5.3,glm-5.3-flash` | the words a founder acts on; one call per scan |
| batch tagging | `SCOOP_MODEL_TAG` | `gpt-6-luna,glm-5.3-flash` | 20 mentions in 3.6 seconds for about $0.0004, the fastest and cheapest tested |
| "text them now?" | `SCOOP_MODEL_DECIDE` | `jev-1.13` | an OpenCode decision model: a calibrated probability in about 0.3 seconds |

Free OpenCode models (`deepseek-v4.1-flash-free`, `nemotron-3.5-lightning-free`, `mimo-v2.6-flash-free`) answer `FreeUsageLimitError: Free models work in OpenCode` through the API, so they can't run Scoop's background work. `claude-haiku-5-5` is disabled in the workspace and is served on the Messages format, which would need another provider.

Approximate cost, from Monid list prices and OpenCode usage on 2026-12-16: a chat turn about $0.001; a first scan with the AI answer check about $0.04 (Monid about $0.03, models about $0.01); a 30-minute background scan about $0.005.

## Sources

| source | Monid endpoint | real data? |
|---|---|---|
| reddit posts | litescrape `/reddit/search` | yes |
| news | search1api `/promo/news` | yes |
| web | context.dev `/web/search` | yes |
| ChatGPT answers | dataforseo `/ai/chatgpt-search` | yes, the public chatgpt.com answer for a signed-out US user |
| Perplexity answers | dataforseo `/ai/perplexity-response` | yes, the Sonar model with web search through the API, not the consumer app |
| Google AI Overview | litescrape `/google/ai-overview` | yes, the overview on a google.com results page |
| X posts | scrapecreators `/twitter/search-posts` | yes, public posts found through Google Search, so partial; see below |

### X

X is on, by the owner's decision on 2026-12-16. Monid has no licensed X endpoint: this one finds public X posts through Google Search, and the others are scrapers. Keiki's hackathon asks builders to avoid X scraping projects, so this is a known risk for the entry. Turn it off with `SCOOP_SOURCES=reddit,news,web`.

## iMessage features

| feature | how | state |
|---|---|---|
| separate bubbles | replies split on blank lines, at most 3 per turn (Keiki's shared-line limit before the contact replies) | done |
| one finding per bubble | so a tapback or thread lands on one finding | done |
| threaded replies | a reply in a finding's thread gets its sources, answered in that thread (`replyToMessageId`) | done |
| tapback acknowledgement | Scoop tapbacks your message when a scan starts, then shows typing | done |
| tapbacks as feedback | 👍 ❤️ ‼️ raise, 👎 😂 ❓ lower that kind of finding | done |
| typing indicator | at the start of each turn and each scan | done |
| link previews | the source link sits on its own last line, so iMessage can preview it | done |
| native polls | Keiki's `ask_question` over the turn's MCP server, sent after the text that sets it up | built, tested against a mock; needs a real line |
| image card stack for reports | Keiki's `render_cards`, when the Cards capability is installed on the agent | built, needs Cards installed and a real line |
| texting first | Keiki notices start a turn for urgent findings and the daily brief | built; shared-line rules may hold it until the user texts |
| iMessage app cards | `send_widget` | not used: dedicated lines only |
| message effects, voice notes | Keiki supports them | not used yet |

## Run it

```sh
npm install
cp .dev.vars.example .dev.vars        # fill in the values, never commit this file
npm run db:migrate:local
npm run dev                           # http://localhost:8787
npm test                              # detection and AEO unit tests
OPENCODE_API_KEY=... MONID_API_KEY=... SCOOP_MODEL=glm-5.3-flash \
SCOOP_MODEL_WRITE=glm-5.3,glm-5.3-flash SCOOP_MODEL_TAG=gpt-6-luna,glm-5.3-flash SCOOP_MODEL_DECIDE=jev-1.13 \
SCOOP_TEST_TEXT=resend.com SCOOP_TEST_CONFIRM="right, mostly indie devs and small saas teams. rivals are sendgrid and postmark" SCOOP_TEST_RIVAL=sendgrid \
npm run test:demo                     # the whole demo conversation against wrangler dev, a few cents
```

`npm run test:loop` still checks the bare Keiki loop and the turn 1 guess.

## Deploy

```sh
npx wrangler d1 create scoop                      # paste the id into wrangler.jsonc
npx wrangler queues create scoop-jobs
npx wrangler d1 migrations apply scoop --remote
npx wrangler secret put OPENCODE_API_KEY          # and MONID_API_KEY, KEIKI_SIGNING_SECRET, KEIKI_API_KEY
npx wrangler secret put SCOOP_MODEL               # and SCOOP_MODEL_WRITE, SCOOP_MODEL_TAG, SCOOP_MODEL_DECIDE
npx wrangler deploy
```

Point the Keiki agent at `https://<worker>/keiki/turn` with `npx @onkeiki/cli init --dispatch-url ... --skip-install`. For card stacks, install the Cards capability on the agent in Keiki.

## Credits

The Keiki channel layer follows [imessage-hono-workers-starter](https://github.com/Mail-0/imessage-hono-workers-starter) (MIT). Conversation patterns (acknowledge with a tapback, answer then link, remember the person, text first when it matters) come from studying [Instinct](https://mager.co/blog/2026-09-12-instinct/) and Agent37's [Open Instinct](https://www.agent37.com/open-instinct) page; no code from Open Instinct is used.
