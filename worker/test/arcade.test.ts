// Integration tests for admin auth cookie gate, players, coin ledger, and arcade sessions.
import { activeSessionSchema, playerSchema } from '@gaspacho/shared'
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

      // Public and admin lists ensure 4 active slots while preserving the existing player first.
      const publicList = await app.request('/api/players', {}, env)
      const publicBody = await publicList.json<{ players: unknown[] }>()
      expect(publicBody.players).toHaveLength(4)
      expect(playerSchema.parse(publicBody.players[0]).id).toBe(created.id)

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
          headers: { 'content-type': 'application/json' },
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
          headers: { 'content-type': 'application/json' },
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
          headers: { 'content-type': 'application/json' },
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
        {},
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
        {},
        env
      )
      expect(currentExpired.status).toBe(200)
      await expect(currentExpired.json()).resolves.toEqual({ session: null })

      const secondStart = await app.request(
        '/api/sessions/start',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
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
            headers: { 'content-type': 'application/json' },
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
      const missingStart = await app.request(
        '/api/sessions/start',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ playerId: 'missing-id' })
        },
        env
      )
      expect(missingStart.status).toBe(404)

      const { cookie } = await loginAsAdmin(env)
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
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ playerId: player.id })
        },
        env
      )
      expect(archivedStart.status).toBe(404)

      const archivedCurrent = await app.request(
        `/api/sessions/current?playerId=${encodeURIComponent(player.id)}`,
        {},
        env
      )
      expect(archivedCurrent.status).toBe(200)
      await expect(archivedCurrent.json()).resolves.toEqual({ session: null })
    })
  })
})
