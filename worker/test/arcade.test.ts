// Integration tests for admin auth cookie gate, players, coin ledger, and arcade sessions.
import { activeSessionSchema, adminStatsResponseSchema, playerSchema } from '@gaspacho/shared'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { WorkerBindings } from '../src/env.ts'

import { app } from '../src/index.ts'

const TEST_PASSCODE = 'test-family-code'
const MIGRATIONS_DIR = resolve(import.meta.dirname, '../migrations')
const MIGRATION_FILES = readdirSync(MIGRATIONS_DIR)
  .filter((name) => name.endsWith('.sql'))
  .sort()
  .map((name) => readFileSync(resolve(MIGRATIONS_DIR, name), 'utf8'))

type SqliteD1Result = {
  results: Record<string, unknown>[]
  success: true
  meta: {
    changes: number
    duration: number
    last_row_id: number
  }
}

class SqlitePreparedStatement {
  readonly #db: DatabaseSync
  readonly #query: string
  readonly #params: SQLInputValue[]

  constructor(db: DatabaseSync, query: string, params: SQLInputValue[] = []) {
    this.#db = db
    this.#query = query
    this.#params = params
  }

  bind(...values: unknown[]): SqlitePreparedStatement {
    return new SqlitePreparedStatement(this.#db, this.#query, values as SQLInputValue[])
  }

  first<T = Record<string, unknown>>(columnName?: string): Promise<T | null> {
    const stmt = this.#db.prepare(this.#query)
    const row = stmt.get(...this.#params) as Record<string, unknown> | undefined
    if (!row) {
      return Promise.resolve(null)
    }
    if (columnName !== undefined) {
      return Promise.resolve((row[columnName] as T | undefined) ?? null)
    }
    return Promise.resolve(row as T)
  }

  all(): Promise<SqliteD1Result> {
    return Promise.resolve(this.executeAllSync())
  }

  run(): Promise<SqliteD1Result> {
    return Promise.resolve(this.executeRunSync())
  }

  raw(options?: { columnNames?: boolean }): Promise<unknown[]> {
    const stmt = this.#db.prepare(this.#query)
    stmt.setReturnArrays(true)
    const rows = stmt.all(...this.#params) as unknown as unknown[][]
    if (options?.columnNames) {
      const names = stmt.columns().map((column) => column.name)
      return Promise.resolve([names, ...rows])
    }
    return Promise.resolve(rows)
  }

  executeSync(): SqliteD1Result {
    const trimmed = this.#query.trimStart().toUpperCase()
    const returnsRows =
      trimmed.startsWith('SELECT') || trimmed.startsWith('WITH') || /\bRETURNING\b/.test(trimmed)
    if (returnsRows) {
      return this.executeAllSync()
    }
    return this.executeRunSync()
  }

  private executeAllSync(): SqliteD1Result {
    const stmt = this.#db.prepare(this.#query)
    const results = stmt.all(...this.#params) as Record<string, unknown>[]
    return {
      results,
      success: true,
      meta: { changes: results.length, duration: 0, last_row_id: 0 }
    }
  }

  private executeRunSync(): SqliteD1Result {
    const stmt = this.#db.prepare(this.#query)
    const info = stmt.run(...this.#params)
    return {
      results: [],
      success: true,
      meta: {
        changes: Number(info.changes),
        duration: 0,
        last_row_id: Number(info.lastInsertRowid)
      }
    }
  }
}

function createTestEnv(adminPasscode?: string): {
  db: DatabaseSync
  env: WorkerBindings
} {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON;')
  for (const sql of MIGRATION_FILES) {
    const statements = sql
      .split('--> statement-breakpoint')
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
    for (const statement of statements) {
      db.exec(statement)
    }
  }

  const d1Shim = {
    prepare(query: string) {
      return new SqlitePreparedStatement(db, query)
    },
    batch(batchStatements: SqlitePreparedStatement[]) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const results = batchStatements.map((statement) => statement.executeSync())
        db.exec('COMMIT')
        return Promise.resolve(results)
      } catch (error) {
        db.exec('ROLLBACK')
        return Promise.reject(error instanceof Error ? error : new Error('Batch failed'))
      }
    },
    exec(sql: string) {
      db.exec(sql)
      return Promise.resolve({ count: 1, duration: 0 })
    }
  } as unknown as D1Database

  const env: WorkerBindings = {
    DB: d1Shim,
    MEDIA: {} as R2Bucket,
    ...(adminPasscode !== undefined ? { ADMIN_PASSCODE: adminPasscode } : {})
  }
  return { db, env }
}

function extractCookieHeader(response: Response): string {
  const setCookie = response.headers.get('set-cookie')
  if (!setCookie) {
    throw new Error('Expected set-cookie header on login response')
  }
  const pair = setCookie.split(';')[0]
  if (!pair) {
    throw new Error('Malformed set-cookie header')
  }
  return pair
}

async function loginAsAdmin(env: WorkerBindings, url = 'http://localhost/api/admin/login') {
  const response = await app.request(
    url,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passcode: TEST_PASSCODE })
    },
    env
  )
  expect(response.status).toBe(200)
  return {
    cookie: extractCookieHeader(response),
    setCookieHeader: response.headers.get('set-cookie') ?? ''
  }
}

async function unlockFamily(env: WorkerBindings, url = 'http://localhost/api/family/unlock') {
  const response = await app.request(
    url,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passcode: TEST_PASSCODE })
    },
    env
  )
  expect(response.status).toBe(200)
  return {
    cookie: extractCookieHeader(response),
    setCookieHeader: response.headers.get('set-cookie') ?? ''
  }
}

describe('Track B: admin auth, players, coins, and arcade sessions', () => {
  let db: DatabaseSync
  let env: WorkerBindings

  beforeEach(() => {
    const setup = createTestEnv(TEST_PASSCODE)
    db = setup.db
    env = setup.env
  })

  afterEach(() => {
    vi.useRealTimers()
    db.close()
  })

  describe('admin auth cookie gate', () => {
    it('fails closed with 503 when ADMIN_PASSCODE is missing or empty', async () => {
      const missing = createTestEnv(undefined)
      const empty = createTestEnv('')
      try {
        const missingLogin = await app.request(
          '/api/admin/login',
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ passcode: 'anything' })
          },
          missing.env
        )
        expect(missingLogin.status).toBe(503)

        const emptyLogin = await app.request(
          '/api/admin/login',
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ passcode: 'anything' })
          },
          empty.env
        )
        expect(emptyLogin.status).toBe(503)

        const unauthMe = await app.request('/api/admin/me', {}, missing.env)
        expect(unauthMe.status).toBe(200)
        await expect(unauthMe.json()).resolves.toEqual({ authenticated: false })

        const unauthPlayers = await app.request('/api/admin/players', {}, missing.env)
        expect(unauthPlayers.status).toBe(401)
      } finally {
        missing.db.close()
        empty.db.close()
      }
    })

    it('rejects login attempts with 429 when LOGIN_RATE_LIMITER denies the request', async () => {
      let remaining = 1
      const limitedEnv: WorkerBindings = {
        ...env,
        LOGIN_RATE_LIMITER: {
          limit: () => {
            if (remaining > 0) {
              remaining -= 1
              return Promise.resolve({ success: true })
            }
            return Promise.resolve({ success: false })
          }
        }
      }

      const first = await app.request(
        '/api/admin/login',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ passcode: 'wrong' })
        },
        limitedEnv
      )
      expect(first.status).toBe(401)

      const blocked = await app.request(
        '/api/admin/login',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ passcode: TEST_PASSCODE })
        },
        limitedEnv
      )
      expect(blocked.status).toBe(429)
      expect(blocked.headers.get('retry-after')).toBe('60')
      await expect(blocked.json()).resolves.toMatchObject({ code: 'RATE_LIMITED' })
    })

    it('rejects wrong passcodes and unauthenticated admin calls', async () => {
      const badLogin = await app.request(
        '/api/admin/login',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ passcode: 'wrong-code' })
        },
        env
      )
      expect(badLogin.status).toBe(401)
      await expect(badLogin.json()).resolves.toMatchObject({ code: 'INVALID_PASSCODE' })

      const unauthAdmin = await app.request('/api/admin/players', {}, env)
      expect(unauthAdmin.status).toBe(401)
      await expect(unauthAdmin.json()).resolves.toMatchObject({ code: 'UNAUTHORIZED' })

      const tamperedAdmin = await app.request(
        '/api/admin/players',
        { headers: { cookie: 'gaspacho_admin=9999999999999.abc.def' } },
        env
      )
      expect(tamperedAdmin.status).toBe(401)
    })

    it('issues an HTTP-only signed cookie, sets Secure on HTTPS, and clears on logout', async () => {
      const httpsLogin = await loginAsAdmin(
        env,
        'https://gaspacho.example.workers.dev/api/admin/login'
      )
      expect(httpsLogin.setCookieHeader).toContain('HttpOnly')
      expect(httpsLogin.setCookieHeader).toContain('SameSite=Lax')
      expect(httpsLogin.setCookieHeader).toContain('Path=/')
      expect(httpsLogin.setCookieHeader).toContain('Secure')

      const httpLogin = await loginAsAdmin(env, 'http://localhost/api/admin/login')
      expect(httpLogin.setCookieHeader).not.toContain('Secure')

      const meBefore = await app.request(
        '/api/admin/me',
        { headers: { cookie: httpLogin.cookie } },
        env
      )
      expect(meBefore.status).toBe(200)
      await expect(meBefore.json()).resolves.toEqual({ authenticated: true })

      const adminList = await app.request(
        '/api/admin/players',
        { headers: { cookie: httpLogin.cookie } },
        env
      )
      expect(adminList.status).toBe(200)

      const logout = await app.request(
        '/api/admin/logout',
        { method: 'POST', headers: { cookie: httpLogin.cookie } },
        env
      )
      expect(logout.status).toBe(200)
      await expect(logout.json()).resolves.toEqual({ ok: true })
      const clearedCookie = logout.headers.get('set-cookie') ?? ''
      expect(clearedCookie).toContain('Max-Age=0')

      const clearedPair = extractCookieHeader(logout)
      const meAfter = await app.request('/api/admin/me', { headers: { cookie: clearedPair } }, env)
      await expect(meAfter.json()).resolves.toEqual({ authenticated: false })
    })
  })

  describe('family unlock gate', () => {
    it('fails closed when locked and unlocks family without granting admin access', async () => {
      // Locked requests never leak players or allow sessions/rooms.
      const lockedPlayers = await app.request('/api/players', {}, env)
      expect(lockedPlayers.status).toBe(200)
      await expect(lockedPlayers.json()).resolves.toEqual({ familyUnlocked: false, players: [] })

      const lockedSession = await app.request(
        '/api/sessions/start',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ playerId: 'slot-1' })
        },
        env
      )
      expect(lockedSession.status).toBe(401)
      await expect(lockedSession.json()).resolves.toMatchObject({ code: 'FAMILY_LOCKED' })

      const lockedRooms = await app.request('/api/rooms/active', {}, env)
      expect(lockedRooms.status).toBe(401)
      await expect(lockedRooms.json()).resolves.toMatchObject({ code: 'FAMILY_LOCKED' })

      const lockedMe = await app.request('/api/family/me', {}, env)
      expect(lockedMe.status).toBe(200)
      await expect(lockedMe.json()).resolves.toEqual({ unlocked: false })

      // Rejects wrong passcode.
      const badUnlock = await app.request(
        '/api/family/unlock',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ passcode: 'wrong-code' })
        },
        env
      )
      expect(badUnlock.status).toBe(401)
      await expect(badUnlock.json()).resolves.toMatchObject({ code: 'INVALID_PASSCODE' })

      // Valid unlock sets a 1-year signed cookie distinct from admin auth.
      const family = await unlockFamily(env)
      expect(family.setCookieHeader).toContain('gaspacho_family=')
      expect(family.setCookieHeader).toContain('Max-Age=31536000')
      expect(family.setCookieHeader).toContain('HttpOnly')
      expect(family.setCookieHeader).toContain('SameSite=Lax')
      expect(family.setCookieHeader).toContain('Path=/')

      const unlockedMe = await app.request(
        '/api/family/me',
        { headers: { cookie: family.cookie } },
        env
      )
      await expect(unlockedMe.json()).resolves.toEqual({ unlocked: true })

      // Family cookie MUST NOT validate as an admin session.
      const adminMe = await app.request(
        '/api/admin/me',
        { headers: { cookie: family.cookie } },
        env
      )
      expect(adminMe.status).toBe(200)
      await expect(adminMe.json()).resolves.toEqual({ authenticated: false })

      const adminPlayers = await app.request(
        '/api/admin/players',
        { headers: { cookie: family.cookie } },
        env
      )
      expect(adminPlayers.status).toBe(401)

      // Unlocked GET /api/players returns the 4 family slots.
      const unlockedPlayers = await app.request(
        '/api/players',
        { headers: { cookie: family.cookie } },
        env
      )
      expect(unlockedPlayers.status).toBe(200)
      const unlockedBody = await unlockedPlayers.json<{
        familyUnlocked: boolean
        players: unknown[]
      }>()
      expect(unlockedBody.familyUnlocked).toBe(true)
      expect(unlockedBody.players).toHaveLength(4)

      // Lock clears the cookie.
      const lockRes = await app.request(
        '/api/family/lock',
        { method: 'POST', headers: { cookie: family.cookie } },
        env
      )
      expect(lockRes.status).toBe(200)
      expect(lockRes.headers.get('set-cookie') ?? '').toContain('Max-Age=0')

      const afterLock = await app.request('/api/players', {}, env)
      await expect(afterLock.json()).resolves.toEqual({ familyUnlocked: false, players: [] })

      // Admin cookie also unlocks family view automatically.
      const admin = await loginAsAdmin(env)
      const adminFamilyPlayers = await app.request(
        '/api/players',
        { headers: { cookie: admin.cookie } },
        env
      )
      const adminFamilyBody = await adminFamilyPlayers.json<{
        familyUnlocked: boolean
        players: unknown[]
      }>()
      expect(adminFamilyBody.familyUnlocked).toBe(true)
      expect(adminFamilyBody.players).toHaveLength(4)
    })
  })

  describe('players and coin ledger', () => {
    it('auto-provisions 4 player slots, preserves existing players, and allows renaming', async () => {
      const { cookie } = await loginAsAdmin(env)

      const createResponse = await app.request(
        '/api/admin/players',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ name: 'Léo', coins: 3, sessionMinutes: 10 })
        },
        env
      )
      expect(createResponse.status).toBe(201)
      const createdBody = await createResponse.json<{ player: unknown }>()
      const created = playerSchema.parse(createdBody.player)
      expect(created.name).toBe('Léo')
      expect(created.coins).toBe(3)
      expect(created.sessionMinutes).toBe(10)

      const initialEvents = db
        .prepare('SELECT delta, note FROM coin_events WHERE player_id = ?')
        .all(created.id) as { delta: number; note: string | null }[]
      expect(initialEvents).toEqual([{ delta: 3, note: 'Initial balance' }])

      // Public locked view hides family players; unlocked list ensures 4 active slots.
      const lockedList = await app.request('/api/players', {}, env)
      await expect(lockedList.json()).resolves.toEqual({ familyUnlocked: false, players: [] })

      const family = await unlockFamily(env)
      const unlockedList = await app.request(
        '/api/players',
        { headers: { cookie: family.cookie } },
        env
      )
      const unlockedBody = await unlockedList.json<{
        familyUnlocked: boolean
        players: unknown[]
      }>()
      expect(unlockedBody.familyUnlocked).toBe(true)
      expect(unlockedBody.players).toHaveLength(4)
      expect(playerSchema.parse(unlockedBody.players[0]).id).toBe(created.id)

      const adminList = await app.request('/api/admin/players', { headers: { cookie } }, env)
      const adminBody = await adminList.json<{ players: unknown[] }>()
      expect(adminBody.players).toHaveLength(4)

      const patchResponse = await app.request(
        `/api/admin/players/${created.id}`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ name: 'Léo Turbo', sessionMinutes: 14 })
        },
        env
      )
      expect(patchResponse.status).toBe(200)
      const updated = playerSchema.parse((await patchResponse.json<{ player: unknown }>()).player)
      expect(updated.name).toBe('Léo Turbo')
      expect(updated.sessionMinutes).toBe(14)

      const archiveResponse = await app.request(
        `/api/admin/players/${created.id}`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ archived: true })
        },
        env
      )
      expect(archiveResponse.status).toBe(200)
      const archived = playerSchema.parse(
        (await archiveResponse.json<{ player: unknown }>()).player
      )
      expect(archived.archivedAt).not.toBeNull()

      const adminWithArchived = await app.request(
        '/api/admin/players?includeArchived=true',
        { headers: { cookie } },
        env
      )
      const withArchivedBody = await adminWithArchived.json<{ players: unknown[] }>()
      expect(withArchivedBody.players.length).toBeGreaterThanOrEqual(4)
    })

    it('grants coins, clamps negative deltas at 0, and records actual delta audit rows', async () => {
      const { cookie } = await loginAsAdmin(env)

      const createResponse = await app.request(
        '/api/admin/players',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ name: 'Mina', coins: 0 })
        },
        env
      )
      const player = playerSchema.parse((await createResponse.json<{ player: unknown }>()).player)

      const grantResponse = await app.request(
        `/api/admin/players/${player.id}/coins`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ delta: 2, note: 'Good tidying' })
        },
        env
      )
      expect(grantResponse.status).toBe(200)
      const afterGrant = playerSchema.parse(
        (await grantResponse.json<{ player: unknown }>()).player
      )
      expect(afterGrant.coins).toBe(2)

      const clampResponse = await app.request(
        `/api/admin/players/${player.id}/coins`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ delta: -5, note: 'Correction' })
        },
        env
      )
      expect(clampResponse.status).toBe(200)
      const afterClamp = playerSchema.parse(
        (await clampResponse.json<{ player: unknown }>()).player
      )
      expect(afterClamp.coins).toBe(0)

      const zeroNoopResponse = await app.request(
        `/api/admin/players/${player.id}/coins`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ delta: -3 })
        },
        env
      )
      expect(zeroNoopResponse.status).toBe(200)

      const events = db
        .prepare('SELECT delta, note FROM coin_events WHERE player_id = ? ORDER BY rowid ASC')
        .all(player.id) as { delta: number; note: string | null }[]
      expect(events).toEqual([
        { delta: 2, note: 'Good tidying' },
        { delta: -2, note: 'Correction' }
      ])

      const missingGrant = await app.request(
        '/api/admin/players/does-not-exist/coins',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ delta: 1 })
        },
        env
      )
      expect(missingGrant.status).toBe(404)
    })
  })

  describe('arcade sessions', () => {
    it('rejects 0-coin start with 402, spends 1 coin, resumes without double-spend, and expires cleanly', async () => {
      vi.useFakeTimers()
      const baseTimeMs = new Date('2026-12-22T12:00:00Z').getTime()
      vi.setSystemTime(baseTimeMs)

      const { cookie } = await loginAsAdmin(env)
      const createResponse = await app.request(
        '/api/admin/players',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ name: 'Sami', coins: 0, sessionMinutes: 10 })
        },
        env
      )
      const player = playerSchema.parse((await createResponse.json<{ player: unknown }>()).player)

      const noCoinsStart = await app.request(
        '/api/sessions/start',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ playerId: player.id })
        },
        env
      )
      expect(noCoinsStart.status).toBe(402)
      await expect(noCoinsStart.json()).resolves.toMatchObject({ code: 'NO_COINS' })

      // Grant 2 coins so we can test first session, resume, and post-expiry session.
      await app.request(
        `/api/admin/players/${player.id}/coins`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ delta: 2 })
        },
        env
      )

      const firstStart = await app.request(
        '/api/sessions/start',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ playerId: player.id })
        },
        env
      )
      expect(firstStart.status).toBe(201)
      const session1 = activeSessionSchema.parse(await firstStart.json())
      expect(session1.resumed).toBe(false)
      expect(session1.coinsRemaining).toBe(1)
      expect(session1.durationMs).toBe(10 * 60_000)
      expect(session1.remainingMs).toBe(10 * 60_000)
      expect(session1.worldSeed).toBeGreaterThan(0)

      // Advance 2 minutes and verify repeat /start resumes without spending a second coin.
      vi.setSystemTime(baseTimeMs + 2 * 60_000)

      const resumedStart = await app.request(
        '/api/sessions/start',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ playerId: player.id })
        },
        env
      )
      expect(resumedStart.status).toBe(200)
      const resumed = activeSessionSchema.parse(await resumedStart.json())
      expect(resumed.resumed).toBe(true)
      expect(resumed.sessionId).toBe(session1.sessionId)
      expect(resumed.worldSeed).toBe(session1.worldSeed)
      expect(resumed.coinsRemaining).toBe(1)
      expect(resumed.remainingMs).toBe(8 * 60_000)

      const currentActive = await app.request(
        `/api/sessions/current?playerId=${encodeURIComponent(player.id)}`,
        { headers: { cookie } },
        env
      )
      expect(currentActive.status).toBe(200)
      const currentActiveBody = await currentActive.json<{ session: unknown }>()
      const currentSession = activeSessionSchema.parse(currentActiveBody.session)
      expect(currentSession.sessionId).toBe(session1.sessionId)
      expect(currentSession.remainingMs).toBe(8 * 60_000)
      expect(currentSession.resumed).toBe(true)

      // Advance past expiry: /current returns null and /start spends the remaining coin.
      vi.setSystemTime(baseTimeMs + 10 * 60_000 + 1)

      const currentExpired = await app.request(
        `/api/sessions/current?playerId=${encodeURIComponent(player.id)}`,
        { headers: { cookie } },
        env
      )
      expect(currentExpired.status).toBe(200)
      await expect(currentExpired.json()).resolves.toEqual({ session: null })

      const secondStart = await app.request(
        '/api/sessions/start',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ playerId: player.id })
        },
        env
      )
      expect(secondStart.status).toBe(201)
      const session2 = activeSessionSchema.parse(await secondStart.json())
      expect(session2.resumed).toBe(false)
      expect(session2.sessionId).not.toBe(session1.sessionId)
      expect(session2.coinsRemaining).toBe(0)

      const spendEvents = db
        .prepare('SELECT delta FROM coin_events WHERE player_id = ? AND delta < 0')
        .all(player.id) as { delta: number }[]
      expect(spendEvents).toEqual([{ delta: -1 }, { delta: -1 }])
    })

    it('prevents double-spend on concurrent session start requests', async () => {
      const { cookie } = await loginAsAdmin(env)
      const createResponse = await app.request(
        '/api/admin/players',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ name: 'Noé', coins: 2, sessionMinutes: 12 })
        },
        env
      )
      const player = playerSchema.parse((await createResponse.json<{ player: unknown }>()).player)

      const startOnce = () =>
        app.request(
          '/api/sessions/start',
          {
            method: 'POST',
            headers: { 'content-type': 'application/json', cookie },
            body: JSON.stringify({ playerId: player.id })
          },
          env
        )

      const [first, second] = await Promise.all([startOnce(), startOnce()])
      const statuses = [first.status, second.status].sort((a, b) => a - b)
      expect(statuses).toEqual([200, 201])

      const firstSession = activeSessionSchema.parse(await first.json())
      const secondSession = activeSessionSchema.parse(await second.json())
      expect(firstSession.sessionId).toBe(secondSession.sessionId)
      expect(firstSession.coinsRemaining).toBe(1)
      expect(secondSession.coinsRemaining).toBe(1)

      const spendEvents = db
        .prepare('SELECT delta FROM coin_events WHERE player_id = ? AND delta < 0')
        .all(player.id) as { delta: number }[]
      expect(spendEvents).toEqual([{ delta: -1 }])
    })

    it('returns 404 for unknown or archived players on session start and null on current', async () => {
      const { cookie } = await loginAsAdmin(env)
      const missingStart = await app.request(
        '/api/sessions/start',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ playerId: 'missing-id' })
        },
        env
      )
      expect(missingStart.status).toBe(404)

      const createResponse = await app.request(
        '/api/admin/players',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ name: 'Archived Kid', coins: 2 })
        },
        env
      )
      const player = playerSchema.parse((await createResponse.json<{ player: unknown }>()).player)
      await app.request(
        `/api/admin/players/${player.id}`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ archived: true })
        },
        env
      )

      const archivedStart = await app.request(
        '/api/sessions/start',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ playerId: player.id })
        },
        env
      )
      expect(archivedStart.status).toBe(404)

      const archivedCurrent = await app.request(
        `/api/sessions/current?playerId=${encodeURIComponent(player.id)}`,
        { headers: { cookie } },
        env
      )
      expect(archivedCurrent.status).toBe(200)
      await expect(archivedCurrent.json()).resolves.toEqual({ session: null })
    })
  })

  describe('session stats and admin stats endpoint', () => {
    it('rejects unauthenticated access to /api/admin/stats', async () => {
      const res = await app.request('/api/admin/stats', {}, env)
      expect(res.status).toBe(401)
    })

    it('accumulates per-session stats and returns per-game, aggregated, and coin history data', async () => {
      const { cookie } = await loginAsAdmin(env)

      const createRes = await app.request(
        '/api/admin/players',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ name: 'Gaspard', coins: 2, sessionMinutes: 10 })
        },
        env
      )
      const player = playerSchema.parse((await createRes.json<{ player: unknown }>()).player)

      await app.request(
        `/api/admin/players/${player.id}/coins`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ delta: 3, note: 'Rangement chambre' })
        },
        env
      )

      const startRes = await app.request(
        '/api/sessions/start',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ playerId: player.id })
        },
        env
      )
      expect(startRes.status).toBe(201)
      const session = activeSessionSchema.parse(await startRes.json())

      const flush1 = await app.request(
        `/api/sessions/${session.sessionId}/stats`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            boonsCollectedDelta: 1,
            chaosTriggeredDelta: 2,
            crystalsCollectedDelta: 0,
            enemiesKilledDelta: 4,
            foodEatenDelta: 2,
            geodeTimeMsDelta: 5_000,
            heroName: 'Patate',
            mountsRiddenDelta: 1,
            playTimeMsDelta: 20_000,
            playerId: player.id,
            randomEventsSeenDelta: 1,
            weaponsPickedDelta: 2,
            weatherEventsSeenDelta: 1
          })
        },
        env
      )
      expect(flush1.status).toBe(200)

      const flush2 = await app.request(
        `/api/sessions/${session.sessionId}/stats`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            boonsCollectedDelta: 1,
            bossKilledDelta: 1,
            chaosTriggeredDelta: 1,
            crystalsCollectedDelta: 1,
            ended: true,
            enemiesKilledDelta: 3,
            foodEatenDelta: 1,
            geodeTimeMsDelta: 12_000,
            playTimeMsDelta: 25_000,
            playerId: player.id,
            randomEventsSeenDelta: 1,
            weaponsPickedDelta: 1,
            weatherEventsSeenDelta: 0
          })
        },
        env
      )
      expect(flush2.status).toBe(200)

      const statsRes = await app.request('/api/admin/stats', { headers: { cookie } }, env)
      expect(statsRes.status).toBe(200)
      const stats = adminStatsResponseSchema.parse(await statsRes.json())

      const playerAgg = stats.players.find((entry) => entry.player.id === player.id)
      expect(playerAgg).toBeDefined()
      expect(playerAgg?.gamesPlayed).toBe(1)
      expect(playerAgg?.playTimeMs).toBe(45_000)
      expect(playerAgg?.geodeTimeMs).toBe(17_000)
      expect(playerAgg?.enemiesKilled).toBe(7)
      expect(playerAgg?.bossKilled).toBe(1)
      expect(playerAgg?.foodEaten).toBe(3)
      expect(playerAgg?.randomEventsSeen).toBe(2)
      expect(playerAgg?.weatherEventsSeen).toBe(1)
      expect(playerAgg?.boonsCollected).toBe(2)
      expect(playerAgg?.crystalsCollected).toBe(1)
      expect(playerAgg?.weaponsPicked).toBe(3)
      expect(playerAgg?.mountsRidden).toBe(1)
      expect(playerAgg?.chaosTriggered).toBe(3)
      expect(playerAgg?.coinsGiven).toBe(5)
      expect(playerAgg?.coinsSpent).toBe(1)

      expect(stats.sessions).toHaveLength(1)
      expect(stats.sessions[0]?.heroName).toBe('Patate')
      expect(stats.sessions[0]?.endedAt).not.toBeNull()
      expect(stats.sessions[0]?.enemiesKilled).toBe(7)

      expect(stats.coinEvents).toHaveLength(3)
      expect(stats.coinEvents.map((e) => e.delta).sort((a, b) => a - b)).toEqual([-1, 2, 3])
    })

    it('rejects invalid stats deltas, wrong playerId, and expired sessions', async () => {
      const { cookie } = await loginAsAdmin(env)
      const createRes = await app.request(
        '/api/admin/players',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ name: 'Lina', coins: 1, sessionMinutes: 3 })
        },
        env
      )
      const player = playerSchema.parse((await createRes.json<{ player: unknown }>()).player)

      const startRes = await app.request(
        '/api/sessions/start',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ playerId: player.id })
        },
        env
      )
      const session = activeSessionSchema.parse(await startRes.json())

      const geodeExceedsPlay = await app.request(
        `/api/sessions/${session.sessionId}/stats`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            geodeTimeMsDelta: 10_000,
            playTimeMsDelta: 5_000,
            playerId: player.id
          })
        },
        env
      )
      expect(geodeExceedsPlay.status).toBe(400)

      const wrongPlayer = await app.request(
        `/api/sessions/${session.sessionId}/stats`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            enemiesKilledDelta: 1,
            playerId: 'someone-else'
          })
        },
        env
      )
      expect(wrongPlayer.status).toBe(404)

      // Advance time past session end + 5 min grace window.
      vi.setSystemTime(new Date(session.endsAt + 6 * 60_000))
      const tooLate = await app.request(
        `/api/sessions/${session.sessionId}/stats`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            enemiesKilledDelta: 1,
            playerId: player.id
          })
        },
        env
      )
      expect(tooLate.status).toBe(409)
    })
  })
})
