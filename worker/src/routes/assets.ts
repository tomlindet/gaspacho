// Asset catalog API, R2 multipart upload, soft-delete, and immutable /media serving (Track C).
import {
  type Asset,
  assetCategorySchema,
  type AssetMeta,
  assetMetaSchema,
  ASSETS_PER_PAGE_MAX,
  assetUpdateInputSchema,
  SPRITE_DIM_PX_MAX,
  UPLOAD_BYTES_MAX
} from '@gaspacho/shared'
import { desc, eq, isNull, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'

import type { AppEnv } from '../env.ts'

import { assets, createDb, sourcePhotos } from '../db/index.ts'
import { isAdminAuthenticated, requireAdmin } from './auth.ts'

const CACHE_CONTROL_IMMUTABLE = 'public, max-age=31536000, immutable'
const CACHE_CONTROL_PRIVATE_IMMUTABLE = 'private, max-age=31536000, immutable'
const ASSET_NAME_MAX_LENGTH = 60
const MEDIA_PREFIX = '/media/'
const MEDIA_KEY_PATTERN = /^(raw|sprites|sheets|avatars)\/[a-zA-Z0-9_-]+\.(webp|png|jpg|jpeg)$/

const adminListQuerySchema = z.object({
  includeArchived: z.enum(['true', 'false']).optional()
})

const uploadFieldsSchema = z.object({
  name: z.string().trim().max(ASSET_NAME_MAX_LENGTH).optional(),
  category: assetCategorySchema,
  widthPx: z.coerce.number().int().min(1).max(SPRITE_DIM_PX_MAX),
  heightPx: z.coerce.number().int().min(1).max(SPRITE_DIM_PX_MAX),
  metaJson: z.string().optional(),
  sourcePhotoId: z.string().trim().min(1).max(128).optional()
})

type AssetRow = typeof assets.$inferSelect

export const assetRoutes = new Hono<AppEnv>()
export const adminAssetRoutes = new Hono<AppEnv>()
export const mediaRoutes = new Hono<AppEnv>()

assetRoutes.get('/', async (c) => {
  const db = createDb(c.env.DB)
  const rows = await db
    .select()
    .from(assets)
    .where(isNull(assets.deletedAt))
    .orderBy(desc(assets.createdAt))
    .limit(ASSETS_PER_PAGE_MAX)

  return c.json({ assets: rows.map(mapPublicAssetRow) })
})

adminAssetRoutes.use('*', requireAdmin)

adminAssetRoutes.get('/', async (c) => {
  const parsedQuery = adminListQuerySchema.safeParse({
    includeArchived: c.req.query('includeArchived')
  })
  if (!parsedQuery.success) {
    return c.json({ error: 'Invalid query parameters', code: 'INVALID_QUERY' }, 400)
  }

  const db = createDb(c.env.DB)
  const includeArchived = parsedQuery.data.includeArchived === 'true'
  const baseQuery = db.select().from(assets)
  const rows = await (includeArchived ? baseQuery : baseQuery.where(isNull(assets.deletedAt)))
    .orderBy(desc(assets.createdAt))
    .limit(ASSETS_PER_PAGE_MAX)

  return c.json({ assets: rows.map(mapPublicAssetRow) })
})

adminAssetRoutes.post('/', async (c) => {
  let formData: FormData
  try {
    formData = await c.req.formData()
  } catch {
    return c.json({ error: 'Invalid multipart form data', code: 'INVALID_FORM_DATA' }, 400)
  }

  const spriteEntry = formData.get('sprite')
  if (!(spriteEntry instanceof File) || spriteEntry.size === 0) {
    return c.json({ error: 'Sprite image file is required', code: 'MISSING_SPRITE' }, 400)
  }

  const rawEntry = formData.get('raw')
  let rawFile: File
  if (rawEntry === null) {
    // Reuse sprite bytes as the immutable raw backup when simple callers omit a separate photo.
    rawFile = spriteEntry
  } else if (rawEntry instanceof File && rawEntry.size > 0) {
    rawFile = rawEntry
  } else {
    return c.json({ error: 'Invalid raw image file', code: 'INVALID_RAW' }, 400)
  }

  if (spriteEntry.size > UPLOAD_BYTES_MAX || rawFile.size > UPLOAD_BYTES_MAX) {
    return c.json({ error: 'Uploaded file exceeds size limit', code: 'FILE_TOO_LARGE' }, 413)
  }

  const spriteExt = extensionForMime(spriteEntry.type)
  const rawExt = extensionForMime(rawFile.type)
  if (!spriteExt || !rawExt) {
    return c.json(
      { error: 'Unsupported image type (expected webp, png, or jpeg)', code: 'INVALID_MIME' },
      400
    )
  }

  const parsedFields = uploadFieldsSchema.safeParse({
    name: getOptionalTextField(formData, 'name'),
    category: getOptionalTextField(formData, 'category'),
    widthPx: getOptionalTextField(formData, 'widthPx'),
    heightPx: getOptionalTextField(formData, 'heightPx'),
    metaJson: getOptionalTextField(formData, 'metaJson'),
    sourcePhotoId: getOptionalTextField(formData, 'sourcePhotoId')
  })
  if (!parsedFields.success) {
    return c.json({ error: 'Invalid asset metadata fields', code: 'INVALID_FIELDS' }, 400)
  }

  const metaResult = parseStrictMetaJson(parsedFields.data.metaJson)
  if (metaResult === null) {
    return c.json({ error: 'Invalid metaJson payload', code: 'INVALID_META' }, 400)
  }

  const id = crypto.randomUUID()
  const rawR2Key = `raw/${id}.${rawExt}`
  const spriteR2Key = `sprites/${id}.${spriteExt}`
  const spriteBytes = await spriteEntry.arrayBuffer()
  const rawBytes = rawFile === spriteEntry ? spriteBytes : await rawFile.arrayBuffer()

  try {
    await c.env.MEDIA.put(rawR2Key, rawBytes, {
      httpMetadata: { contentType: rawFile.type }
    })
  } catch (error) {
    console.warn('Failed to store raw drawing in R2', { rawR2Key, error })
    return c.json({ error: 'Failed to store raw image', code: 'STORAGE_ERROR' }, 500)
  }

  try {
    await c.env.MEDIA.put(spriteR2Key, spriteBytes, {
      httpMetadata: { contentType: spriteEntry.type }
    })
  } catch (error) {
    console.warn('Failed to store sprite in R2', { spriteR2Key, error })
    await cleanupUploadedObjects(c.env.MEDIA, [rawR2Key])
    return c.json({ error: 'Failed to store sprite image', code: 'STORAGE_ERROR' }, 500)
  }

  const name =
    parsedFields.data.name && parsedFields.data.name.length > 0
      ? parsedFields.data.name
      : parsedFields.data.category
  const now = Date.now()
  const db = createDb(c.env.DB)

  try {
    const [inserted] = await db
      .insert(assets)
      .values({
        id,
        name,
        category: parsedFields.data.category,
        rawR2Key,
        spriteR2Key,
        widthPx: parsedFields.data.widthPx,
        heightPx: parsedFields.data.heightPx,
        metaJson: JSON.stringify(metaResult),
        createdAt: now,
        deletedAt: null
      })
      .returning()

    if (!inserted) {
      await cleanupUploadedObjects(c.env.MEDIA, [rawR2Key, spriteR2Key])
      return c.json({ error: 'Failed to create asset record', code: 'DB_ERROR' }, 500)
    }

    if (parsedFields.data.sourcePhotoId) {
      await db
        .update(sourcePhotos)
        .set({ elementsCount: sql`${sourcePhotos.elementsCount} + 1` })
        .where(eq(sourcePhotos.id, parsedFields.data.sourcePhotoId))
        .catch((error: unknown) => {
          console.warn('Failed to increment source photo elements count', {
            error,
            sourcePhotoId: parsedFields.data.sourcePhotoId
          })
        })
    }

    return c.json({ asset: mapAssetRow(inserted) }, 201)
  } catch (error) {
    console.warn('Failed to insert asset row into D1', { id, error })
    await cleanupUploadedObjects(c.env.MEDIA, [rawR2Key, spriteR2Key])
    return c.json({ error: 'Failed to save asset metadata', code: 'DB_ERROR' }, 500)
  }
})

adminAssetRoutes.get('/:id', async (c) => {
  const id = c.req.param('id').trim()
  if (id.length === 0) {
    return c.json({ error: 'Invalid asset id', code: 'INVALID_ID' }, 400)
  }

  const db = createDb(c.env.DB)
  const [existing] = await db.select().from(assets).where(eq(assets.id, id)).limit(1)
  if (!existing) {
    return c.json({ error: 'Asset not found', code: 'NOT_FOUND' }, 404)
  }

  return c.json({ asset: mapAssetRow(existing) })
})

adminAssetRoutes.put('/:id/sprite', async (c) => {
  const id = c.req.param('id').trim()
  if (id.length === 0) {
    return c.json({ error: 'Invalid asset id', code: 'INVALID_ID' }, 400)
  }

  let formData: FormData
  try {
    formData = await c.req.formData()
  } catch {
    return c.json({ error: 'Invalid multipart form data', code: 'INVALID_FORM_DATA' }, 400)
  }

  const spriteEntry = formData.get('sprite')
  if (!(spriteEntry instanceof File) || spriteEntry.size === 0) {
    return c.json({ error: 'Sprite image file is required', code: 'MISSING_SPRITE' }, 400)
  }

  if (spriteEntry.size > UPLOAD_BYTES_MAX) {
    return c.json({ error: 'Uploaded file exceeds size limit', code: 'FILE_TOO_LARGE' }, 413)
  }

  const spriteExt = extensionForMime(spriteEntry.type)
  if (!spriteExt) {
    return c.json(
      { error: 'Unsupported image type (expected webp, png, or jpeg)', code: 'INVALID_MIME' },
      400
    )
  }

  const rawEntry = formData.get('raw')
  let rawFile: File | null = null
  let rawExt: string | null = null
  if (rawEntry !== null) {
    if (!(rawEntry instanceof File) || rawEntry.size === 0) {
      return c.json({ error: 'Invalid raw image file', code: 'INVALID_RAW' }, 400)
    }
    if (rawEntry.size > UPLOAD_BYTES_MAX) {
      return c.json({ error: 'Uploaded file exceeds size limit', code: 'FILE_TOO_LARGE' }, 413)
    }
    rawExt = extensionForMime(rawEntry.type)
    if (!rawExt) {
      return c.json(
        { error: 'Unsupported image type (expected webp, png, or jpeg)', code: 'INVALID_MIME' },
        400
      )
    }
    rawFile = rawEntry
  }

  const parsedDimensions = z
    .object({
      name: z.string().trim().max(ASSET_NAME_MAX_LENGTH).optional(),
      category: assetCategorySchema.optional(),
      widthPx: z.coerce.number().int().min(1).max(SPRITE_DIM_PX_MAX),
      heightPx: z.coerce.number().int().min(1).max(SPRITE_DIM_PX_MAX),
      metaJson: z.string().optional()
    })
    .safeParse({
      name: getOptionalTextField(formData, 'name'),
      category: getOptionalTextField(formData, 'category'),
      widthPx: getOptionalTextField(formData, 'widthPx'),
      heightPx: getOptionalTextField(formData, 'heightPx'),
      metaJson: getOptionalTextField(formData, 'metaJson')
    })
  if (!parsedDimensions.success) {
    return c.json({ error: 'Invalid sprite metadata fields', code: 'INVALID_FIELDS' }, 400)
  }

  const parsedMeta =
    parsedDimensions.data.metaJson === undefined
      ? undefined
      : parseStrictMetaJson(parsedDimensions.data.metaJson)
  if (parsedMeta === null) {
    return c.json({ error: 'Invalid metaJson payload', code: 'INVALID_META' }, 400)
  }

  const db = createDb(c.env.DB)
  const [existing] = await db.select().from(assets).where(eq(assets.id, id)).limit(1)
  if (!existing) {
    return c.json({ error: 'Asset not found', code: 'NOT_FOUND' }, 404)
  }

  // Write to new versioned keys so immutable browser caches pick up the updated sprite (and
  // optional rotated raw backup) immediately, while leaving previous R2 backups untouched.
  const versionToken = crypto.randomUUID().slice(0, 8)
  const nextSpriteR2Key = `sprites/${id}-${versionToken}.${spriteExt}`
  const nextRawR2Key = rawFile && rawExt ? `raw/${id}-${versionToken}.${rawExt}` : null
  const uploadedKeys: string[] = []
  const spriteBytes = await spriteEntry.arrayBuffer()

  try {
    await c.env.MEDIA.put(nextSpriteR2Key, spriteBytes, {
      httpMetadata: { contentType: spriteEntry.type }
    })
    uploadedKeys.push(nextSpriteR2Key)

    if (rawFile && nextRawR2Key) {
      const rawBytes = await rawFile.arrayBuffer()
      await c.env.MEDIA.put(nextRawR2Key, rawBytes, {
        httpMetadata: { contentType: rawFile.type }
      })
      uploadedKeys.push(nextRawR2Key)
    }
  } catch (error) {
    console.warn('Failed to store updated sprite in R2', { nextSpriteR2Key, error })
    await cleanupUploadedObjects(c.env.MEDIA, uploadedKeys)
    return c.json({ error: 'Failed to store sprite image', code: 'STORAGE_ERROR' }, 500)
  }

  const nextName =
    parsedDimensions.data.name && parsedDimensions.data.name.length > 0
      ? parsedDimensions.data.name
      : existing.name

  try {
    const [updated] = await db
      .update(assets)
      .set({
        name: nextName,
        category: parsedDimensions.data.category ?? existing.category,
        rawR2Key: nextRawR2Key ?? existing.rawR2Key,
        spriteR2Key: nextSpriteR2Key,
        widthPx: parsedDimensions.data.widthPx,
        heightPx: parsedDimensions.data.heightPx,
        metaJson: parsedMeta === undefined ? existing.metaJson : JSON.stringify(parsedMeta)
      })
      .where(eq(assets.id, id))
      .returning()

    if (!updated) {
      await cleanupUploadedObjects(c.env.MEDIA, uploadedKeys)
      return c.json({ error: 'Asset not found', code: 'NOT_FOUND' }, 404)
    }

    return c.json({ asset: mapAssetRow(updated) }, 200)
  } catch (error) {
    console.warn('Failed to update sprite metadata in D1', { id, error })
    await cleanupUploadedObjects(c.env.MEDIA, uploadedKeys)
    return c.json({ error: 'Failed to save updated sprite', code: 'DB_ERROR' }, 500)
  }
})

adminAssetRoutes.patch('/:id', async (c) => {
  const id = c.req.param('id').trim()
  if (id.length === 0) {
    return c.json({ error: 'Invalid asset id', code: 'INVALID_ID' }, 400)
  }

  let body: unknown
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: 'Invalid JSON body', code: 'INVALID_JSON' }, 400)
  }

  const parsed = assetUpdateInputSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ error: 'Invalid asset update payload', code: 'INVALID_UPDATE' }, 400)
  }

  const db = createDb(c.env.DB)
  const [existing] = await db.select().from(assets).where(eq(assets.id, id)).limit(1)
  if (!existing) {
    return c.json({ error: 'Asset not found', code: 'NOT_FOUND' }, 404)
  }

  const nextMeta = parsed.data.meta ?? parseLegacyMetaJson(existing.metaJson)
  const nextDeletedAt =
    parsed.data.archived === undefined
      ? existing.deletedAt
      : parsed.data.archived
        ? Date.now()
        : null

  // Soft-delete only updates deletedAt in D1; R2 drawings are never deleted.
  const [updated] = await db
    .update(assets)
    .set({
      name: parsed.data.name ?? existing.name,
      category: parsed.data.category ?? existing.category,
      metaJson: JSON.stringify(nextMeta),
      deletedAt: nextDeletedAt
    })
    .where(eq(assets.id, id))
    .returning()

  if (!updated) {
    return c.json({ error: 'Asset not found', code: 'NOT_FOUND' }, 404)
  }

  return c.json({ asset: mapAssetRow(updated) })
})

mediaRoutes.get('/*', async (c) => {
  const key = extractMediaKey(c.req.path)
  if (!key || !MEDIA_KEY_PATTERN.test(key)) {
    return c.json({ error: 'Invalid media key', code: 'INVALID_KEY' }, 400)
  }

  const isPrivateMedia = key.startsWith('raw/') || key.startsWith('sheets/')
  if (isPrivateMedia && !(await isAdminAuthenticated(c))) {
    return c.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, 401)
  }

  const object = await c.env.MEDIA.get(key)
  if (!object) {
    return c.json({ error: 'Media not found', code: 'NOT_FOUND' }, 404)
  }

  const headers = new Headers()
  headers.set('content-type', object.httpMetadata?.contentType ?? 'application/octet-stream')
  headers.set(
    'cache-control',
    isPrivateMedia ? CACHE_CONTROL_PRIVATE_IMMUTABLE : CACHE_CONTROL_IMMUTABLE
  )
  if (isPrivateMedia) {
    headers.set('vary', 'Cookie')
  }
  const etag = object.httpEtag || object.etag
  if (etag) {
    headers.set('etag', etag)
  }

  return new Response(object.body, { headers, status: 200 })
})

function mapPublicAssetRow(row: AssetRow): Asset {
  const parsedCategory = assetCategorySchema.safeParse(row.category)
  return {
    id: row.id,
    name: row.name,
    category: parsedCategory.success ? parsedCategory.data : 'decor',
    spriteUrl: `${MEDIA_PREFIX}${row.spriteR2Key}`,
    widthPx: row.widthPx,
    heightPx: row.heightPx,
    meta: parseLegacyMetaJson(row.metaJson),
    createdAt: row.createdAt,
    deletedAt: row.deletedAt
  }
}

function mapAssetRow(row: AssetRow): Asset {
  return {
    ...mapPublicAssetRow(row),
    rawUrl: `${MEDIA_PREFIX}${row.rawR2Key}`
  }
}

function parseLegacyMetaJson(rawMeta: string): AssetMeta {
  try {
    const decoded: unknown = JSON.parse(rawMeta)
    const parsed = assetMetaSchema.safeParse(decoded)
    return parsed.success ? parsed.data : {}
  } catch {
    return {}
  }
}

function parseStrictMetaJson(rawMeta: string | undefined): AssetMeta | null {
  if (rawMeta === undefined || rawMeta.trim().length === 0) {
    return {}
  }
  try {
    const decoded: unknown = JSON.parse(rawMeta)
    const parsed = assetMetaSchema.safeParse(decoded)
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function extensionForMime(mimeType: string): string | null {
  switch (mimeType) {
    case 'image/webp':
      return 'webp'
    case 'image/png':
      return 'png'
    case 'image/jpeg':
      return 'jpg'
    default:
      return null
  }
}

function getOptionalTextField(formData: FormData, key: string): string | undefined {
  const entry = formData.get(key)
  return typeof entry === 'string' ? entry : undefined
}

function extractMediaKey(requestPath: string): string | null {
  if (!requestPath.startsWith(MEDIA_PREFIX)) {
    return null
  }
  return requestPath.slice(MEDIA_PREFIX.length)
}

async function cleanupUploadedObjects(bucket: R2Bucket, keys: string[]): Promise<void> {
  // Only invoked to remove orphans created during a failed upload request.
  await Promise.all(
    keys.map(async (key) => {
      try {
        await bucket.delete(key)
      } catch (error) {
        console.warn('Failed to roll back R2 object after upload error', { key, error })
      }
    })
  )
}
