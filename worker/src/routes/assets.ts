// Asset catalog API, R2 multipart upload, soft-delete, and immutable /media serving (Track C).
import { Hono } from 'hono'

import type { AppEnv } from '../env.ts'

import { requireAdmin } from './auth.ts'

export const assetRoutes = new Hono<AppEnv>()
export const adminAssetRoutes = new Hono<AppEnv>()
export const mediaRoutes = new Hono<AppEnv>()

assetRoutes.get('/', (c) => {
  return c.json({ assets: [] })
})

adminAssetRoutes.use('*', requireAdmin)

adminAssetRoutes.get('/', (c) => {
  return c.json({ assets: [] })
})

adminAssetRoutes.post('/', (c) => {
  return c.json({ error: 'Asset upload not implemented yet' }, 501)
})

adminAssetRoutes.patch('/:id', (c) => {
  return c.json({ error: 'Asset update not implemented yet' }, 501)
})

mediaRoutes.get('/*', (c) => {
  return c.json({ error: 'Media serving not implemented yet' }, 501)
})
