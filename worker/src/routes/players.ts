// Fixed 4-slot player listing, admin renaming/updates, and atomic coin grants.
import {
  createPlayerInputSchema,
  grantCoinsInputSchema,
  type Player,
  PLAYER_SLOTS_MAX,
  SESSION_MINUTES_DEFAULT,
  updatePlayerInputSchema
} from '@gaspacho/shared'
import { asc, eq, isNull } from 'drizzle-orm'
import { Hono } from 'hono'

import type { AppEnv } from '../env.ts'

import { type AppDb, assets, coinEvents, createDb, players } from '../db/index.ts'
import { requireAdmin } from './auth.ts'

const DEFAULT_SLOT_NAMES = ['Joueur 1', 'Joueur 2', 'Joueur 3', 'Joueur 4'] as const

type PlayerRowRaw = {
  id: string
  name: string
  avatar_asset_id: string | null
  coins: number
  session_minutes: number
  created_at: number
  archived_at: number | null
}

export const playerRoutes = new Hono<AppEnv>()
export const adminPlayerRoutes = new Hono<AppEnv>()

playerRoutes.get('/', async (c) => {
  const db = createDb(c.env.DB)
  const rows = await ensurePlayerSlots(db)
  return c.json({ players: rows.map(toPlayer) })
})

adminPlayerRoutes.use('*', requireAdmin)

adminPlayerRoutes.get('/', async (c) => {
  const db = createDb(c.env.DB)
  const rows = await ensurePlayerSlots(db)
  return c.json({ players: rows.map(toPlayer) })
})

adminPlayerRoutes.post('/', async (c) => {
  const body: unknown = await c.req.json().catch(() => null)
  const parsed = createPlayerInputSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ error: 'Invalid player payload', code: 'INVALID_INPUT' }, 400)
  }

  const db = createDb(c.env.DB)
  const avatarAssetId = parsed.data.avatarAssetId ?? null
  if (avatarAssetId !== null && !(await assetExists(db, avatarAssetId))) {
    return c.json({ error: 'Avatar asset not found', code: 'INVALID_AVATAR' }, 400)
  }

  const nowMs = Date.now()
  const playerId = crypto.randomUUID()
  const insertPlayer = db.insert(players).values({
    id: playerId,
    name: parsed.data.name,
    avatarAssetId,
    coins: parsed.data.coins,
    sessionMinutes: parsed.data.sessionMinutes,
    createdAt: nowMs,
    archivedAt: null
  })

  if (parsed.data.coins > 0) {
    const insertEvent = db.insert(coinEvents).values({
      id: crypto.randomUUID(),
      playerId,
      delta: parsed.data.coins,
      note: 'Initial balance',
      createdAt: nowMs
    })
    await db.batch([insertPlayer, insertEvent])
  } else {
    await insertPlayer
  }

  const player: Player = {
    id: playerId,
    name: parsed.data.name,
    avatarAssetId,
    coins: parsed.data.coins,
    sessionMinutes: parsed.data.sessionMinutes,
    createdAt: nowMs,
    archivedAt: null
  }
  return c.json({ player }, 201)
})

adminPlayerRoutes.patch('/:id', async (c) => {
  const playerId = c.req.param('id')
  const body: unknown = await c.req.json().catch(() => null)
  const parsed = updatePlayerInputSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ error: 'Invalid player update payload', code: 'INVALID_INPUT' }, 400)
  }

  const db = createDb(c.env.DB)
  if (parsed.data.avatarAssetId !== undefined && parsed.data.avatarAssetId !== null) {
    if (!(await assetExists(db, parsed.data.avatarAssetId))) {
      return c.json({ error: 'Avatar asset not found', code: 'INVALID_AVATAR' }, 400)
    }
  }

  const updates: Partial<typeof players.$inferInsert> = {}
  if (parsed.data.name !== undefined) {
    updates.name = parsed.data.name
  }
  if (parsed.data.avatarAssetId !== undefined) {
    updates.avatarAssetId = parsed.data.avatarAssetId
  }
  if (parsed.data.sessionMinutes !== undefined) {
    updates.sessionMinutes = parsed.data.sessionMinutes
  }
  if (parsed.data.archived !== undefined) {
    updates.archivedAt = parsed.data.archived ? Date.now() : null
  }

  if (Object.keys(updates).length === 0) {
    const [existing] = await db.select().from(players).where(eq(players.id, playerId)).limit(1)
    if (!existing) {
      return c.json({ error: 'Player not found', code: 'NOT_FOUND' }, 404)
    }
    return c.json({ player: toPlayer(existing) })
  }

  const [updated] = await db
    .update(players)
    .set(updates)
    .where(eq(players.id, playerId))
    .returning()
  if (!updated) {
    return c.json({ error: 'Player not found', code: 'NOT_FOUND' }, 404)
  }

  return c.json({ player: toPlayer(updated) })
})

adminPlayerRoutes.post('/:id/coins', async (c) => {
  const playerId = c.req.param('id')
  const body: unknown = await c.req.json().catch(() => null)
  const parsed = grantCoinsInputSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ error: 'Invalid coin grant payload', code: 'INVALID_INPUT' }, 400)
  }

  const nowMs = Date.now()
  const eventId = crypto.randomUUID()
  const { delta, note } = parsed.data

  // Record the clamped delta before updating so ledger and balance stay atomic inside one D1 batch.
  const insertEventStatement = c.env.DB.prepare(
    `INSERT INTO coin_events (id, player_id, delta, note, created_at)
     SELECT ?, id, MAX(0, coins + ?) - coins, ?, ?
     FROM players
     WHERE id = ? AND MAX(0, coins + ?) - coins != 0`
  ).bind(eventId, delta, note ?? null, nowMs, playerId, delta)

  const updatePlayerStatement = c.env.DB.prepare(
    `UPDATE players
     SET coins = MAX(0, coins + ?)
     WHERE id = ?
     RETURNING id, name, avatar_asset_id, coins, session_minutes, created_at, archived_at`
  ).bind(delta, playerId)

  const [, updateResult] = await c.env.DB.batch([insertEventStatement, updatePlayerStatement])
  const updatedRow = updateResult?.results[0] as PlayerRowRaw | undefined
  if (!updatedRow) {
    return c.json({ error: 'Player not found', code: 'NOT_FOUND' }, 404)
  }

  return c.json({ player: rawRowToPlayer(updatedRow) })
})

/**
 * Guarantees the 4 fixed multiplayer-ready player slots exist while preserving any
 * previously created players (and their coins/sessions) in slot order.
 */
async function ensurePlayerSlots(db: AppDb): Promise<(typeof players.$inferSelect)[]> {
  const existing = await db
    .select()
    .from(players)
    .where(isNull(players.archivedAt))
    .orderBy(asc(players.createdAt))

  if (existing.length >= PLAYER_SLOTS_MAX) {
    return existing.slice(0, PLAYER_SLOTS_MAX)
  }

  const allRows = await db.select({ id: players.id }).from(players)
  const takenIds = new Set(allRows.map((row) => row.id))
  const baseMs = Math.max(Date.now(), (existing[existing.length - 1]?.createdAt ?? 0) + 1)
  const missingCount = PLAYER_SLOTS_MAX - existing.length

  let createdOffset = 0
  for (let slotIdx = 0; slotIdx < PLAYER_SLOTS_MAX && createdOffset < missingCount; slotIdx++) {
    const slotId = `slot-${String(slotIdx + 1)}`
    if (takenIds.has(slotId)) continue
    const slotNumber = existing.length + createdOffset + 1
    const defaultName = DEFAULT_SLOT_NAMES[slotNumber - 1] ?? `Joueur ${String(slotNumber)}`
    await db
      .insert(players)
      .values({
        archivedAt: null,
        avatarAssetId: null,
        coins: 0,
        createdAt: baseMs + createdOffset,
        id: slotId,
        name: defaultName,
        sessionMinutes: SESSION_MINUTES_DEFAULT
      })
      .onConflictDoNothing()
    takenIds.add(slotId)
    createdOffset += 1
  }

  const filled = await db
    .select()
    .from(players)
    .where(isNull(players.archivedAt))
    .orderBy(asc(players.createdAt))
  return filled.slice(0, PLAYER_SLOTS_MAX)
}

async function assetExists(db: AppDb, assetId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: assets.id })
    .from(assets)
    .where(eq(assets.id, assetId))
    .limit(1)
  return row !== undefined
}

function toPlayer(row: typeof players.$inferSelect): Player {
  return {
    id: row.id,
    name: row.name,
    avatarAssetId: row.avatarAssetId,
    coins: row.coins,
    sessionMinutes: row.sessionMinutes,
    createdAt: row.createdAt,
    archivedAt: row.archivedAt
  }
}

function rawRowToPlayer(row: PlayerRowRaw): Player {
  return {
    id: row.id,
    name: row.name,
    avatarAssetId: row.avatar_asset_id,
    coins: row.coins,
    sessionMinutes: row.session_minutes,
    createdAt: row.created_at,
    archivedAt: row.archived_at
  }
}
