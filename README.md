# Scoop

Scoop is a market intelligence agent in iMessage. Send it a brand name or a company url. It works out what you sell and who buys it, asks you to correct the guess, then watches mentions and competitors. Each finding says what happened, why it matters to your buyer, and what to do next. [SCOPE.md](SCOPE.md) is the source of truth.

## Status

Day 1 of the build plan in SCOPE.md section 13: the Keiki to Worker loop. A text reaches the Worker and gets a model reply. Scoop has no data tools yet, so its instructions forbid it from stating facts about any brand.

| part | state |
|---|---|
| Worker that takes Keiki turns (`POST /keiki/turn`) | done, tested locally |
| Model through OpenCode Zen | done, model picked by `SCOOP_MODEL` |
| Keiki agent pointed at the Worker | needs a Keiki sign-in |
| Deployed Worker | needs a Cloudflare token with Workers access |
| Monid adapters, onboarding, briefs | day 2 |

## How a turn runs

1. Someone texts the agent's iMessage line.
2. Keiki, in [external harness](https://onkeiki.com/docs/external-harness) push mode, POSTs a signed `keiki.turn` to `/keiki/turn`.
3. [`src/keiki.ts`](src/keiki.ts) checks the HMAC signature on the raw body. A bad signature gets `401`. A good one gets `202`, and the turn runs in `waitUntil`.
4. [`src/turn.ts`](src/turn.ts) shows typing, calls the model with the history and new messages, sends the reply through the turn API, and completes the turn with token usage. Any error completes the turn as failed, so the reason shows in Keiki's trace.

| file | what it does |
|---|---|
| [`src/index.ts`](src/index.ts) | Hono app: `POST /keiki/turn` and a health check on `/` |
| [`src/keiki.ts`](src/keiki.ts) | verifies Keiki's signature, acknowledges, schedules the turn |
| [`src/turn.ts`](src/turn.ts) | calls the model, delivers the reply, completes the turn |
| [`src/model.ts`](src/model.ts) | OpenCode Zen through the OpenAI-compatible chat-completions endpoint |
| [`src/persona.ts`](src/persona.ts) | Scoop's day 1 instructions |
| [`test/loop.e2e.mjs`](test/loop.e2e.mjs) | plays Keiki's side locally and proves the loop |

The model is never hardcoded. `SCOOP_MODEL` must name a chat-completions model that the key can call, listed at `GET https://opencode.ai/inference/v1/models`. Models served on the Responses, Messages or Gemini formats need another AI SDK provider in `src/model.ts`.

## Run it

```sh
npm install
cp .dev.vars.example .dev.vars   # fill in the values, never commit this file
npm run dev                      # http://localhost:8787
```

Prove the loop without Keiki or a phone. The test starts `wrangler dev`, mocks Keiki's turn API, sends one forged turn (must get `401`) and one signed turn, and checks that exactly one model reply was sent and the turn completed. The model call is real and costs a fraction of a cent.

```sh
OPENCODE_API_KEY=... SCOOP_MODEL=glm-5.3-flash npm run test:loop
```

Before pushing, run `npm run typecheck` and `npm run build`.

## Connect it to Keiki

```sh
npx wrangler deploy
npx @onkeiki/cli init --dispatch-url https://<worker-url>/keiki/turn --skip-install
npx wrangler secret put KEIKI_SIGNING_SECRET
npx wrangler secret put OPENCODE_API_KEY
npx wrangler secret put SCOOP_MODEL
```

`init` signs in to Keiki, points the agent at the Worker and writes `KEIKI_SIGNING_SECRET` to `.dev.vars`. Then text the agent's line.

## Credits

The Keiki channel layer follows [imessage-hono-workers-starter](https://github.com/Mail-0/imessage-hono-workers-starter) (MIT).
