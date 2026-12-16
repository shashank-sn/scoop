import { Hono } from 'hono'
import type { Env } from './env'
import { keikiTurn } from './keiki'

const app = new Hono<{ Bindings: Env }>()

app.get('/', c => c.text('Scoop is up. Keiki sends turns to POST /keiki/turn.'))
app.post('/keiki/turn', keikiTurn)

export default app
