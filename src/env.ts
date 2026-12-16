// Worker bindings. Secrets come from `wrangler secret put`, or .dev.vars under `wrangler dev`.
export type Env = {
  OPENCODE_API_KEY: string
  /** Required. No default: the model is chosen from what the OpenCode key can call (SCOPE.md section 12). */
  SCOOP_MODEL?: string
  OPENCODE_BASE_URL?: string
  KEIKI_SIGNING_SECRET?: string
  MONID_API_KEY?: string
}
