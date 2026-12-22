// Admin passcode cookie gate and login/logout/session status endpoints (Track B).
import { Hono, type MiddlewareHandler } from 'hono'

import type { AppEnv } from '../env.ts'

export const requireAdmin: MiddlewareHandler<AppEnv> = async (_c, next) => {
  // TODO(Track B): verify signed HTTP-only admin cookie against ADMIN_PASSCODE.
  await next()
}

export const authRoutes = new Hono<AppEnv>()

authRoutes.get('/me', (c) => {
  return c.json({ authenticated: false })
})

authRoutes.post('/login', (c) => {
  return c.json({ error: 'Admin login not implemented yet' }, 501)
})

authRoutes.post('/logout', (c) => {
  return c.json({ ok: true })
})
