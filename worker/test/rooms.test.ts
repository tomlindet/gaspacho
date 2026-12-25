// Unit and integration tests for rooms API, RoomLobbyDO, duel rules, and showPlayerBadges.
import {
  type ActiveRoomSummary,
  activeRoomSummarySchema,
  adminStatsResponseSchema,
  DUEL_HEARTS_MAX,
  DUEL_ROUNDS_TO_WIN,
  type DuelPickup,
  PLAYER_SLOT_COLORS,
  PLAYERS_PER_ROOM_MAX,
  playerSchema,
  ROOM_JOIN_MIN_REMAINING_MS,
  roomCodeSchema
} from '@gaspacho/shared'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import type { WorkerBindings } from '../src/env.ts'

import {
  addDuelPlayer,
  advanceDuelAlarm,
  allocateLowestSlot,
  applyDuelHit,
  applyDuelPickup,
  applyDuelRematch,
  createInitialDuelState,
  DUEL_INVULN_MS,
  DUEL_PICKUPS_ACTIVE_MAX,
  DUEL_PICKUPS_LIST_MAX,
  filterJoinableRooms,
  removeDuelPlayer,
  RoomLobbyDO,
  startDuelCountdown
} from '../src/durable-objects/game-room.ts'
import { app } from '../src/index.ts'
import { generateRoomCode } from '../src/routes/rooms.ts'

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

function createTestEnv(overrides?: Partial<WorkerBindings>): {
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
    ADMIN_PASSCODE: TEST_PASSCODE,
    ...overrides
  }
  return { db, env }
}

function createNamespaceMock(
  handler: (name: string, request: Request) => Promise<Response> | Response
): DurableObjectNamespace {
  return {
    idFromName(name: string) {
      return { toString: () => name } as unknown as DurableObjectId
    },
    get(id: DurableObjectId) {
      const name = id.toString()
      return {
        fetch(input: RequestInfo | URL, init?: RequestInit) {
          const request = input instanceof Request ? input : new Request(input, init)
          return Promise.resolve(handler(name, request))
        }
      } as unknown as DurableObjectStub
    }
  } as unknown as DurableObjectNamespace
}

function makeRoomSummary(overrides: Partial<ActiveRoomSummary> = {}): ActiveRoomSummary {
  const nowMs = Date.now()
  return {
    code: 'ABCD',
    mode: 'coop',
    hostPlayerId: 'slot-1',
    hostPlayerName: 'Léo',
    hostAvatarUrl: null,
    worldSeed: 12345,
    playerCount: 1,
    maxPlayers: PLAYERS_PER_ROOM_MAX,
    endsAt: nowMs + 5 * 60_000,
    remainingMs: 5 * 60_000,
    ...overrides
  }
}

function makePickup(id: string, opened = false): DuelPickup {
  return {
    id,
    kind: 'food',
    x: 300,
    y: 300,
    assetId: null,
    foodEffect: 'turbo',
    opened
  }
}

async function loginAsAdmin(env: WorkerBindings): Promise<string> {
  const response = await app.request(
    'http://localhost/api/admin/login',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passcode: TEST_PASSCODE })
    },
    env
  )
  expect(response.status).toBe(200)
  const setCookie = response.headers.get('set-cookie') ?? ''
  const pair = setCookie.split(';')[0]
  if (!pair) {
    throw new Error('Expected set-cookie header')
  }
  return pair
}

async function unlockFamily(env: WorkerBindings): Promise<string> {
  const response = await app.request(
    'http://localhost/api/family/unlock',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passcode: TEST_PASSCODE })
    },
    env
  )
  expect(response.status).toBe(200)
  const setCookie = response.headers.get('set-cookie') ?? ''
  const pair = setCookie.split(';')[0]
  if (!pair) {
    throw new Error('Expected set-cookie header')
  }
  return pair
}

describe('showPlayerBadges DB column and API wiring', () => {
  it('defaults showPlayerBadges to true and allows toggling via PATCH and reflects in stats', async () => {
    const { db, env } = createTestEnv()
    try {
      const cookie = await loginAsAdmin(env)

      // Auto-provisioned slots default to showPlayerBadges: true.
      const listRes = await app.request('/api/players', { headers: { cookie } }, env)
      expect(listRes.status).toBe(200)
      const listBody = await listRes.json<{ familyUnlocked: boolean; players: unknown[] }>()
      expect(listBody.familyUnlocked).toBe(true)
      expect(listBody.players).toHaveLength(4)
      const slot1 = playerSchema.parse(listBody.players[0])
      expect(slot1.showPlayerBadges).toBe(true)

      // Create player with explicit default.
      const createRes = await app.request(
        '/api/admin/players',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ name: 'Léo', coins: 2 })
        },
        env
      )
      expect(createRes.status).toBe(201)
      const created = playerSchema.parse((await createRes.json<{ player: unknown }>()).player)
      expect(created.showPlayerBadges).toBe(true)

      // Toggle off via PATCH.
      const patchOffRes = await app.request(
        `/api/admin/players/${created.id}`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ showPlayerBadges: false })
        },
        env
      )
      expect(patchOffRes.status).toBe(200)
      const patchedOff = playerSchema.parse((await patchOffRes.json<{ player: unknown }>()).player)
      expect(patchedOff.showPlayerBadges).toBe(false)

      // Coin grant RETURNING preserves showPlayerBadges.
      const grantRes = await app.request(
        `/api/admin/players/${created.id}/coins`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ delta: 1 })
        },
        env
      )
      expect(grantRes.status).toBe(200)
      const afterGrant = playerSchema.parse((await grantRes.json<{ player: unknown }>()).player)
      expect(afterGrant.showPlayerBadges).toBe(false)

      // Stats endpoint returns showPlayerBadges accurately.
      const statsRes = await app.request('/api/admin/stats', { headers: { cookie } }, env)
      expect(statsRes.status).toBe(200)
      const stats = adminStatsResponseSchema.parse(await statsRes.json())
      const entry = stats.players.find((item) => item.player.id === created.id)
      expect(entry?.player.showPlayerBadges).toBe(false)

      // Toggle back on.
      const patchOnRes = await app.request(
        `/api/admin/players/${created.id}`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ showPlayerBadges: true })
        },
        env
      )
      expect(patchOnRes.status).toBe(200)
      const patchedOn = playerSchema.parse((await patchOnRes.json<{ player: unknown }>()).player)
      expect(patchedOn.showPlayerBadges).toBe(true)
    } finally {
      db.close()
    }
  })
})

describe('Rooms API and RoomLobbyDO', () => {
  it('persists active rooms across RoomLobbyDO hibernation/eviction via Durable Object storage', async () => {
    const store = new Map<string, unknown>()
    const ctx = {
      storage: {
        get: (key: string) => Promise.resolve(store.get(key)),
        put: (key: string, value: unknown) => {
          store.set(key, structuredClone(value))
          return Promise.resolve()
        }
      }
    } as unknown as DurableObjectState

    const room = makeRoomSummary({ code: 'WXYZ', hostPlayerId: 'slot-1', hostPlayerName: 'Léo' })
    const lobbyBeforeEviction = new RoomLobbyDO(ctx)
    const upsertRes = await lobbyBeforeEviction.fetch(
      new Request('http://lobby/upsert', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(room)
      })
    )
    expect(upsertRes.status).toBe(200)

    // Simulate Cloudflare evicting the DO and waking a fresh instance with the same storage.
    const lobbyAfterEviction = new RoomLobbyDO(ctx)
    const activeRes = await lobbyAfterEviction.fetch(new Request('http://lobby/active'))
    expect(activeRes.status).toBe(200)
    const activeBody = await activeRes.json<{ rooms: ActiveRoomSummary[] }>()
    expect(activeBody.rooms).toHaveLength(1)
    expect(activeBody.rooms[0]?.code).toBe('WXYZ')

    // Removing the room persists the removal too.
    const removeRes = await lobbyAfterEviction.fetch(
      new Request('http://lobby/remove', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: 'WXYZ' })
      })
    )
    expect(removeRes.status).toBe(200)

    const lobbyAfterRemove = new RoomLobbyDO(ctx)
    const afterRemoveRes = await lobbyAfterRemove.fetch(new Request('http://lobby/active'))
    const afterRemoveBody = await afterRemoveRes.json<{ rooms: ActiveRoomSummary[] }>()
    expect(afterRemoveBody.rooms).toEqual([])
  })

  it('generates valid 4-character uppercase alphanumeric room codes', () => {
    for (let i = 0; i < 30; i++) {
      const code = generateRoomCode()
      expect(roomCodeSchema.safeParse(code).success).toBe(true)
    }
  })

  it('rejects locked room requests with 401 and returns empty rooms when ROOM_LOBBY binding is absent', async () => {
    const { db, env } = createTestEnv()
    try {
      const lockedRes = await app.request('/api/rooms/active', {}, env)
      expect(lockedRes.status).toBe(401)
      await expect(lockedRes.json()).resolves.toMatchObject({ code: 'FAMILY_LOCKED' })

      const cookie = await unlockFamily(env)
      const res = await app.request('/api/rooms/active', { headers: { cookie } }, env)
      expect(res.status).toBe(200)
      await expect(res.json()).resolves.toEqual({ rooms: [] })

      const createRes = await app.request(
        '/api/rooms',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            mode: 'coop',
            sessionId: 'sess-1',
            playerId: 'slot-1',
            playerName: 'Léo',
            worldSeed: 42,
            endsAt: Date.now() + 5 * 60_000
          })
        },
        env
      )
      expect(createRes.status).toBe(503)
    } finally {
      db.close()
    }
  })

  it('creates rooms, registers them in RoomLobbyDO, and filters > 60s remaining and open slots', async () => {
    const lobby = new RoomLobbyDO()
    const initializedCodes: string[] = []
    const roomLobbyNs = createNamespaceMock((_name, request) => lobby.fetch(request))
    const gameRoomsNs = createNamespaceMock((name, request) => {
      if (request.method === 'POST' && new URL(request.url).pathname === '/init') {
        initializedCodes.push(name)
        return Response.json({ ok: true })
      }
      return Response.json({ error: 'unexpected' }, { status: 404 })
    })

    const { db, env } = createTestEnv({
      GAME_ROOMS: gameRoomsNs,
      ROOM_LOBBY: roomLobbyNs
    })
    try {
      const cookie = await unlockFamily(env)
      const nowMs = Date.now()

      // Reject expired session endsAt.
      const expiredCreate = await app.request(
        '/api/rooms',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            mode: 'coop',
            sessionId: 'sess-old',
            playerId: 'slot-1',
            playerName: 'Léo',
            worldSeed: 1,
            endsAt: nowMs - 1_000
          })
        },
        env
      )
      expect(expiredCreate.status).toBe(400)

      // Create a valid room via POST /api/rooms.
      const createRes = await app.request(
        '/api/rooms',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            mode: 'duel',
            sessionId: 'sess-1',
            playerId: 'slot-1',
            playerName: 'Mina',
            worldSeed: 777,
            endsAt: nowMs + 5 * 60_000
          })
        },
        env
      )
      expect(createRes.status).toBe(201)
      const createdBody = await createRes.json<{ room: unknown }>()
      const createdRoom = activeRoomSummarySchema.parse(createdBody.room)
      expect(initializedCodes).toEqual([createdRoom.code])
      expect(createdRoom.mode).toBe('duel')
      expect(createdRoom.playerCount).toBe(1)

      // Seed ineligible rooms directly into RoomLobbyDO.
      await lobby.fetch(
        new Request('http://lobby/upsert', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(
            makeRoomSummary({
              code: 'SOON',
              endsAt: nowMs + ROOM_JOIN_MIN_REMAINING_MS - 1_000,
              remainingMs: ROOM_JOIN_MIN_REMAINING_MS - 1_000
            })
          )
        })
      )
      await lobby.fetch(
        new Request('http://lobby/upsert', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(
            makeRoomSummary({
              code: 'FULL',
              playerCount: PLAYERS_PER_ROOM_MAX
            })
          )
        })
      )
      await lobby.fetch(
        new Request('http://lobby/upsert', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(
            makeRoomSummary({
              code: 'EMPT',
              playerCount: 0
            })
          )
        })
      )

      const activeRes = await app.request('/api/rooms/active', { headers: { cookie } }, env)
      expect(activeRes.status).toBe(200)
      const activeBody = await activeRes.json<{ rooms: ActiveRoomSummary[] }>()
      expect(activeBody.rooms.map((room) => room.code)).toEqual([createdRoom.code])

      // Remove room and verify lobby empties.
      await lobby.fetch(
        new Request('http://lobby/remove', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code: createdRoom.code })
        })
      )
      const afterRemove = await app.request('/api/rooms/active', { headers: { cookie } }, env)
      await expect(afterRemove.json()).resolves.toEqual({ rooms: [] })
    } finally {
      db.close()
    }
  })

  it('validates room code and WebSocket upgrade header on GET /api/rooms/:code/ws', async () => {
    const forwarded: string[] = []
    const gameRoomsNs = createNamespaceMock((name) => {
      forwarded.push(name)
      return new Response('ok', { status: 200 })
    })
    const { db, env } = createTestEnv({ GAME_ROOMS: gameRoomsNs })
    try {
      const cookie = await unlockFamily(env)
      const badCode = await app.request(
        '/api/rooms/bad!/ws',
        { headers: { upgrade: 'websocket', cookie } },
        env
      )
      expect(badCode.status).toBe(400)

      const noUpgrade = await app.request('/api/rooms/AB12/ws', { headers: { cookie } }, env)
      expect(noUpgrade.status).toBe(426)

      const validUpgrade = await app.request(
        '/api/rooms/ab12/ws',
        { headers: { upgrade: 'websocket', cookie } },
        env
      )
      expect(validUpgrade.status).toBe(200)
      expect(forwarded).toEqual(['AB12'])
    } finally {
      db.close()
    }
  })

  it('filters joinable rooms purely by > 60s remaining and open capacity', () => {
    const nowMs = 1_000_000
    const rooms = [
      makeRoomSummary({ code: 'EXAC', endsAt: nowMs + ROOM_JOIN_MIN_REMAINING_MS }),
      makeRoomSummary({ code: 'OK01', endsAt: nowMs + ROOM_JOIN_MIN_REMAINING_MS + 1 }),
      makeRoomSummary({ code: 'OK02', endsAt: nowMs + 180_000 }),
      makeRoomSummary({ code: 'FULL', endsAt: nowMs + 180_000, playerCount: 4 }),
      makeRoomSummary({ code: 'ZERO', endsAt: nowMs + 180_000, playerCount: 0 })
    ]
    const filtered = filterJoinableRooms(rooms, nowMs)
    expect(filtered.map((room) => room.code)).toEqual(['OK02', 'OK01'])
  })
})

describe('Slot allocation and authoritative duel transitions', () => {
  it('allocates the lowest free player slot up to PLAYERS_PER_ROOM_MAX', () => {
    expect(allocateLowestSlot(new Set())).toBe(0)
    expect(allocateLowestSlot(new Set([0, 2]))).toBe(1)
    expect(allocateLowestSlot(new Set([0, 1, 2]))).toBe(3)
    expect(allocateLowestSlot(new Set([0, 1, 2, 3]))).toBeNull()
  })

  it('enforces duel i-frames, round wins, match wins, and rematch reset', () => {
    let duel = createInitialDuelState()
    duel = addDuelPlayer(duel, 'p1', 'Léo', PLAYER_SLOT_COLORS[0])
    duel = addDuelPlayer(duel, 'p2', 'Mina', PLAYER_SLOT_COLORS[1])
    expect(duel.phase).toBe('waiting')

    // Hits ignored while waiting.
    const waitingHit = applyDuelHit(duel, 'p1', 'p2', 1, 100, 0, 1_000)
    expect(waitingHit.accepted).toBe(false)

    // Countdown -> fighting via alarm.
    const started = startDuelCountdown(duel, 1_000)
    expect(started.duel.phase).toBe('countdown')
    expect(started.duel.countdownSec).toBe(3)

    const tick1 = advanceDuelAlarm(started.duel, started.countdownEndsAtMs, 2_000, () => [])
    expect(tick1.duel.phase).toBe('countdown')
    expect(tick1.duel.countdownSec).toBe(2)

    const fight = advanceDuelAlarm(tick1.duel, tick1.countdownEndsAtMs, 4_000, (count) =>
      Array.from({ length: count }, (_, idx) => makePickup(`pk-${String(idx)}`))
    )
    expect(fight.duel.phase).toBe('fighting')
    expect(fight.duel.pickups).toHaveLength(2)

    duel = fight.duel

    // Self-hit rejected.
    expect(applyDuelHit(duel, 'p1', 'p1', 1, 10, 0, 5_000).accepted).toBe(false)

    // Valid hit decrements hearts and activates 600 ms i-frames.
    const hit1 = applyDuelHit(duel, 'p1', 'p2', 2, 120, -40, 5_000)
    expect(hit1.accepted).toBe(true)
    expect(hit1.duel.scores.find((s) => s.clientId === 'p2')?.hearts).toBe(DUEL_HEARTS_MAX - 2)
    expect(hit1.lastHit).toEqual({ attackerId: 'p1', targetId: 'p2', knockX: 120, knockY: -40 })

    // Hit during i-frames is rejected.
    const blockedHit = applyDuelHit(hit1.duel, 'p1', 'p2', 2, 120, -40, 5_000 + DUEL_INVULN_MS - 1)
    expect(blockedHit.accepted).toBe(false)

    // Follow-up hits after i-frames knock out p2 and award round 1 win.
    const hit2 = applyDuelHit(hit1.duel, 'p1', 'p2', 2, 120, -40, 5_000 + DUEL_INVULN_MS)
    expect(hit2.accepted).toBe(true)
    const hit3 = applyDuelHit(hit2.duel, 'p1', 'p2', 1, 120, -40, 5_000 + DUEL_INVULN_MS * 2)
    expect(hit3.accepted).toBe(true)
    expect(hit3.duel.phase).toBe('round_over')
    expect(hit3.duel.roundWinnerId).toBe('p1')
    expect(hit3.duel.scores.find((s) => s.clientId === 'p1')?.roundsWon).toBe(1)

    // Round-over alarm moves to round 2 countdown, then fighting.
    const r2Countdown = advanceDuelAlarm(hit3.duel, null, 10_000, () => [])
    expect(r2Countdown.duel.phase).toBe('countdown')
    expect(r2Countdown.duel.roundNumber).toBe(2)

    const r2Fight = advanceDuelAlarm(
      r2Countdown.duel,
      r2Countdown.countdownEndsAtMs,
      13_000,
      () => []
    )
    expect(r2Fight.duel.phase).toBe('fighting')
    expect(r2Fight.duel.scores.find((s) => s.clientId === 'p2')?.hearts).toBe(DUEL_HEARTS_MAX)

    // Win round 2 -> match_over!
    let r2 = r2Fight.duel
    r2 = applyDuelHit(r2, 'p1', 'p2', 2, 10, 0, 14_000).duel
    r2 = applyDuelHit(r2, 'p1', 'p2', 2, 10, 0, 15_000).duel
    const matchEnd = applyDuelHit(r2, 'p1', 'p2', 1, 10, 0, 16_000)
    expect(matchEnd.duel.phase).toBe('match_over')
    expect(matchEnd.duel.matchWinnerId).toBe('p1')
    expect(matchEnd.duel.scores.find((s) => s.clientId === 'p1')?.roundsWon).toBe(
      DUEL_ROUNDS_TO_WIN
    )

    // Rematch resets rounds and hearts and starts countdown.
    const rematch = applyDuelRematch(matchEnd.duel, 20_000)
    expect(rematch.duel.phase).toBe('countdown')
    expect(rematch.duel.roundNumber).toBe(1)
    expect(rematch.duel.matchWinnerId).toBeNull()
    expect(
      rematch.duel.scores.every((s) => s.roundsWon === 0 && s.hearts === DUEL_HEARTS_MAX)
    ).toBe(true)

    // Dropping below 2 players reverts active duel back to waiting.
    const afterLeave = removeDuelPlayer(rematch.duel, 'p2')
    expect(afterLeave.phase).toBe('waiting')
    expect(afterLeave.scores).toHaveLength(1)
  })

  it('prevents double-pickup and caps spawned pickups during fighting', () => {
    let duel = createInitialDuelState()
    duel = addDuelPlayer(duel, 'p1', 'Léo', PLAYER_SLOT_COLORS[0])
    duel = addDuelPlayer(duel, 'p2', 'Mina', PLAYER_SLOT_COLORS[1])
    duel = {
      ...duel,
      phase: 'fighting',
      pickups: [makePickup('pk-1')]
    }

    const firstClaim = applyDuelPickup(duel, 'p1', 'pk-1')
    expect(firstClaim.accepted).toBe(true)
    expect(firstClaim.duel.pickups[0]?.opened).toBe(true)

    const secondClaim = applyDuelPickup(firstClaim.duel, 'p2', 'pk-1')
    expect(secondClaim.accepted).toBe(false)

    // Unknown pickup rejected.
    expect(applyDuelPickup(firstClaim.duel, 'p1', 'missing').accepted).toBe(false)

    // Periodic alarm adds pickups up to DUEL_PICKUPS_ACTIVE_MAX and keeps list <= DUEL_PICKUPS_LIST_MAX.
    let state = {
      ...duel,
      pickups: Array.from({ length: DUEL_PICKUPS_LIST_MAX }, (_, idx) =>
        makePickup(`old-${String(idx)}`, true)
      )
    }
    for (let i = 0; i < DUEL_PICKUPS_ACTIVE_MAX + 2; i++) {
      const next = advanceDuelAlarm(state, null, 1_000 + i * 8_000, () => [
        makePickup(`fresh-${String(i)}`)
      ])
      state = next.duel
    }
    expect(state.pickups.filter((pickup) => !pickup.opened).length).toBe(DUEL_PICKUPS_ACTIVE_MAX)
    expect(state.pickups.length).toBeLessThanOrEqual(DUEL_PICKUPS_LIST_MAX)
  })
})
