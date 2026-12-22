// Server-enforced arcade coin spending and active session queries (Track B).
import { Hono } from 'hono'

import type { AppEnv } from '../env.ts'

export const sessionRoutes = new Hono<AppEnv>()

sessionRoutes.post('/start', (c) => {
  return c.json({ error: 'Arcade session start not implemented yet' }, 501)
})

sessionRoutes.get('/current', (c) => {
  return c.json({ session: null })
})
