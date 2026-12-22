// Tests for asset upload, R2 backup persistence, soft-delete, and /media streaming.
import {
  type Asset,
  assetSchema,
  playerSchema,
  sourcePhotoSchema,
  UPLOAD_BYTES_MAX
} from '@gaspacho/shared'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import type { WorkerBindings } from '../src/env.ts'

import { app } from '../src/index.ts'

const MIGRATIONS_DIR = resolve(import.meta.dirname, '../migrations')
const MIGRATION_FILES = readdirSync(MIGRATIONS_DIR)
  .filter((name) => name.endsWith('.sql'))
  .sort()
  .map((name) => readFileSync(resolve(MIGRATIONS_DIR, name), 'utf8'))

const assetResponseSchema = z.object({ asset: assetSchema })
const assetsResponseSchema = z.object({ assets: z.array(assetSchema) })
const sourcePhotoResponseSchema = z.object({ photo: sourcePhotoSchema })
const sourcePhotosResponseSchema = z.object({ photos: z.array(sourcePhotoSchema) })

type StoredR2Object = {
  bytes: Uint8Array
  contentType: string
  httpEtag: string
}

type TestEnv = {
  bindings: WorkerBindings
  sqlite: DatabaseSync
  r2Objects: Map<string, StoredR2Object>
}

const TEST_ADMIN_PASSCODE = 'gaspacho-test-pin'

function createTestEnv(): TestEnv {
  const sqlite = new DatabaseSync(':memory:')
  for (const sql of MIGRATION_FILES) {
    for (const statement of sql.split('--> statement-breakpoint')) {
      const trimmed = statement.trim()
      if (trimmed.length > 0) {
        sqlite.exec(trimmed)
      }
    }
  }

  const r2Objects = new Map<string, StoredR2Object>()
  const db = createD1Shim(sqlite)
  const media = createR2Mock(r2Objects)

  return {
    bindings: { ADMIN_PASSCODE: TEST_ADMIN_PASSCODE, DB: db, MEDIA: media },
    sqlite,
    r2Objects
  }
}

async function loginAsAdmin(env: TestEnv): Promise<string> {
  const response = await app.request(
    '/api/admin/login',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passcode: TEST_ADMIN_PASSCODE })
    },
    env.bindings
  )
  expect(response.status).toBe(200)
  const setCookie = response.headers.get('set-cookie')
  expect(setCookie).toBeTruthy()
  return (setCookie ?? '').split(';')[0] ?? ''
}

function createD1Shim(sqlite: DatabaseSync): D1Database {
  const makeStatement = (sql: string, params: SQLInputValue[] = []): D1PreparedStatement => {
    const stmt = {
      bind(...values: unknown[]) {
        return makeStatement(sql, values as SQLInputValue[])
      },
      all() {
        const rows = sqlite.prepare(sql).all(...params)
        return Promise.resolve({
          results: rows,
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: rows.length,
            rows_written: 0,
            last_row_id: 0,
            changed_db: false,
            changes: 0
          }
        })
      },
      first(colName?: string) {
        const row = sqlite.prepare(sql).get(...params) as Record<string, unknown> | undefined
        if (!row) {
          return Promise.resolve(null)
        }
        return Promise.resolve(colName ? row[colName] : row)
      },
      run() {
        const result = sqlite.prepare(sql).run(...params)
        return Promise.resolve({
          results: [],
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: 0,
            rows_written: Number(result.changes),
            last_row_id: Number(result.lastInsertRowid),
            changed_db: Number(result.changes) > 0,
            changes: Number(result.changes)
          }
        })
      },
      raw(options?: { columnNames?: boolean }) {
        const prepared = sqlite.prepare(sql)
        const rows = prepared.all(...params) as Record<string, unknown>[]
        const values = rows.map((row) => Object.values(row))
        if (options?.columnNames) {
          const names = prepared.columns().map((column) => column.name)
          return Promise.resolve([names, ...values])
        }
        return Promise.resolve(values)
      }
    }
    return stmt as unknown as D1PreparedStatement
  }

  return {
    prepare(sql: string) {
      return makeStatement(sql)
    },
    exec(sql: string) {
      sqlite.exec(sql)
      return Promise.resolve({ count: 1, duration: 0 })
    },
    batch(statements: D1PreparedStatement[]) {
      return Promise.all(statements.map((statement) => statement.all()))
    },
    dump() {
      return Promise.reject(new Error('Not implemented in test shim'))
    },
    withSession() {
      throw new Error('Not implemented in test shim')
    }
  } as unknown as D1Database
}

function createR2Mock(store: Map<string, StoredR2Object>): R2Bucket {
  return {
    put(key: string, value: ArrayBuffer | ArrayBufferView | string, options?: R2PutOptions) {
      const bytes =
        value instanceof ArrayBuffer
          ? new Uint8Array(value.slice(0))
          : ArrayBuffer.isView(value)
            ? new Uint8Array(
                value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength)
              )
            : new TextEncoder().encode(value)
      const contentType =
        options?.httpMetadata && !(options.httpMetadata instanceof Headers)
          ? (options.httpMetadata.contentType ?? 'application/octet-stream')
          : 'application/octet-stream'
      const httpEtag = `"etag-${key}"`
      store.set(key, { bytes, contentType, httpEtag })
      return Promise.resolve({
        key,
        size: bytes.byteLength,
        etag: httpEtag,
        httpEtag
      } as unknown as R2Object)
    },
    get(key: string) {
      const entry = store.get(key)
      if (!entry) {
        return Promise.resolve(null)
      }
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(entry.bytes)
          controller.close()
        }
      })
      return Promise.resolve({
        key,
        body,
        size: entry.bytes.byteLength,
        etag: entry.httpEtag,
        httpEtag: entry.httpEtag,
        httpMetadata: { contentType: entry.contentType }
      } as unknown as R2ObjectBody)
    },
    delete(keys: string | string[]) {
      const list = Array.isArray(keys) ? keys : [keys]
      for (const key of list) {
        store.delete(key)
      }
      return Promise.resolve()
    }
  } as unknown as R2Bucket
}

function buildUploadForm(options?: {
  sprite?: File
  raw?: File
  name?: string
  category?: string
  widthPx?: string
  heightPx?: string
  metaJson?: string
}): FormData {
  const formData = new FormData()
  formData.set(
    'sprite',
    options?.sprite ??
      new File([new Uint8Array([1, 2, 3, 4])], 'sprite.webp', { type: 'image/webp' })
  )
  if (options?.raw) {
    formData.set('raw', options.raw)
  }
  if (options?.name !== undefined) {
    formData.set('name', options.name)
  }
  formData.set('category', options?.category ?? 'character')
  formData.set('widthPx', options?.widthPx ?? '128')
  formData.set('heightPx', options?.heightPx ?? '160')
  if (options?.metaJson !== undefined) {
    formData.set('metaJson', options.metaJson)
  }
  return formData
}

async function uploadSampleAsset(
  env: TestEnv,
  adminCookie: string,
  overrides?: Parameters<typeof buildUploadForm>[0]
): Promise<Asset> {
  const response = await app.request(
    '/api/admin/assets',
    {
      method: 'POST',
      headers: { cookie: adminCookie },
      body: buildUploadForm({
        name: '  Super Dragon  ',
        category: 'enemy',
        raw: new File([new Uint8Array([9, 8, 7])], 'raw.jpg', { type: 'image/jpeg' }),
        metaJson: JSON.stringify({ enemyHp: 4 }),
        ...overrides
      })
    },
    env.bindings
  )
  expect(response.status).toBe(201)
  const parsed = assetResponseSchema.parse(await response.json())
  return parsed.asset
}

describe('asset routes', () => {
  it('rejects unauthenticated requests to /api/admin/assets with 401', async () => {
    const env = createTestEnv()
    const listRes = await app.request('/api/admin/assets', undefined, env.bindings)
    expect(listRes.status).toBe(401)

    const uploadRes = await app.request(
      '/api/admin/assets',
      { method: 'POST', body: buildUploadForm() },
      env.bindings
    )
    expect(uploadRes.status).toBe(401)
  })

  it('uploads raw and sprite to R2, persists row in D1, and returns valid Asset', async () => {
    const env = createTestEnv()
    const adminCookie = await loginAsAdmin(env)
    const asset = await uploadSampleAsset(env, adminCookie)

    expect(asset.name).toBe('Super Dragon')
    expect(asset.category).toBe('enemy')
    expect(asset.widthPx).toBe(128)
    expect(asset.heightPx).toBe(160)
    expect(asset.meta).toEqual({ enemyHp: 4 })
    expect(asset.deletedAt).toBeNull()
    expect(asset.spriteUrl).toBe(`/media/sprites/${asset.id}.webp`)
    expect(asset.rawUrl).toBe(`/media/raw/${asset.id}.jpg`)

    expect(env.r2Objects.has(`sprites/${asset.id}.webp`)).toBe(true)
    expect(env.r2Objects.has(`raw/${asset.id}.jpg`)).toBe(true)
    expect(env.r2Objects.get(`sprites/${asset.id}.webp`)?.contentType).toBe('image/webp')
    expect(env.r2Objects.get(`raw/${asset.id}.jpg`)?.contentType).toBe('image/jpeg')

    const row = env.sqlite
      .prepare('SELECT id, name, category FROM assets WHERE id = ?')
      .get(asset.id) as { id: string; name: string; category: string } | undefined
    expect(row).toEqual({ id: asset.id, name: 'Super Dragon', category: 'enemy' })
  })

  it('reuses sprite bytes as raw backup when raw file is omitted', async () => {
    const env = createTestEnv()
    const adminCookie = await loginAsAdmin(env)
    const response = await app.request(
      '/api/admin/assets',
      {
        method: 'POST',
        headers: { cookie: adminCookie },
        body: buildUploadForm({
          category: 'food',
          metaJson: JSON.stringify({ foodEffect: 'giant' })
        })
      },
      env.bindings
    )

    expect(response.status).toBe(201)
    const { asset } = assetResponseSchema.parse(await response.json())
    expect(asset.name).toBe('food')
    expect(asset.rawUrl).toBe(`/media/raw/${asset.id}.webp`)
    expect(env.r2Objects.has(`raw/${asset.id}.webp`)).toBe(true)
  })

  it('rejects oversized uploads with 413', async () => {
    const env = createTestEnv()
    const adminCookie = await loginAsAdmin(env)
    const oversized = new File([new Uint8Array(UPLOAD_BYTES_MAX + 1)], 'huge.png', {
      type: 'image/png'
    })

    const response = await app.request(
      '/api/admin/assets',
      {
        method: 'POST',
        headers: { cookie: adminCookie },
        body: buildUploadForm({ sprite: oversized })
      },
      env.bindings
    )

    expect(response.status).toBe(413)
    expect(env.r2Objects.size).toBe(0)
  })

  it('rejects invalid MIME types with 400', async () => {
    const env = createTestEnv()
    const adminCookie = await loginAsAdmin(env)
    const svg = new File(['<svg></svg>'], 'bad.svg', { type: 'image/svg+xml' })

    const response = await app.request(
      '/api/admin/assets',
      {
        method: 'POST',
        headers: { cookie: adminCookie },
        body: buildUploadForm({ sprite: svg })
      },
      env.bindings
    )

    expect(response.status).toBe(400)
    expect(env.r2Objects.size).toBe(0)
  })

  it('rejects invalid metaJson with 400', async () => {
    const env = createTestEnv()
    const adminCookie = await loginAsAdmin(env)
    const response = await app.request(
      '/api/admin/assets',
      {
        method: 'POST',
        headers: { cookie: adminCookie },
        body: buildUploadForm({ metaJson: JSON.stringify({ enemyHp: 999 }) })
      },
      env.bindings
    )

    expect(response.status).toBe(400)
    expect(env.r2Objects.size).toBe(0)
  })

  it('soft-deletes without removing R2 objects, hides from public list, and restores cleanly', async () => {
    const env = createTestEnv()
    const adminCookie = await loginAsAdmin(env)
    const asset = await uploadSampleAsset(env, adminCookie)
    const spriteKey = `sprites/${asset.id}.webp`
    const rawKey = `raw/${asset.id}.jpg`

    const archiveResponse = await app.request(
      `/api/admin/assets/${asset.id}`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: adminCookie },
        body: JSON.stringify({ archived: true, meta: { solid: true } })
      },
      env.bindings
    )
    expect(archiveResponse.status).toBe(200)
    const archived = assetResponseSchema.parse(await archiveResponse.json()).asset
    expect(archived.deletedAt).not.toBeNull()
    expect(archived.meta).toEqual({ solid: true })

    // R2 drawings must stay intact after archiving.
    expect(env.r2Objects.has(spriteKey)).toBe(true)
    expect(env.r2Objects.has(rawKey)).toBe(true)

    const publicAfterArchive = assetsResponseSchema.parse(
      await (await app.request('/api/assets', undefined, env.bindings)).json()
    )
    expect(publicAfterArchive.assets).toHaveLength(0)

    const adminDefault = assetsResponseSchema.parse(
      await (
        await app.request('/api/admin/assets', { headers: { cookie: adminCookie } }, env.bindings)
      ).json()
    )
    expect(adminDefault.assets).toHaveLength(0)

    const adminWithArchived = assetsResponseSchema.parse(
      await (
        await app.request(
          '/api/admin/assets?includeArchived=true',
          { headers: { cookie: adminCookie } },
          env.bindings
        )
      ).json()
    )
    expect(adminWithArchived.assets).toHaveLength(1)
    expect(adminWithArchived.assets[0]?.id).toBe(asset.id)

    const restoreResponse = await app.request(
      `/api/admin/assets/${asset.id}`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: adminCookie },
        body: JSON.stringify({ archived: false, name: 'Friendly Dragon' })
      },
      env.bindings
    )
    expect(restoreResponse.status).toBe(200)
    const restored = assetResponseSchema.parse(await restoreResponse.json()).asset
    expect(restored.deletedAt).toBeNull()
    expect(restored.name).toBe('Friendly Dragon')

    const publicAfterRestore = assetsResponseSchema.parse(
      await (await app.request('/api/assets', undefined, env.bindings)).json()
    )
    expect(publicAfterRestore.assets).toHaveLength(1)
  })

  it('returns 404 when patching a missing asset', async () => {
    const env = createTestEnv()
    const adminCookie = await loginAsAdmin(env)
    const response = await app.request(
      '/api/admin/assets/missing-id',
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: adminCookie },
        body: JSON.stringify({ archived: true })
      },
      env.bindings
    )

    expect(response.status).toBe(404)
  })

  it('falls back to empty meta when D1 contains malformed legacy metaJson', async () => {
    const env = createTestEnv()
    env.sqlite
      .prepare(
        `INSERT INTO assets (id, name, category, raw_r2_key, sprite_r2_key, width_px, height_px, meta_json, created_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        'legacy-1',
        'Old Tree',
        'decor',
        'raw/legacy-1.png',
        'sprites/legacy-1.png',
        64,
        64,
        '{broken-json',
        1000,
        null
      )

    const response = await app.request('/api/assets', undefined, env.bindings)
    expect(response.status).toBe(200)
    const { assets } = assetsResponseSchema.parse(await response.json())
    expect(assets).toHaveLength(1)
    expect(assets[0]?.meta).toEqual({})
  })

  it('streams R2 media with immutable cache headers and rejects traversal/missing keys', async () => {
    const env = createTestEnv()
    const adminCookie = await loginAsAdmin(env)
    const asset = await uploadSampleAsset(env, adminCookie)

    const mediaResponse = await app.request(asset.spriteUrl, undefined, env.bindings)
    expect(mediaResponse.status).toBe(200)
    expect(mediaResponse.headers.get('content-type')).toBe('image/webp')
    expect(mediaResponse.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(mediaResponse.headers.get('etag')).toBe(`"etag-sprites/${asset.id}.webp"`)
    expect(new Uint8Array(await mediaResponse.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]))

    // Public catalog omits rawUrl, and /media/raw/* requires admin auth with private caching.
    const publicList = assetsResponseSchema.parse(
      await (await app.request('/api/assets', undefined, env.bindings)).json()
    )
    expect(publicList.assets[0]?.rawUrl).toBeUndefined()
    expect(asset.rawUrl).toBeDefined()
    if (asset.rawUrl) {
      const unauthRaw = await app.request(asset.rawUrl, undefined, env.bindings)
      expect(unauthRaw.status).toBe(401)
      const authRaw = await app.request(
        asset.rawUrl,
        { headers: { cookie: adminCookie } },
        env.bindings
      )
      expect(authRaw.status).toBe(200)
      expect(authRaw.headers.get('cache-control')).toBe('private, max-age=31536000, immutable')
      expect(authRaw.headers.get('vary')).toBe('Cookie')
    }

    const missingResponse = await app.request(
      '/media/sprites/does-not-exist.webp',
      undefined,
      env.bindings
    )
    expect(missingResponse.status).toBe(404)

    const traversalPaths = [
      '/media/raw/../secret.png',
      '/media/raw/%2e%2e/secret.png',
      '/media/other/file.png',
      '/media/sprites/nested/file.webp',
      '/media/sprites/bad.svg'
    ]
    for (const path of traversalPaths) {
      const response = await app.request(path, undefined, env.bindings)
      expect([400, 404]).toContain(response.status)
    }
  })

  it('fetches an individual admin asset and replaces its sprite while keeping raw backup intact', async () => {
    const env = createTestEnv()
    const adminCookie = await loginAsAdmin(env)
    const original = await uploadSampleAsset(env, adminCookie)

    const getRes = await app.request(
      `/api/admin/assets/${original.id}`,
      { headers: { cookie: adminCookie } },
      env.bindings
    )
    expect(getRes.status).toBe(200)
    expect(assetResponseSchema.parse(await getRes.json()).asset.id).toBe(original.id)

    const updatedForm = new FormData()
    updatedForm.set(
      'sprite',
      new File([new Uint8Array([7, 7, 7, 7])], 'v2.png', { type: 'image/png' })
    )
    updatedForm.set('widthPx', '200')
    updatedForm.set('heightPx', '180')
    updatedForm.set('name', 'Super Dragon V2')

    const putRes = await app.request(
      `/api/admin/assets/${original.id}/sprite`,
      {
        method: 'PUT',
        headers: { cookie: adminCookie },
        body: updatedForm
      },
      env.bindings
    )
    expect(putRes.status).toBe(200)
    const { asset: updated } = assetResponseSchema.parse(await putRes.json())
    expect(updated.rawUrl).toBe(original.rawUrl)
    expect(updated.spriteUrl).not.toBe(original.spriteUrl)
    expect(updated.spriteUrl.startsWith(`/media/sprites/${original.id}-`)).toBe(true)
    expect(updated.widthPx).toBe(200)
    expect(updated.heightPx).toBe(180)
    expect(updated.name).toBe('Super Dragon V2')

    // Original raw photo stays accessible to admins, and the new sprite streams publicly.
    expect(original.rawUrl).toBeDefined()
    const rawRes = await app.request(
      original.rawUrl ?? '',
      { headers: { cookie: adminCookie } },
      env.bindings
    )
    expect(rawRes.status).toBe(200)
    const newSpriteRes = await app.request(updated.spriteUrl, undefined, env.bindings)
    expect(newSpriteRes.status).toBe(200)
    expect(newSpriteRes.headers.get('content-type')).toBe('image/png')
    expect(new Uint8Array(await newSpriteRes.arrayBuffer())).toEqual(new Uint8Array([7, 7, 7, 7]))
  })

  it('uploads batch source photos, tracks elements cut from them, streams /media/sheets/*, and soft-archives safely', async () => {
    const env = createTestEnv()
    const unauthRes = await app.request('/api/admin/source-photos', undefined, env.bindings)
    expect(unauthRes.status).toBe(401)

    const adminCookie = await loginAsAdmin(env)
    const formData = new FormData()
    formData.set(
      'photo',
      new File([new Uint8Array([11, 22, 33, 44])], 'feuille-01.jpg', { type: 'image/jpeg' })
    )
    formData.set('label', 'Feuille 1')
    formData.set('widthPx', '1600')
    formData.set('heightPx', '1200')

    const uploadRes = await app.request(
      '/api/admin/source-photos',
      { body: formData, headers: { cookie: adminCookie }, method: 'POST' },
      env.bindings
    )
    expect(uploadRes.status).toBe(201)
    const { photo } = sourcePhotoResponseSchema.parse(await uploadRes.json())
    expect(photo.label).toBe('Feuille 1')
    expect(photo.elementsCount).toBe(0)
    expect(photo.archivedAt).toBeNull()
    expect(photo.url).toBe(`/media/sheets/${photo.id}.jpg`)

    // /media/sheets/* rejects unauthenticated requests and streams privately to admins.
    const unauthMediaRes = await app.request(photo.url, undefined, env.bindings)
    expect(unauthMediaRes.status).toBe(401)

    const mediaRes = await app.request(
      photo.url,
      { headers: { cookie: adminCookie } },
      env.bindings
    )
    expect(mediaRes.status).toBe(200)
    expect(mediaRes.headers.get('content-type')).toBe('image/jpeg')
    expect(mediaRes.headers.get('cache-control')).toBe('private, max-age=31536000, immutable')
    expect(new Uint8Array(await mediaRes.arrayBuffer())).toEqual(new Uint8Array([11, 22, 33, 44]))

    // Creating an asset with sourcePhotoId increments elementsCount.
    const assetForm = buildUploadForm({
      category: 'decor',
      metaJson: JSON.stringify({ decorAmount: 'lots', decorScale: 'small', solid: false }),
      name: 'Petite fleur'
    })
    assetForm.set('sourcePhotoId', photo.id)
    const assetRes = await app.request(
      '/api/admin/assets',
      { body: assetForm, headers: { cookie: adminCookie }, method: 'POST' },
      env.bindings
    )
    expect(assetRes.status).toBe(201)

    const listAfterCut = sourcePhotosResponseSchema.parse(
      await (
        await app.request(
          '/api/admin/source-photos',
          { headers: { cookie: adminCookie } },
          env.bindings
        )
      ).json()
    )
    expect(listAfterCut.photos).toHaveLength(1)
    expect(listAfterCut.photos[0]?.elementsCount).toBe(1)

    // Soft-archiving hides from default list while keeping the R2 object intact.
    const archiveRes = await app.request(
      `/api/admin/source-photos/${photo.id}`,
      {
        body: JSON.stringify({ archived: true }),
        headers: { 'content-type': 'application/json', cookie: adminCookie },
        method: 'PATCH'
      },
      env.bindings
    )
    expect(archiveRes.status).toBe(200)
    expect(sourcePhotoResponseSchema.parse(await archiveRes.json()).photo.archivedAt).not.toBeNull()
    expect(env.r2Objects.has(`sheets/${photo.id}.jpg`)).toBe(true)

    const activeOnly = sourcePhotosResponseSchema.parse(
      await (
        await app.request(
          '/api/admin/source-photos',
          { headers: { cookie: adminCookie } },
          env.bindings
        )
      ).json()
    )
    expect(activeOnly.photos).toHaveLength(0)

    const withArchived = sourcePhotosResponseSchema.parse(
      await (
        await app.request(
          '/api/admin/source-photos?includeArchived=true',
          { headers: { cookie: adminCookie } },
          env.bindings
        )
      ).json()
    )
    expect(withArchived.photos).toHaveLength(1)
  })

  it('replaces a rotated source photo image with a versioned key while keeping the original R2 backup', async () => {
    const env = createTestEnv()
    const adminCookie = await loginAsAdmin(env)

    const uploadForm = new FormData()
    uploadForm.set(
      'photo',
      new File([new Uint8Array([1, 2, 3])], 'sheet.jpg', { type: 'image/jpeg' })
    )
    uploadForm.set('label', 'Feuille tournée')
    uploadForm.set('widthPx', '1600')
    uploadForm.set('heightPx', '1200')

    const createdRes = await app.request(
      '/api/admin/source-photos',
      { body: uploadForm, headers: { cookie: adminCookie }, method: 'POST' },
      env.bindings
    )
    expect(createdRes.status).toBe(201)
    const { photo: original } = sourcePhotoResponseSchema.parse(await createdRes.json())

    const rotatedForm = new FormData()
    rotatedForm.set(
      'photo',
      new File([new Uint8Array([9, 8, 7, 6])], 'sheet-rot.jpg', { type: 'image/jpeg' })
    )
    rotatedForm.set('widthPx', '1200')
    rotatedForm.set('heightPx', '1600')

    const putRes = await app.request(
      `/api/admin/source-photos/${original.id}/image`,
      { body: rotatedForm, headers: { cookie: adminCookie }, method: 'PUT' },
      env.bindings
    )
    expect(putRes.status).toBe(200)
    const { photo: rotated } = sourcePhotoResponseSchema.parse(await putRes.json())
    expect(rotated.id).toBe(original.id)
    expect(rotated.url).not.toBe(original.url)
    expect(rotated.url.startsWith(`/media/sheets/${original.id}-`)).toBe(true)
    expect(rotated.widthPx).toBe(1200)
    expect(rotated.heightPx).toBe(1600)

    // Both the original R2 object and the new rotated version remain readable to admins.
    expect(
      (await app.request(original.url, { headers: { cookie: adminCookie } }, env.bindings)).status
    ).toBe(200)
    const rotatedMediaRes = await app.request(
      rotated.url,
      { headers: { cookie: adminCookie } },
      env.bindings
    )
    expect(rotatedMediaRes.status).toBe(200)
    expect(new Uint8Array(await rotatedMediaRes.arrayBuffer())).toEqual(
      new Uint8Array([9, 8, 7, 6])
    )

    const missingRes = await app.request(
      '/api/admin/source-photos/does-not-exist/image',
      { body: rotatedForm, headers: { cookie: adminCookie }, method: 'PUT' },
      env.bindings
    )
    expect(missingRes.status).toBe(404)
  })

  it('replaces optional rotated raw backup alongside sprite on PUT /api/admin/assets/:id/sprite', async () => {
    const env = createTestEnv()
    const adminCookie = await loginAsAdmin(env)
    const original = await uploadSampleAsset(env, adminCookie)

    const form = new FormData()
    form.set('sprite', new File([new Uint8Array([5, 5])], 'rot.webp', { type: 'image/webp' }))
    form.set('raw', new File([new Uint8Array([6, 6, 6])], 'raw-rot.jpg', { type: 'image/jpeg' }))
    form.set('widthPx', '160')
    form.set('heightPx', '128')

    const putRes = await app.request(
      `/api/admin/assets/${original.id}/sprite`,
      { body: form, headers: { cookie: adminCookie }, method: 'PUT' },
      env.bindings
    )
    expect(putRes.status).toBe(200)
    const { asset: updated } = assetResponseSchema.parse(await putRes.json())
    expect(updated.rawUrl).not.toBe(original.rawUrl)
    expect(updated.rawUrl?.startsWith(`/media/raw/${original.id}-`)).toBe(true)
    expect(
      (await app.request(original.rawUrl ?? '', { headers: { cookie: adminCookie } }, env.bindings))
        .status
    ).toBe(200)
    expect(
      new Uint8Array(
        await (
          await app.request(
            updated.rawUrl ?? '',
            { headers: { cookie: adminCookie } },
            env.bindings
          )
        ).arrayBuffer()
      )
    ).toEqual(new Uint8Array([6, 6, 6]))
  })

  it('uploads, streams, and clears custom player avatars while keeping R2 files safe', async () => {
    const env = createTestEnv()
    const adminCookie = await loginAsAdmin(env)

    const listRes = await app.request(
      '/api/admin/players',
      { headers: { cookie: adminCookie } },
      env.bindings
    )
    const playersBody = z.object({ players: z.array(playerSchema) }).parse(await listRes.json())
    const slot1 = playersBody.players[0]
    expect(slot1).toBeDefined()
    expect(slot1?.avatarUrl).toBeNull()
    if (!slot1) return

    const form = new FormData()
    form.set(
      'avatar',
      new File([new Uint8Array([42, 43, 44])], 'portrait.webp', { type: 'image/webp' })
    )

    const uploadRes = await app.request(
      `/api/admin/players/${slot1.id}/avatar`,
      { body: form, headers: { cookie: adminCookie }, method: 'POST' },
      env.bindings
    )
    expect(uploadRes.status).toBe(200)
    const { player: withAvatar } = z.object({ player: playerSchema }).parse(await uploadRes.json())
    expect(withAvatar.avatarUrl?.startsWith(`/media/avatars/${slot1.id}-`)).toBe(true)

    const mediaRes = await app.request(withAvatar.avatarUrl ?? '', undefined, env.bindings)
    expect(mediaRes.status).toBe(200)
    expect(mediaRes.headers.get('content-type')).toBe('image/webp')
    expect(new Uint8Array(await mediaRes.arrayBuffer())).toEqual(new Uint8Array([42, 43, 44]))

    const clearRes = await app.request(
      `/api/admin/players/${slot1.id}/avatar`,
      { headers: { cookie: adminCookie }, method: 'DELETE' },
      env.bindings
    )
    expect(clearRes.status).toBe(200)
    const { player: cleared } = z.object({ player: playerSchema }).parse(await clearRes.json())
    expect(cleared.avatarUrl).toBeNull()

    // R2 object stays safe even after clearing the player's avatar reference.
    expect((await app.request(withAvatar.avatarUrl ?? '', undefined, env.bindings)).status).toBe(
      200
    )
  })
})
