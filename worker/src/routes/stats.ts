// Admin-only gameplay statistics and coin ledger history endpoints.
import {
  ADMIN_STATS_COIN_EVENTS_MAX,
  ADMIN_STATS_SESSIONS_MAX,
  type AdminStatsResponse,
  type CoinEvent,
  type Player,
  PLAYER_SLOTS_MAX,
  type PlayerAggregatedStats,
  type SessionStats
} from '@gaspacho/shared'
import { asc } from 'drizzle-orm'
import { Hono } from 'hono'

import type { AppEnv } from '../env.ts'

import { createDb, players } from '../db/index.ts'
import { requireAdmin } from './auth.ts'

const MEDIA_PREFIX = '/media/'

type SessionAggregateRow = {
  player_id: string
  games_played: number
  play_time_ms: number
  geode_time_ms: number
  enemies_killed: number
  boss_killed: number
  food_eaten: number
  random_events_seen: number
  weather_events_seen: number
  boons_collected: number
  crystals_collected: number
  weapons_picked: number
  mounts_ridden: number
  chaos_triggered: number
  last_played_at: number | null
}

type CoinAggregateRow = {
  player_id: string
  coins_given: number
  coins_spent: number
}

type SessionListRow = {
  id: string
  player_id: string
  player_name: string
  world_seed: number
  starts_at: number
  ends_at: number
  ended_at: number | null
  hero_name: string | null
  play_time_ms: number
  geode_time_ms: number
  enemies_killed: number
  boss_killed: number
  food_eaten: number
  random_events_seen: number
  weather_events_seen: number
  boons_collected: number
  crystals_collected: number
  weapons_picked: number
  mounts_ridden: number
  chaos_triggered: number
}

type CoinEventListRow = {
  id: string
  player_id: string
  player_name: string
  delta: number
  note: string | null
  created_at: number
}

export const adminStatsRoutes = new Hono<AppEnv>()

adminStatsRoutes.use('*', requireAdmin)

adminStatsRoutes.get('/', async (c) => {
  const rawPlayerId = c.req.query('playerId')?.trim()
  const playerIdFilter = rawPlayerId && rawPlayerId.length > 0 ? rawPlayerId : null
  const db = createDb(c.env.DB)

  const allPlayers = await db.select().from(players).orderBy(asc(players.createdAt))

  const sessionAggStatement = c.env.DB.prepare(
    `SELECT
       player_id,
       COUNT(*) AS games_played,
       COALESCE(SUM(play_time_ms), 0) AS play_time_ms,
       COALESCE(SUM(geode_time_ms), 0) AS geode_time_ms,
       COALESCE(SUM(enemies_killed), 0) AS enemies_killed,
       COALESCE(SUM(boss_killed), 0) AS boss_killed,
       COALESCE(SUM(food_eaten), 0) AS food_eaten,
       COALESCE(SUM(random_events_seen), 0) AS random_events_seen,
       COALESCE(SUM(weather_events_seen), 0) AS weather_events_seen,
       COALESCE(SUM(boons_collected), 0) AS boons_collected,
       COALESCE(SUM(crystals_collected), 0) AS crystals_collected,
       COALESCE(SUM(weapons_picked), 0) AS weapons_picked,
       COALESCE(SUM(mounts_ridden), 0) AS mounts_ridden,
       COALESCE(SUM(chaos_triggered), 0) AS chaos_triggered,
       MAX(starts_at) AS last_played_at
     FROM sessions
     GROUP BY player_id`
  )

  const coinAggStatement = c.env.DB.prepare(
    `SELECT
       player_id,
       COALESCE(SUM(CASE WHEN delta > 0 THEN delta ELSE 0 END), 0) AS coins_given,
       COALESCE(SUM(CASE WHEN delta < 0 THEN -delta ELSE 0 END), 0) AS coins_spent
     FROM coin_events
     GROUP BY player_id`
  )

  const sessionsListStatement = playerIdFilter
    ? c.env.DB.prepare(
        `SELECT
           s.id,
           s.player_id,
           p.name AS player_name,
           s.world_seed,
           s.starts_at,
           s.ends_at,
           s.ended_at,
           s.hero_name,
           s.play_time_ms,
           s.geode_time_ms,
           s.enemies_killed,
           s.boss_killed,
           s.food_eaten,
           s.random_events_seen,
           s.weather_events_seen,
           s.boons_collected,
           s.crystals_collected,
           s.weapons_picked,
           s.mounts_ridden,
           s.chaos_triggered
         FROM sessions s
         INNER JOIN players p ON p.id = s.player_id
         WHERE s.player_id = ?
         ORDER BY s.starts_at DESC
         LIMIT ?`
      ).bind(playerIdFilter, ADMIN_STATS_SESSIONS_MAX)
    : c.env.DB.prepare(
        `SELECT
           s.id,
           s.player_id,
           p.name AS player_name,
           s.world_seed,
           s.starts_at,
           s.ends_at,
           s.ended_at,
           s.hero_name,
           s.play_time_ms,
           s.geode_time_ms,
           s.enemies_killed,
           s.boss_killed,
           s.food_eaten,
           s.random_events_seen,
           s.weather_events_seen,
           s.boons_collected,
           s.crystals_collected,
           s.weapons_picked,
           s.mounts_ridden,
           s.chaos_triggered
         FROM sessions s
         INNER JOIN players p ON p.id = s.player_id
         ORDER BY s.starts_at DESC
         LIMIT ?`
      ).bind(ADMIN_STATS_SESSIONS_MAX)

  const coinEventsStatement = playerIdFilter
    ? c.env.DB.prepare(
        `SELECT
           ce.id,
           ce.player_id,
           p.name AS player_name,
           ce.delta,
           ce.note,
           ce.created_at
         FROM coin_events ce
         INNER JOIN players p ON p.id = ce.player_id
         WHERE ce.player_id = ?
         ORDER BY ce.created_at DESC
         LIMIT ?`
      ).bind(playerIdFilter, ADMIN_STATS_COIN_EVENTS_MAX)
    : c.env.DB.prepare(
        `SELECT
           ce.id,
           ce.player_id,
           p.name AS player_name,
           ce.delta,
           ce.note,
           ce.created_at
         FROM coin_events ce
         INNER JOIN players p ON p.id = ce.player_id
         ORDER BY ce.created_at DESC
         LIMIT ?`
      ).bind(ADMIN_STATS_COIN_EVENTS_MAX)

  const [sessionAggResult, coinAggResult, sessionsListResult, coinEventsResult] =
    await c.env.DB.batch([
      sessionAggStatement,
      coinAggStatement,
      sessionsListStatement,
      coinEventsStatement
    ])

  const sessionAggByPlayer = new Map<string, SessionAggregateRow>()
  for (const row of (sessionAggResult?.results ?? []) as SessionAggregateRow[]) {
    sessionAggByPlayer.set(row.player_id, row)
  }

  const coinAggByPlayer = new Map<string, CoinAggregateRow>()
  for (const row of (coinAggResult?.results ?? []) as CoinAggregateRow[]) {
    coinAggByPlayer.set(row.player_id, row)
  }

  let activeSlotCursor = 0
  const aggregatedPlayers: PlayerAggregatedStats[] = []
  for (const row of allPlayers) {
    const slotNumber =
      row.archivedAt === null && activeSlotCursor < PLAYER_SLOTS_MAX ? ++activeSlotCursor : null
    const sAgg = sessionAggByPlayer.get(row.id)
    const cAgg = coinAggByPlayer.get(row.id)

    // Keep all active slots, plus any archived player that has historical sessions or coin events.
    if (slotNumber === null && !sAgg && !cAgg) {
      continue
    }

    aggregatedPlayers.push({
      boonsCollected: sAgg?.boons_collected ?? 0,
      bossKilled: sAgg?.boss_killed ?? 0,
      chaosTriggered: sAgg?.chaos_triggered ?? 0,
      coinsGiven: cAgg?.coins_given ?? 0,
      coinsSpent: cAgg?.coins_spent ?? 0,
      crystalsCollected: sAgg?.crystals_collected ?? 0,
      enemiesKilled: sAgg?.enemies_killed ?? 0,
      foodEaten: sAgg?.food_eaten ?? 0,
      gamesPlayed: sAgg?.games_played ?? 0,
      geodeTimeMs: sAgg?.geode_time_ms ?? 0,
      lastPlayedAt: sAgg?.last_played_at ?? null,
      mountsRidden: sAgg?.mounts_ridden ?? 0,
      playTimeMs: sAgg?.play_time_ms ?? 0,
      player: toPlayer(row),
      randomEventsSeen: sAgg?.random_events_seen ?? 0,
      slotNumber,
      weaponsPicked: sAgg?.weapons_picked ?? 0,
      weatherEventsSeen: sAgg?.weather_events_seen ?? 0
    })
  }

  const sessionRows: SessionStats[] = ((sessionsListResult?.results ?? []) as SessionListRow[]).map(
    (row) => ({
      boonsCollected: row.boons_collected,
      bossKilled: row.boss_killed,
      chaosTriggered: row.chaos_triggered,
      crystalsCollected: row.crystals_collected,
      endedAt: row.ended_at,
      endsAt: row.ends_at,
      enemiesKilled: row.enemies_killed,
      foodEaten: row.food_eaten,
      geodeTimeMs: row.geode_time_ms,
      heroName: row.hero_name,
      mountsRidden: row.mounts_ridden,
      playTimeMs: row.play_time_ms,
      playerId: row.player_id,
      playerName: row.player_name,
      randomEventsSeen: row.random_events_seen,
      sessionId: row.id,
      startsAt: row.starts_at,
      weaponsPicked: row.weapons_picked,
      weatherEventsSeen: row.weather_events_seen,
      worldSeed: row.world_seed
    })
  )

  const coinEventRows: CoinEvent[] = ((coinEventsResult?.results ?? []) as CoinEventListRow[]).map(
    (row) => ({
      createdAt: row.created_at,
      delta: row.delta,
      id: row.id,
      note: row.note,
      playerId: row.player_id,
      playerName: row.player_name
    })
  )

  const response: AdminStatsResponse = {
    coinEvents: coinEventRows,
    players: aggregatedPlayers,
    sessions: sessionRows
  }
  return c.json(response)
})

function toPlayer(row: typeof players.$inferSelect): Player {
  return {
    archivedAt: row.archivedAt,
    avatarAssetId: row.avatarAssetId,
    avatarUrl: row.avatarR2Key ? `${MEDIA_PREFIX}${row.avatarR2Key}` : null,
    coins: row.coins,
    createdAt: row.createdAt,
    easyMode: row.easyMode === 1,
    id: row.id,
    name: row.name,
    sessionMinutes: row.sessionMinutes,
    showPlayerBadges: row.showPlayerBadges === 1
  }
}
