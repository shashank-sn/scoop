// Worker bindings. Secrets come from `wrangler secret put`, or .dev.vars under `wrangler dev`.
export type Env = {
  DB: D1Database
  /** Turns and background scans run as queue jobs: Workers stop waitUntil work 30s after the response. */
  JOBS: Queue<Job>
  OPENCODE_API_KEY: string
  /** Required. Chat model id(s), comma list with fallback. Never hardcoded (SCOPE.md section 12). */
  SCOOP_MODEL?: string
  /** Model routing, comma lists with fallback (see src/lib/model.ts). */
  SCOOP_MODEL_WRITE?: string
  SCOOP_MODEL_TAG?: string
  SCOOP_MODEL_DECIDE?: string
  OPENCODE_BASE_URL?: string
  KEIKI_SIGNING_SECRET?: string
  /** Optional. Lets a sweep start a turn with a notice, so alerts arrive without the user texting first. */
  KEIKI_API_KEY?: string
  KEIKI_API_BASE?: string
  MONID_API_KEY?: string
  /** Comma list of adapters to run. Defaults to reddit,news,web,x. */
  SCOOP_SOURCES?: string
  /** 'on' offers the model Keiki's native poll. Off by default: polls don't render on the shared line. */
  SCOOP_POLLS?: string
  /** Seconds before the onboarding check-in (src/schedule/checkin.ts). Tests shorten it; unset means 210. */
  SCOOP_CHECKIN_SECONDS?: string
  /** Public origin for report links when a turn didn't come over HTTP (e.g. https://scoop.example.workers.dev). */
  SCOOP_PUBLIC_URL?: string
}

export type Job =
  | { type: 'turn'; turn: import('@onkeiki/channels').KeikiTurn; turnToken: string; origin?: string }
  /** One phase of a scan (src/scan/scan.ts). asked: the user asked for it, so results go out right away. */
  | { type: 'scan'; brandId: number; phase?: 'warm' | 'fast' | 'ai' | 'rest'; first?: boolean; asked?: boolean }
  /** One link of the background chain (src/schedule/tick.ts). */
  | { type: 'tick'; token: string }
  /** The onboarding check-in, delayed a few minutes (src/schedule/checkin.ts). */
  | { type: 'checkin'; workspaceId: string; token: string }
  /** Pre-builds the report's synthesis after a full scan, so a report asked for in chat is ready (src/report/synthesize.ts). */
  | { type: 'prep'; brandId: number }
