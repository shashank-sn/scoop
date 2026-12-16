# Scoop

iMessage market intelligence agent. `SCOPE.md` is the source of truth. Read it before any work.

## Project facts

- Stack: Keiki (external harness), Cloudflare Workers, D1, Cron Triggers, Queues, Monid. Agent37 is not in v1.
- Model and test setup: wait for the OpenCode key (SCOPE.md section 12). Do not hardcode a model.
- X is on in the hackathon demo (shashank's decision, 2026-12-16), knowing the organizers asked builders to avoid X scraping. Turn it off with `SCOOP_SOURCES=reddit,news,web`.
- Hackathon deadline: 2026-12-19, midnight PT.
- Codes from the organizer's post: Monid `app.monid.ai/?promo=KEIKI20`, Keiki Starter `MONID-KEIKI` at `onkeiki.link/landing`.
- Linear project: https://linear.app/shashank-sn/project/scoop-8524b6ed14ee

## Rules

- Never commit keys. Use `.dev.vars` locally and Worker secrets in Cloudflare.
- Work on a feature branch.
- Every claim in a brief needs a source link.
