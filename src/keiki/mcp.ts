import { dynamicTool, jsonSchema } from 'ai'

// Keiki's turn-scoped MCP server (turn.keiki.mcpUrl) carries the channel tools that the plain turn API
// doesn't: native iMessage polls (ask_question) and image card carousels (render_cards, when the Cards
// capability is installed on the agent and a renderer is configured). The model gets ask_question with
// Keiki's own schema; render_cards is called by code with numbers from the database, so a report card
// can't carry a number the model made up. set_contact_card (the Contact cards ability) is also called by
// code, once per conversation. A tool the line can't do is simply absent.
// Minimal streamable-HTTP JSON-RPC client; responses may be JSON or a short SSE stream.

const WANTED = new Set(['ask_question', 'render_cards', 'set_contact_card'])
/** Tools the chat model may call itself. Card reports are built by code from stored numbers (src/report/report.ts). */
const FOR_MODEL = new Set(['ask_question'])

type McpTool = { name: string; description?: string; inputSchema?: any }

export class KeikiMcp {
  private session: string | null = null
  private id = 0
  private listed: Promise<McpTool[]> | null = null
  /** Every tool name the turn's MCP server listed, for the capability log. Null until listed or when unreachable. */
  names: string[] | null = null
  constructor(
    private url: string,
    private token: string,
  ) {}

  private async rpc(method: string, params: unknown): Promise<any> {
    const res = await fetch(this.url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(this.session ? { 'mcp-session-id': this.session } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++this.id, method, params }),
      signal: AbortSignal.timeout(60_000),
    })
    this.session = res.headers.get('mcp-session-id') ?? this.session
    if (!res.ok) throw new Error(`mcp_http_${res.status}`)
    const raw = await res.text()
    const payload = raw.trim().startsWith('{')
      ? raw
      : raw
          .split('\n')
          .filter(l => l.startsWith('data:'))
          .map(l => l.slice(5).trim())
          .pop() ?? '{}'
    const msg = JSON.parse(payload)
    if (msg.error) throw new Error(`mcp_error:${msg.error.message ?? msg.error.code}`)
    return msg.result
  }

  /** The channel tools this turn offers that Scoop uses. Empty when the server can't be reached. */
  tools(): Promise<McpTool[]> {
    this.listed ??= this.list()
    return this.listed
  }

  async has(name: string) {
    return (await this.tools()).some(t => t.name === name)
  }

  private async list(): Promise<McpTool[]> {
    try {
      await this.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'scoop', version: '0.2.0' } })
      const listed = await this.rpc('tools/list', {})
      this.names = (listed?.tools ?? []).map((t: McpTool) => t.name)
      return (listed?.tools ?? []).filter((t: McpTool) => WANTED.has(t.name))
    } catch (error) {
      console.warn('mcp_unavailable', error instanceof Error ? error.message : error)
      return []
    }
  }

  async call(name: string, args: unknown) {
    const result = await this.rpc('tools/call', { name, arguments: args })
    const text = (result?.content ?? []).map((c: any) => c.text ?? '').join('\n')
    return text || JSON.stringify(result ?? {})
  }
}

/**
 * AI SDK tools for whatever native channel tools this turn has. Calls are queued, not run: a poll or a
 * card stack must land after the text that introduces it, so the turn runs `deferred` after its bubbles.
 */
export async function channelTools(mcp: KeikiMcp, opts: { polls: boolean }) {
  const tools: Record<string, ReturnType<typeof dynamicTool>> = {}
  const deferred: { name: string; run: () => Promise<string> }[] = []
  // Polls are off unless SCOOP_POLLS=on: Keiki lists ask_question on the shared line, but it doesn't render there.
  for (const t of (await mcp.tools()).filter(t => FOR_MODEL.has(t.name) && (t.name !== 'ask_question' || opts.polls))) {
    tools[t.name] = dynamicTool({
      description: t.description ?? t.name,
      inputSchema: jsonSchema(t.inputSchema ?? { type: 'object' }),
      execute: async args => {
        if (deferred.some(d => d.name === t.name)) return 'Already queued once this turn.'
        deferred.push({ name: t.name, run: () => mcp.call(t.name, args) })
        return `Queued: it goes out right after your text. Write your text as if it is about to arrive; don't repeat its content.`
      },
    })
  }
  return { tools, deferred }
}
