// Admin routes for batch-uploaded drawing sheet photos stored safely in R2 under sheets/*.
import {
  SOURCE_PHOTO_DIM_PX_MAX,
  SOURCE_PHOTOS_PER_PAGE_MAX,
  type SourcePhoto,
  sourcePhotoUpdateInputSchema,
  UPLOAD_BYTES_MAX
} from '@gaspacho/shared'
import { desc, eq, isNull } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'

import type { AppEnv } from '../env.ts'

import { createDb, sourcePhotos } from '../db/index.ts'
import { requireAdmin } from './auth.ts'

const MEDIA_PREFIX = '/media/'
const PHOTO_LABEL_MAX_LENGTH = 80

const listQuerySchema = z.object({
  includeArchived: z.enum(['true', 'false']).optional()
})

const uploadFieldsSchema = z.object({
  label: z.string().trim().max(PHOTO_LABEL_MAX_LENGTH).optional(),
  widthPx: z.coerce.number().int().min(1).max(SOURCE_PHOTO_DIM_PX_MAX),
  heightPx: z.coerce.number().int().min(1).max(SOURCE_PHOTO_DIM_PX_MAX)
})

type SourcePhotoRow = typeof sourcePhotos.$inferSelect

export const adminSourcePhotoRoutes = new Hono<AppEnv>()

adminSourcePhotoRoutes.use('*', requireAdmin)

adminSourcePhotoRoutes.get('/', async (c) => {
  const parsedQuery = listQuerySchema.safeParse({
    includeArchived: c.req.query('includeArchived')
  })
  if (!parsedQuery.success) {
    return c.json({ error: 'Invalid query parameters', code: 'INVALID_QUERY' }, 400)
  }

  const db = createDb(c.env.DB)
  const includeArchived = parsedQuery.data.includeArchived === 'true'
  const baseQuery = db.select().from(sourcePhotos)
  const rows = await (
    includeArchived ? baseQuery : baseQuery.where(isNull(sourcePhotos.archivedAt))
  )
    .orderBy(desc(sourcePhotos.createdAt))
    .limit(SOURCE_PHOTOS_PER_PAGE_MAX)

  return c.json({ photos: rows.map(mapSourcePhotoRow) })
})

adminSourcePhotoRoutes.post('/', async (c) => {
  let formData: FormData
  try {
    formData = await c.req.formData()
  } catch {
    return c.json({ error: 'Invalid multipart form data', code: 'INVALID_FORM_DATA' }, 400)
  }

  const photoEntry = formData.get('photo')
  if (!(photoEntry instanceof File) || photoEntry.size === 0) {
    return c.json({ error: 'Photo image file is required', code: 'MISSING_PHOTO' }, 400)
  }

  if (photoEntry.size > UPLOAD_BYTES_MAX) {
    return c.json({ error: 'Uploaded photo exceeds size limit', code: 'FILE_TOO_LARGE' }, 413)
  }

  const ext = extensionForMime(photoEntry.type)
  if (!ext) {
    return c.json(
      { error: 'Unsupported image type (expected webp, png, or jpeg)', code: 'INVALID_MIME' },
      400
    )
  }

  const parsedFields = uploadFieldsSchema.safeParse({
    heightPx: getOptionalTextField(formData, 'heightPx'),
    label: getOptionalTextField(formData, 'label'),
    widthPx: getOptionalTextField(formData, 'widthPx')
  })
  if (!parsedFields.success) {
    return c.json({ error: 'Invalid photo metadata fields', code: 'INVALID_FIELDS' }, 400)
  }

  const id = crypto.randomUUID()
  const r2Key = `sheets/${id}.${ext}`
  const bytes = await photoEntry.arrayBuffer()

  try {
    await c.env.MEDIA.put(r2Key, bytes, {
      httpMetadata: { contentType: photoEntry.type }
    })
  } catch (error) {
    console.warn('Failed to store source photo in R2', { error, r2Key })
    return c.json({ error: 'Failed to store source photo', code: 'STORAGE_ERROR' }, 500)
  }

  const fallbackLabel = photoEntry.name.trim().slice(0, PHOTO_LABEL_MAX_LENGTH) || 'Photo'
  const label =
    parsedFields.data.label && parsedFields.data.label.length > 0
      ? parsedFields.data.label
      : fallbackLabel
  const now = Date.now()
  const db = createDb(c.env.DB)

  try {
    const [inserted] = await db
      .insert(sourcePhotos)
      .values({
        archivedAt: null,
        createdAt: now,
        elementsCount: 0,
        heightPx: parsedFields.data.heightPx,
        id,
        label,
        r2Key,
        widthPx: parsedFields.data.widthPx
      })
      .returning()

    if (!inserted) {
      await cleanupUploadedObject(c.env.MEDIA, r2Key)
      return c.json({ error: 'Failed to create source photo record', code: 'DB_ERROR' }, 500)
    }

    return c.json({ photo: mapSourcePhotoRow(inserted) }, 201)
  } catch (error) {
    console.warn('Failed to insert source photo row into D1', { error, id })
    await cleanupUploadedObject(c.env.MEDIA, r2Key)
    return c.json({ error: 'Failed to save source photo metadata', code: 'DB_ERROR' }, 500)
  }
})

adminSourcePhotoRoutes.patch('/:id', async (c) => {
  const id = c.req.param('id').trim()
  if (id.length === 0) {
    return c.json({ error: 'Invalid source photo id', code: 'INVALID_ID' }, 400)
  }

  let body: unknown
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: 'Invalid JSON body', code: 'INVALID_JSON' }, 400)
  }

  const parsed = sourcePhotoUpdateInputSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ error: 'Invalid update payload', code: 'INVALID_UPDATE' }, 400)
  }

  const db = createDb(c.env.DB)
  const [existing] = await db.select().from(sourcePhotos).where(eq(sourcePhotos.id, id)).limit(1)
  if (!existing) {
    return c.json({ error: 'Source photo not found', code: 'NOT_FOUND' }, 404)
  }

  const nextArchivedAt =
    parsed.data.archived === undefined
      ? existing.archivedAt
      : parsed.data.archived
        ? Date.now()
        : null

  // Soft-archive only updates archivedAt in D1; R2 photos are never deleted.
  const [updated] = await db
    .update(sourcePhotos)
    .set({
      archivedAt: nextArchivedAt,
      label: parsed.data.label ?? existing.label
    })
    .where(eq(sourcePhotos.id, id))
    .returning()

  if (!updated) {
    return c.json({ error: 'Source photo not found', code: 'NOT_FOUND' }, 404)
  }

  return c.json({ photo: mapSourcePhotoRow(updated) })
})

adminSourcePhotoRoutes.put('/:id/image', async (c) => {
  const id = c.req.param('id').trim()
  if (id.length === 0) {
    return c.json({ error: 'Invalid source photo id', code: 'INVALID_ID' }, 400)
  }

  let formData: FormData
  try {
    formData = await c.req.formData()
  } catch {
    return c.json({ error: 'Invalid multipart form data', code: 'INVALID_FORM_DATA' }, 400)
  }

  const photoEntry = formData.get('photo')
  if (!(photoEntry instanceof File) || photoEntry.size === 0) {
    return c.json({ error: 'Photo image file is required', code: 'MISSING_PHOTO' }, 400)
  }

  if (photoEntry.size > UPLOAD_BYTES_MAX) {
    return c.json({ error: 'Uploaded photo exceeds size limit', code: 'FILE_TOO_LARGE' }, 413)
  }

  const ext = extensionForMime(photoEntry.type)
  if (!ext) {
    return c.json(
      { error: 'Unsupported image type (expected webp, png, or jpeg)', code: 'INVALID_MIME' },
      400
    )
  }

  const parsedFields = uploadFieldsSchema.safeParse({
    heightPx: getOptionalTextField(formData, 'heightPx'),
    widthPx: getOptionalTextField(formData, 'widthPx')
  })
  if (!parsedFields.success) {
    return c.json({ error: 'Invalid photo metadata fields', code: 'INVALID_FIELDS' }, 400)
  }

  const db = createDb(c.env.DB)
  const [existing] = await db.select().from(sourcePhotos).where(eq(sourcePhotos.id, id)).limit(1)
  if (!existing) {
    return c.json({ error: 'Source photo not found', code: 'NOT_FOUND' }, 404)
  }

  // Write to a new versioned key so immutable browser caches update immediately while keeping the
  // original uploaded sheet photo untouched in R2.
  const versionToken = crypto.randomUUID().slice(0, 8)
  const nextR2Key = `sheets/${id}-${versionToken}.${ext}`
  const bytes = await photoEntry.arrayBuffer()

  try {
    await c.env.MEDIA.put(nextR2Key, bytes, {
      httpMetadata: { contentType: photoEntry.type }
    })
  } catch (error) {
    console.warn('Failed to store rotated source photo in R2', { error, nextR2Key })
    return c.json({ error: 'Failed to store source photo', code: 'STORAGE_ERROR' }, 500)
  }

  try {
    const [updated] = await db
      .update(sourcePhotos)
      .set({
        heightPx: parsedFields.data.heightPx,
        r2Key: nextR2Key,
        widthPx: parsedFields.data.widthPx
      })
      .where(eq(sourcePhotos.id, id))
      .returning()

    if (!updated) {
      await cleanupUploadedObject(c.env.MEDIA, nextR2Key)
      return c.json({ error: 'Source photo not found', code: 'NOT_FOUND' }, 404)
    }

    return c.json({ photo: mapSourcePhotoRow(updated) }, 200)
  } catch (error) {
    console.warn('Failed to update rotated source photo in D1', { error, id })
    await cleanupUploadedObject(c.env.MEDIA, nextR2Key)
    return c.json({ error: 'Failed to save rotated source photo', code: 'DB_ERROR' }, 500)
  }
})

function mapSourcePhotoRow(row: SourcePhotoRow): SourcePhoto {
  return {
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    elementsCount: row.elementsCount,
    heightPx: row.heightPx,
    id: row.id,
    label: row.label,
    url: `${MEDIA_PREFIX}${row.r2Key}`,
    widthPx: row.widthPx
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

async function cleanupUploadedObject(bucket: R2Bucket, key: string): Promise<void> {
  try {
    await bucket.delete(key)
  } catch (error) {
    console.warn('Failed to roll back R2 source photo after error', { error, key })
  }
}
