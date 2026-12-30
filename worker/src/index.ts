// Main Cloudflare Worker entry mounting JSON API routes and R2 media streaming.
import { Hono } from 'hono'

import type { AppEnv } from './env.ts'

import { adminAssetRoutes, assetRoutes, mediaRoutes } from './routes/assets.ts'
import { authRoutes, familyAuthRoutes } from './routes/auth.ts'
import { adminPlayerRoutes, playerRoutes } from './routes/players.ts'
import { roomRoutes } from './routes/rooms.ts'
import { sessionRoutes } from './routes/sessions.ts'
import { adminSourcePhotoRoutes } from './routes/source-photos.ts'
import { adminStatsRoutes } from './routes/stats.ts'

export { GameRoomDO, RoomLobbyDO } from './durable-objects/game-room.ts'

export const app = new Hono<AppEnv>()

// Optional first-party analytics relay (umami-relay service binding); 404 when unconfigured.
app.post('/_e/api/send', (c) => {
  const websiteId = c.env.UMAMI_WEBSITE_ID?.trim()
  if (!websiteId || !c.env.ANALYTICS) return c.body(null, 404)
  const forwarded = new Request(c.req.raw)
  forwarded.headers.set('x-umami-relay-website', websiteId)
  return c.env.ANALYTICS.fetch(forwarded)
})

app.get('/api/health', (c) => {
  return c.json({ ok: true, service: 'gaspacho' })
})

app.route('/api/admin', authRoutes)
app.route('/api/admin/players', adminPlayerRoutes)
app.route('/api/admin/assets', adminAssetRoutes)
app.route('/api/admin/source-photos', adminSourcePhotoRoutes)
app.route('/api/admin/stats', adminStatsRoutes)
app.route('/api/family', familyAuthRoutes)
app.route('/api/players', playerRoutes)
app.route('/api/rooms', roomRoutes)
app.route('/api/sessions', sessionRoutes)
app.route('/api/assets', assetRoutes)
app.route('/media', mediaRoutes)

export default app
