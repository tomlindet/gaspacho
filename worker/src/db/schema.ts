import { SESSION_MINUTES_DEFAULT } from '@gaspacho/shared'
// Drizzle ORM SQLite schema for D1: players, coin ledger, arcade sessions, and scanned assets.
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const assets = sqliteTable('assets', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  rawR2Key: text('raw_r2_key').notNull(),
  spriteR2Key: text('sprite_r2_key').notNull(),
  widthPx: integer('width_px').notNull(),
  heightPx: integer('height_px').notNull(),
  metaJson: text('meta_json').notNull().default('{}'),
  createdAt: integer('created_at').notNull(),
  deletedAt: integer('deleted_at')
})

export const players = sqliteTable('players', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  avatarAssetId: text('avatar_asset_id').references(() => assets.id),
  avatarR2Key: text('avatar_r2_key'),
  coins: integer('coins').notNull().default(0),
  sessionMinutes: integer('session_minutes').notNull().default(SESSION_MINUTES_DEFAULT),
  easyMode: integer('easy_mode').notNull().default(0),
  showPlayerBadges: integer('show_player_badges').notNull().default(1),
  createdAt: integer('created_at').notNull(),
  archivedAt: integer('archived_at')
})

export const coinEvents = sqliteTable('coin_events', {
  id: text('id').primaryKey(),
  playerId: text('player_id')
    .notNull()
    .references(() => players.id),
  delta: integer('delta').notNull(),
  note: text('note'),
  createdAt: integer('created_at').notNull()
})

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  playerId: text('player_id')
    .notNull()
    .references(() => players.id),
  worldSeed: integer('world_seed').notNull(),
  startsAt: integer('starts_at').notNull(),
  endsAt: integer('ends_at').notNull(),
  endedAt: integer('ended_at'),
  heroName: text('hero_name'),
  playTimeMs: integer('play_time_ms').notNull().default(0),
  geodeTimeMs: integer('geode_time_ms').notNull().default(0),
  enemiesKilled: integer('enemies_killed').notNull().default(0),
  bossKilled: integer('boss_killed').notNull().default(0),
  foodEaten: integer('food_eaten').notNull().default(0),
  randomEventsSeen: integer('random_events_seen').notNull().default(0),
  weatherEventsSeen: integer('weather_events_seen').notNull().default(0),
  boonsCollected: integer('boons_collected').notNull().default(0),
  crystalsCollected: integer('crystals_collected').notNull().default(0),
  weaponsPicked: integer('weapons_picked').notNull().default(0),
  mountsRidden: integer('mounts_ridden').notNull().default(0),
  chaosTriggered: integer('chaos_triggered').notNull().default(0)
})

export const sourcePhotos = sqliteTable('source_photos', {
  id: text('id').primaryKey(),
  label: text('label').notNull(),
  r2Key: text('r2_key').notNull(),
  widthPx: integer('width_px').notNull(),
  heightPx: integer('height_px').notNull(),
  elementsCount: integer('elements_count').notNull().default(0),
  createdAt: integer('created_at').notNull(),
  archivedAt: integer('archived_at')
})
