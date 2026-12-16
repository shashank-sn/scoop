// Worker bindings. Secrets come from `wrangler secret put`, or .dev.vars under `wrangler dev`.
export type Env = {
  DB: D1Database
  OPENCODE_API_KEY: string
  /** Required. No default: the model is chosen from what the OpenCode key can call (SCOPE.md section 12). */
  SCOOP_MODEL?: string
  /** Optional cheaper model for batch tagging. Falls back to SCOOP_MODEL. */
  SCOOP_TAG_MODEL?: string
  OPENCODE_BASE_URL?: string
  KEIKI_SIGNING_SECRET?: string
  /** Optional. Lets a sweep start a turn with a notice, so alerts arrive without the user texting first. */
  KEIKI_API_KEY?: string
  KEIKI_API_BASE?: string
  MONID_API_KEY?: string
  /** Comma list of adapters to run. Defaults to reddit,news,web. X stays off in the hackathon entry. */
  SCOOP_SOURCES?: string
}
