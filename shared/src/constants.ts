// Shared numeric limits, world dimensions, and domain enums used across Worker and client.

export const SESSION_MINUTES_MIN = 3
export const SESSION_MINUTES_MAX = 15
export const SESSION_MINUTES_DEFAULT = 12
export const PUBLIC_GUEST_SESSION_MINUTES = 3

export const UPLOAD_BYTES_MAX = 10 * 1024 * 1024
export const SPRITE_DIM_PX_MAX = 512
export const SOURCE_PHOTO_DIM_PX_MAX = 4096
export const ASSETS_PER_PAGE_MAX = 200
export const SOURCE_PHOTOS_PER_PAGE_MAX = 200
export const BATCH_UPLOAD_FILES_MAX = 100
export const COINS_GRANT_MAX = 50
export const SESSION_STATS_FLUSH_INTERVAL_MS = 15_000
export const SESSION_STATS_GRACE_MS = 5 * 60_000
export const SESSION_STATS_TIME_DELTA_MS_MAX = 120_000
export const SESSION_STATS_COUNT_DELTA_MAX = 500
export const ADMIN_STATS_SESSIONS_MAX = 200
export const ADMIN_STATS_COIN_EVENTS_MAX = 300

export const DT_SECONDS_MAX = 0.05
export const CHUNK_TILES = 16
export const TILE_SIZE_PX = 64
export const CHUNK_SIZE_PX = CHUNK_TILES * TILE_SIZE_PX
export const PLAYERS_PER_ROOM_MAX = 4
export const PLAYER_SLOTS_MAX = 4
export const ROOM_CODE_LEN = 4
export const ROOM_JOIN_MIN_REMAINING_MS = 60_000
export const NET_TICK_HZ = 20
export const WS_PAYLOAD_BYTES_MAX = 8_192

export const DUEL_ARENA_W = 1100
export const DUEL_ARENA_H = 700
export const DUEL_HEARTS_MAX = 5
export const DUEL_ROUNDS_TO_WIN = 2
export const DUEL_BRAWL_DURATION_MS = 25_000
export const DUEL_END_CELEBRATION_MS = 2_800

export const ROOM_MODES = ['coop', 'duel'] as const
export type RoomMode = (typeof ROOM_MODES)[number]

export const PLAYER_SLOT_COLORS = ['#f5c423', '#29a3d6', '#4fa444', '#ec88b2'] as const

export const ASSET_CATEGORIES = [
  'character',
  'enemy',
  'animal',
  'mount',
  'weapon',
  'food',
  'decor',
  'ground',
  'letter',
  'story'
] as const

export type AssetCategory = (typeof ASSET_CATEGORIES)[number]

export const FOOD_EFFECTS = [
  'giant',
  'turbo',
  'rainbow',
  'bouncy',
  'tiny',
  'fire',
  'freeze',
  'ghost'
] as const

export type FoodEffect = (typeof FOOD_EFFECTS)[number]

export const WEAPON_KINDS = ['blunt', 'throwable', 'shooting'] as const

export type WeaponKind = (typeof WEAPON_KINDS)[number]

export const STORY_ROLES = [
  'fairy',
  'magician',
  'crystal_cave',
  'crystal',
  'chest',
  'splash_tomato',
  'arcade_coin'
] as const

export type StoryRole = (typeof STORY_ROLES)[number]

export const DECOR_SCALE_HINTS = ['small', 'medium', 'large'] as const

export type DecorScaleHint = (typeof DECOR_SCALE_HINTS)[number]

export const DECOR_AMOUNT_HINTS = ['unique', 'few', 'lots'] as const

export type DecorAmountHint = (typeof DECOR_AMOUNT_HINTS)[number]
