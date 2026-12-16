# Scoop

**A market intelligence analyst you text on iMessage.** Tell Scoop about your company the way you'd tell a friend. It learns your buyer and your edge, then watches how real people, the press and AI answer engines talk about you and your rivals. It texts you only when something needs a decision.

Built for the Keiki x Monid hackathon on [Keiki](https://onkeiki.com) (iMessage) and [Monid](https://monid.ai) (data), running on Cloudflare Workers.

## The idea: decisions, not mentions

Brand monitoring tools give you a feed of keyword hits and a dashboard you stop opening by week two. Scoop starts from a different unit: **perception**. That means how people feel about you, what they're switching to or from, who is saying it, and which product ChatGPT names when your buyer asks.

Every finding Scoop sends answers three questions, with a source link:

```
🎯 a prospect asked for a mailgun alternative for specific industries
why: someone is actively leaving a competitor and shopping now, a direct win chance
do: comment on the thread with how resend handles their industry's deliverability
https://www.reddit.com/r/email/comments/1yhmm7t/mailgun_alternative_for_specific_industries/
```

You never manage keywords. Scoop works out the hidden search queries from what you sell, who buys it and who you lose to.

| emoji | finding | what it means |
|---|---|---|
| 🚨 | `leak` | your customers complaining or leaving |
| 📉 | `sentiment_drop` | how people feel about you is sliding against the last 30 days |
| 🎯 | `opening` | a rival's customers complaining or leaving: your chance |
| 🙋 | `demand` | buyers asking which product to pick |
| 🔥 | `rival_heat` | a rival suddenly talked about far more than usual |
| 🤖 | `ai_rival_rise`, `ai_gap`, `ai_lead` | what ChatGPT, Perplexity and Google's AI Overview say when your buyer asks |
| 💚 | `praise` | people recommending you, worth amplifying |

If one cluster keeps getting recommended by the same accounts, Scoop flags it as "may be seeded". That label is an inference, not proof.

## What it's like

Scoop opens like a person on a first call, not a form. It asks one thing at a time: your name, what you're building, how you beat your competitors, who you lose deals to, and what keeps you up at night. It reacts to each answer before asking the next one. When it has enough, it plays your ideal customer back to you in a line or two, says how it will text, and asks "sound right?". It starts watching only after you agree.

The voice is original, with swagger in the delivery and an investor's discipline in the content. A joke never changes a number or stands in for a source.

## Demo script

Below is a real run of `npm run test:demo` against `wrangler dev`, using the models in [Models](#models). Times are from the start of each turn. Full transcript: [docs/demo-transcript.txt](docs/demo-transcript.txt).

| you text | Scoop | time |
|---|---|---|
| `hey what is this` | says what it is and asks who you are. It never opens by asking for a link. | 4s |
| `i'm sam, i run an email api for developers` | gives a quick take on the market and asks for the name or site | 6s |
| `resend.com` | reads the homepage and guesses what you sell and who buys it, in this same reply | 9s |
| your edge, then who you lose to, then what keeps you up at night | reacts to each answer and saves it to your profile | 6-7s each |
| (after the last answer) | plays back your ICP and edge, explains how it will text, and asks if it got you right | 17s |
| `yep that's us` | sends "on it", then the first finding in the same reply | first finding 4.5s after the go-ahead |
| (a minute later) | texts first with 2 more findings from the deeper pass | background |
| threaded reply on a finding: `wait show me proof` | answers in that thread with the source links, and corrects itself if a number doesn't hold up | 18.5s |
| `how are people seeing us lately?` | sentiment, share of voice against rivals, the best example and the weak spot, for the last 7 days | 9s |
| `send me the weekly report` | a swipeable card stack, then a "receipts" bubble with the links | |
| `text me less` / `i'm in new york` | changes how often it texts and the time zone | |
| `start over` | forgets everything and says hi like the first time | |

To record it on a phone: text the Keiki line, use your own company, and answer honestly. The best demo moment is the threaded "show me proof" on a finding.

## Architecture

```mermaid
flowchart LR
  phone[iPhone / iMessage] <--> keiki[Keiki shared line]
  keiki -- signed turn, push mode --> turn["Worker /keiki/turn<br/>(answers 202, runs turn in waitUntil)"]
  turn -- model + tools --> opencode[OpenCode Zen models]
  turn -- reply bubbles, typing, tapbacks --> keiki
  turn -- start scan --> queue[(Queue scoop-jobs)]
  queue --> scan[Scan jobs: warm, fast, ai, rest]
  scan -- reddit, news, web, X --> monid[Monid]
  scan -- ChatGPT, Perplexity, AI Overview --> monid
  scan -- tag, detect, write --> opencode
  scan --> d1[(D1: brands, mentions, findings, profile)]
  turn --> d1
  scan -- notice: findings ready --> keiki
  tick[Queue self-tick every 30 min] --> queue
```

**How it uses Keiki.** Scoop is a Keiki agent in external harness (push) mode, so the Worker runs its own model loop.
- Keiki POSTs a signed turn to `/keiki/turn`. The Worker checks the signature, answers 202 and runs the turn in `waitUntil`.
- Replies go out through the turn API: `/messages` (one bubble per thought, 1.4s apart, at most 3 per turn), `/typing`, tapbacks through `/actions`, and `/complete`.
- Threaded replies use `replyToMessageId`, so "show me proof" lands under the finding it's about.
- Background findings and the weekly report go out through Keiki **notices**, which start a silent turn. Scoop texts first only when it should.
- The card report uses `render_cards` from the turn's MCP server, but only when that server lists it.

**How it uses Monid.** Every outside fact comes from a Monid call:

| source | Monid provider and endpoint |
|---|---|
| reddit posts | litescrape `/reddit/search` |
| news | search1api `/promo/news` |
| web | context.dev `/web/search` |
| X posts | scrapecreators `/twitter/search-posts` (public posts found through Google Search, so partial) |
| ChatGPT answers | cloro `/chatgpt/ask` (async, polled) |
| Perplexity answers | dataforseo `/ai/perplexity-response` (the Sonar model through the API, not the consumer app) |
| Google AI Overview | litescrape `/google/ai-overview` |

**Pipeline** (all in [`src/`](src)):
1. **Turn** ([`turn.ts`](src/turn.ts), [`persona.ts`](src/persona.ts), [`tools.ts`](src/tools.ts)):
   - Each turn has a hard 24-second budget.
   - The model call stops as soon as the reply is written.
   - If the model stalls, the turn sends what it has, retries small on the fast model, or sends an honest one-liner. It never fails the turn.
   - A quick editor pass ([`polish.ts`](src/polish.ts)) fixes lines that speak as your company and lines that are garbled. It runs only when there's time left.
   - [`guards.ts`](src/guards.ts) removes quote marks around words you never said.
2. **Onboarding** ([`onboard.ts`](src/onboard.ts)). A URL in your text is read before the model runs, so the guess never waits on a tool call. While you're still answering questions, a warm scan starts, so the first finding is ready when you say yes.
3. **Scan** ([`scan.ts`](src/scan.ts), [`monid.ts`](src/monid.ts), [`aeo.ts`](src/aeo.ts)):
   - Queue jobs in phases: warm, then fast (8 searches), then ai (the AI engines, about once a day), then rest (20 searches).
   - Each job stays under the Workers Free limit of 50 subrequests. In the last demo run the most any job used was 27.
4. **Tag** ([`tag.ts`](src/tag.ts)). Mentions go in batches of 20 and get relevance, sentiment, intent, theme, and voice (customer, prospect, vendor, press). Showcases and directory listings count as irrelevant.
5. **Detect** ([`detect.ts`](src/detect.ts)). Pure and unit tested. It compares the last 48 hours with the 30 days before. Only real people count as unhappy customers or fans, not vendors or press.
6. **Write** ([`write.ts`](src/write.ts)). Turns each cluster into what, why and do, from the evidence only, in light of your edge and what keeps you up at night. The code adds the emoji and the link.
7. **Volume** ([`volume.ts`](src/volume.ts), [`cron.ts`](src/cron.ts)):
   - Never texts between 22:00 and 08:00 your time.
   - Daily caps: `less` 1, `urgent` 2, `more` 4.
   - An OpenCode decision model decides whether a finding is worth interrupting you for.
   - The card report goes out at 9:00 on Mondays.
   - The schedule is a queue self-tick ([`tick.ts`](src/tick.ts)) because the account had no free Cron Trigger slot.
8. **Report** ([`report.ts`](src/report.ts)). Built by code from stored numbers, never by the model: 4-6 cards, then a receipts bubble, because cards can't hold tappable links.

## Models

Each job reads a comma list of OpenCode Zen model ids from the environment and falls back down the list on errors. Nothing is hardcoded ([`src/model.ts`](src/model.ts)).

| job | variable | what we ran |
|---|---|---|
| conversation and tool calls | `SCOOP_MODEL` | `glm-5.3-flash` |
| finding write-ups | `SCOOP_MODEL_WRITE` | `glm-5.3,glm-5.3-flash` |
| tagging, editor pass, quick retry | `SCOOP_MODEL_TAG` | `gpt-6-luna,glm-5.3-flash` |
| "text them now?" | `SCOOP_MODEL_DECIDE` | `jev-1.13` (an OpenCode decision model, about 0.3s) |

OpenCode's free models refuse API use (`FreeUsageLimitError`), so they can't run Scoop's background work.

## Run it

```sh
npm install
cp .dev.vars.example .dev.vars    # fill in your own values; .dev.vars is git-ignored
npm run db:migrate:local
npm run dev                       # http://localhost:8787
npm run typecheck
npm test                          # unit tests: detection, AEO, volume, tick, reply guards
npm run test:demo                 # the whole demo conversation against wrangler dev, with a mock Keiki (costs a few cents)
```

The demo test needs the same variables in its environment. It checks that:
- every turn closes in under 30 seconds;
- the first finding arrives in under 30 seconds;
- Scoop never asks for a link first;
- the report has 4 or more cards;
- ChatGPT is covered in the AI check;
- Scoop never speaks as your company or puts words in quotes you didn't say;
- no job goes over 50 subrequests.

## Deploy

Environment variable **names** (values are Worker secrets, never committed):

| name | what |
|---|---|
| `OPENCODE_API_KEY` | OpenCode Zen key (secret) |
| `MONID_API_KEY` | Monid key (secret) |
| `KEIKI_SIGNING_SECRET` | verifies Keiki's turn signatures (secret) |
| `KEIKI_API_KEY` | sends notices so Scoop can text first (secret) |
| `SCOOP_MODEL`, `SCOOP_MODEL_WRITE`, `SCOOP_MODEL_TAG`, `SCOOP_MODEL_DECIDE` | model routing (plain vars) |
| `SCOOP_SOURCES` | optional, default `reddit,news,web,x` |
| `SCOOP_POLLS` | optional, `on` to allow native polls |

```sh
npx wrangler d1 create scoop                       # put the id in wrangler.jsonc
npx wrangler queues create scoop-jobs
npx wrangler d1 migrations apply scoop --remote
npx wrangler secret put OPENCODE_API_KEY           # and MONID_API_KEY, KEIKI_SIGNING_SECRET, KEIKI_API_KEY
npx wrangler deploy
```

Then point the Keiki agent's external harness at `https://<your-worker>/keiki/turn` (`npx @onkeiki/cli init --dispatch-url ...`).

## Honest limitations

- **Keiki's Tests screen.** Playground turns are held back. Tests shows a turn's reply as one balloon and never shows messages Scoop sends first. Use a real phone to see separate bubbles and background findings.
- **The shared line's send cap.** Keiki allows 3 sends before the contact replies, and a turn counts as one send. Findings past that wait for your next text.
- **Cards and polls need a dedicated line.** The shared line has no toggle for the Cards capability or native polls. Scoop sends the report as tidy bubbles plus receipts instead, and polls are off unless `SCOOP_POLLS=on`.
- **X is on, against the contest's request.** The organizers asked builders to avoid X scraping projects. The X source finds public posts through Google Search via Monid (scrapecreators). Monid has no licensed X endpoint. It's on for this demo by the owner's call. Turn it off with `SCOOP_SOURCES=reddit,news,web`.
- **Data is as fresh as the sources.** Thin weeks are reported as thin. AI engine answers are sampled about once a day, and an engine that didn't answer is named rather than filled in.
- **Time zones are guessed** from the phone's country code until you say where you are.
- **One schedule chain.** A single queue self-tick sweeps every brand every 30 minutes. Fine for a demo, not tuned for scale.

## Credits

The Keiki channel layer follows [imessage-hono-workers-starter](https://github.com/Mail-0/imessage-hono-workers-starter) (MIT). The conversation patterns (acknowledge with a tapback, answer then link, remember the person, text first only when it matters) come from studying [Instinct](https://mager.co/blog/2026-09-12-instinct/) and Agent37's [Open Instinct](https://www.agent37.com/open-instinct) page. No code from Open Instinct is used. [SCOPE.md](SCOPE.md) is the original day-zero plan.
