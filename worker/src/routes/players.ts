// Player listing (public arcade) and admin provisioning + coin grants (Track B).
import { Hono } from 'hono'

import type { AppEnv } from '../env.ts'

import { requireAdmin } from './auth.ts'

export const playerRoutes = new Hono<AppEnv>()
export const adminPlayerRoutes = new Hono<AppEnv>()

playerRoutes.get('/', (c) => {
  return c.json({ players: [] })
})

adminPlayerRoutes.use('*', requireAdmin)

adminPlayerRoutes.get('/', (c) => {
  return c.json({ players: [] })
})

adminPlayerRoutes.post('/', (c) => {
  return c.json({ error: 'Player provisioning not implemented yet' }, 501)
})

adminPlayerRoutes.patch('/:id', (c) => {
  return c.json({ error: 'Player update not implemented yet' }, 501)
})

adminPlayerRoutes.post('/:id/coins', (c) => {
  return c.json({ error: 'Coin grant not implemented yet' }, 501)
})
