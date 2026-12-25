// Server-enforced arcade coin spending, active session resume/query, and stats reporting endpoints.
import {
  type ActiveSession,
  SESSION_STATS_GRACE_MS,
  sessionStatsDeltaSchema,
  startSessionInputSchema
} from '@gaspacho/shared'
import { and, desc, eq, gt, isNull } from 'drizzle-orm'
import { Hono } from 'hono'

import type { AppEnv } from '../env.ts'

import { type AppDb, createDb, players, sessions } from '../db/index.ts'
import { requireFamily } from './auth.ts'

const MS_PER_MINUTE = 60_000

type SessionRowRaw = {
  id: string
  player_id: string
  world_seed: number
  starts_at: number
  ends_at: number
}

type CoinsRowRaw = {
  coins: number
}

export const sessionRoutes = new Hono<AppEnv>()

sessionRoutes.use('*', requireFamily)

sessionRoutes.post('/start', async (c) => {
  const body: unknown = await c.req.json().catch(() => null)
  const parsed = startSessionInputSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ error: 'Invalid session start payload', code: 'INVALID_INPUT' }, 400)
  }

  const db = createDb(c.env.DB)
  const { playerId } = parsed.data
  const player = await findActivePlayer(db, playerId)
  if (!player) {
    return c.json({ error: 'Player not found', code: 'NOT_FOUND' }, 404)
  }

  const nowMs = Date.now()
  const existingSession = await findActiveSession(db, playerId, nowMs)
  if (existingSession) {
    return c.json(toActiveSession(existingSession, player.coins, nowMs, true), 200)
  }

  // Insert session only if player is active, has a coin, and has no unexpired session,
  // then decrement coins and log the audit row inside the same atomic D1 batch.
  const sessionId = crypto.randomUUID()
  const worldSeed = generateWorldSeed()
  const eventId = crypto.randomUUID()

  const insertSessionStatement = c.env.DB.prepare(
    `INSERT INTO sessions (id, player_id, world_seed, starts_at, ends_at, ended_at)
     SELECT ?, id, ?, ?, ? + session_minutes * ?, NULL
     FROM players
     WHERE id = ?
       AND archived_at IS NULL
       AND coins > 0
       AND NOT EXISTS (
         SELECT 1 FROM sessions
         WHERE player_id = ? AND ended_at IS NULL AND ends_at > ?
       )
     RETURNING id, player_id, world_seed, starts_at, ends_at`
  ).bind(sessionId, worldSeed, nowMs, nowMs, MS_PER_MINUTE, playerId, playerId, nowMs)

  const decrementCoinsStatement = c.env.DB.prepare(
    `UPDATE players
     SET coins = coins - 1
     WHERE id = ? AND EXISTS (SELECT 1 FROM sessions WHERE id = ?)
     RETURNING coins`
  ).bind(playerId, sessionId)

  const insertCoinEventStatement = c.env.DB.prepare(
    `INSERT INTO coin_events (id, player_id, delta, note, created_at)
     SELECT ?, ?, -1, ?, ?
     WHERE EXISTS (SELECT 1 FROM sessions WHERE id = ?)`
  ).bind(eventId, playerId, 'Session start', nowMs, sessionId)

  const [insertResult, updateResult] = await c.env.DB.batch([
    insertSessionStatement,
    decrementCoinsStatement,
    insertCoinEventStatement
  ])

  const createdRow = insertResult?.results[0] as SessionRowRaw | undefined
  const updatedCoinsRow = updateResult?.results[0] as CoinsRowRaw | undefined
  if (createdRow && updatedCoinsRow) {
    return c.json(
      toActiveSession(
        {
          id: createdRow.id,
          playerId: createdRow.player_id,
          worldSeed: createdRow.world_seed,
          startsAt: createdRow.starts_at,
          endsAt: createdRow.ends_at
        },
        updatedCoinsRow.coins,
        nowMs,
        false
      ),
      201
    )
  }

  // Re-check state after a skipped batch to distinguish concurrent resume, archive, and empty jar.
  const latestPlayer = await findActivePlayer(db, playerId)
  if (!latestPlayer) {
    return c.json({ error: 'Player not found', code: 'NOT_FOUND' }, 404)
  }
  const racedSession = await findActiveSession(db, playerId, nowMs)
  if (racedSession) {
    return c.json(toActiveSession(racedSession, latestPlayer.coins, nowMs, true), 200)
  }
  return c.json({ error: 'Not enough coins', code: 'NO_COINS' }, 402)
})

sessionRoutes.get('/current', async (c) => {
  const parsed = startSessionInputSchema.safeParse({ playerId: c.req.query('playerId') })
  if (!parsed.success) {
    return c.json({ error: 'Missing or invalid playerId', code: 'INVALID_INPUT' }, 400)
  }

  const db = createDb(c.env.DB)
  const { playerId } = parsed.data
  const player = await findActivePlayer(db, playerId)
  if (!player) {
    return c.json({ session: null })
  }

  const nowMs = Date.now()
  const activeSession = await findActiveSession(db, playerId, nowMs)
  if (!activeSession) {
    return c.json({ session: null })
  }

  return c.json({ session: toActiveSession(activeSession, player.coins, nowMs, true) })
})

sessionRoutes.post('/:id/stats', async (c) => {
  const sessionId = c.req.param('id').trim()
  if (sessionId.length === 0) {
    return c.json({ error: 'Invalid session id', code: 'INVALID_ID' }, 400)
  }

  const body: unknown = await c.req.json().catch(() => null)
  const parsed = sessionStatsDeltaSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ error: 'Invalid session stats payload', code: 'INVALID_INPUT' }, 400)
  }

  const db = createDb(c.env.DB)
  const data = parsed.data
  const [session] = await db
    .select()
    .from(sessions)
    .where(and(eq(sessions.id, sessionId), eq(sessions.playerId, data.playerId)))
    .limit(1)

  if (!session) {
    return c.json({ error: 'Session not found', code: 'NOT_FOUND' }, 404)
  }

  const nowMs = Date.now()
  if (nowMs > session.endsAt + SESSION_STATS_GRACE_MS) {
    return c.json({ error: 'Session stats window closed', code: 'SESSION_EXPIRED' }, 409)
  }

  const maxPlayTimeMs = Math.max(0, session.endsAt - session.startsAt) + SESSION_STATS_GRACE_MS
  const endedAtValue = data.ended ? nowMs : null

  await c.env.DB.prepare(
    `UPDATE sessions
     SET play_time_ms = MIN(?, play_time_ms + ?),
         geode_time_ms = MIN(MIN(?, play_time_ms + ?), geode_time_ms + ?),
         enemies_killed = enemies_killed + ?,
         boss_killed = boss_killed + ?,
         food_eaten = food_eaten + ?,
         random_events_seen = random_events_seen + ?,
         weather_events_seen = weather_events_seen + ?,
         boons_collected = boons_collected + ?,
         crystals_collected = crystals_collected + ?,
         weapons_picked = weapons_picked + ?,
         mounts_ridden = mounts_ridden + ?,
         chaos_triggered = chaos_triggered + ?,
         hero_name = COALESCE(?, hero_name),
         ended_at = COALESCE(ended_at, ?)
     WHERE id = ? AND player_id = ?`
  )
    .bind(
      maxPlayTimeMs,
      data.playTimeMsDelta,
      maxPlayTimeMs,
      data.playTimeMsDelta,
      data.geodeTimeMsDelta,
      data.enemiesKilledDelta,
      data.bossKilledDelta,
      data.foodEatenDelta,
      data.randomEventsSeenDelta,
      data.weatherEventsSeenDelta,
      data.boonsCollectedDelta,
      data.crystalsCollectedDelta,
      data.weaponsPickedDelta,
      data.mountsRiddenDelta,
      data.chaosTriggeredDelta,
      data.heroName ?? null,
      endedAtValue,
      sessionId,
      data.playerId
    )
    .run()

  return c.json({ ok: true })
})

async function findActivePlayer(
  db: AppDb,
  playerId: string
): Promise<typeof players.$inferSelect | null> {
  const [player] = await db
    .select()
    .from(players)
    .where(and(eq(players.id, playerId), isNull(players.archivedAt)))
    .limit(1)
  return player ?? null
}

async function findActiveSession(
  db: AppDb,
  playerId: string,
  nowMs: number
): Promise<typeof sessions.$inferSelect | null> {
  const [session] = await db
    .select()
    .from(sessions)
    .where(
      and(eq(sessions.playerId, playerId), isNull(sessions.endedAt), gt(sessions.endsAt, nowMs))
    )
    .orderBy(desc(sessions.endsAt))
    .limit(1)
  return session ?? null
}

function toActiveSession(
  row: Pick<typeof sessions.$inferSelect, 'endsAt' | 'id' | 'playerId' | 'startsAt' | 'worldSeed'>,
  coinsRemaining: number,
  nowMs: number,
  resumed: boolean
): ActiveSession {
  return {
    sessionId: row.id,
    playerId: row.playerId,
    worldSeed: row.worldSeed,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    remainingMs: Math.max(0, row.endsAt - nowMs),
    durationMs: row.endsAt - row.startsAt,
    coinsRemaining,
    resumed
  }
}

function generateWorldSeed(): number {
  const buffer = new Uint32Array(1)
  crypto.getRandomValues(buffer)
  // Keep seeds strictly positive within signed 32-bit bounds for deterministic cross-runtime parity.
  const value = (buffer[0] ?? 1) & 0x7fffffff
  return value === 0 ? 1 : value
}
