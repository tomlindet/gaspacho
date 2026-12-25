// Zod schemas and types for multiplayer rooms, 20 Hz state sync, and 2D Paper Duel Arena.
import { z } from 'zod'

import { DUEL_HEARTS_MAX, PLAYERS_PER_ROOM_MAX, ROOM_CODE_LEN, ROOM_MODES } from './constants.ts'
import { foodEffectSchema } from './schemas.ts'

export const roomModeSchema = z.enum(ROOM_MODES)

export const roomCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(new RegExp(`^[A-Z0-9]{${String(ROOM_CODE_LEN)}}$`))

export const activeRoomSummarySchema = z.object({
  code: roomCodeSchema,
  mode: roomModeSchema,
  hostPlayerId: z.string().min(1),
  hostPlayerName: z.string().min(1).max(40),
  hostAvatarUrl: z.string().min(1).nullable().default(null),
  worldSeed: z.number().int(),
  playerCount: z.number().int().min(0).max(PLAYERS_PER_ROOM_MAX),
  maxPlayers: z.number().int().min(1).max(PLAYERS_PER_ROOM_MAX),
  endsAt: z.number().int(),
  remainingMs: z.number().int().min(0)
})

export type ActiveRoomSummary = z.infer<typeof activeRoomSummarySchema>

export const createRoomInputSchema = z.object({
  mode: roomModeSchema.default('coop'),
  sessionId: z.string().min(1),
  playerId: z.string().min(1),
  playerName: z.string().trim().min(1).max(40),
  avatarUrl: z.string().min(1).nullable().optional(),
  worldSeed: z.number().int(),
  endsAt: z.number().int()
})

export type CreateRoomInput = z.infer<typeof createRoomInputSchema>

export const remotePlayerStateSchema = z.object({
  clientId: z.string().min(1).max(64),
  playerId: z.string().min(1).max(64),
  playerName: z.string().min(1).max(40),
  slotIndex: z
    .number()
    .int()
    .min(0)
    .max(PLAYERS_PER_ROOM_MAX - 1),
  color: z.string().min(4).max(16),
  heroAssetId: z.string().min(1).nullable(),
  x: z.number(),
  y: z.number(),
  vx: z.number(),
  vy: z.number(),
  facingX: z.union([z.literal(-1), z.literal(1)]),
  hopHeight: z.number().min(0).max(200),
  location: z.enum(['world', 'cave']).default('world'),
  weaponAssetId: z.string().min(1).nullable(),
  swingPhase: z.number().min(0).max(1),
  mountAssetId: z.string().min(1).nullable(),
  foodEffect: foodEffectSchema.nullable(),
  hasCrown: z.boolean()
})

export type RemotePlayerState = z.infer<typeof remotePlayerStateSchema>

export const multiplayerEventSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('honk'),
    x: z.number(),
    y: z.number()
  }),
  z.object({
    kind: z.literal('chaos'),
    x: z.number(),
    y: z.number()
  }),
  z.object({
    kind: z.literal('chest_opened'),
    spawnId: z.string().min(1).max(96),
    x: z.number(),
    y: z.number()
  }),
  z.object({
    kind: z.literal('enemy_defeated'),
    spawnId: z.string().min(1).max(96),
    x: z.number(),
    y: z.number(),
    isGigaBoss: z.boolean().default(false)
  }),
  z.object({
    kind: z.literal('boss_summoned'),
    x: z.number(),
    y: z.number()
  }),
  z.object({
    kind: z.literal('projectile'),
    x: z.number(),
    y: z.number(),
    vx: z.number(),
    vy: z.number(),
    projectileKind: z.enum(['weapon', 'fireball']).default('weapon'),
    assetId: z.string().min(1).nullable()
  })
])

export type MultiplayerEvent = z.infer<typeof multiplayerEventSchema>

export const duelPickupSchema = z.object({
  id: z.string().min(1).max(64),
  kind: z.enum(['chest', 'food']),
  x: z.number(),
  y: z.number(),
  assetId: z.string().min(1).nullable(),
  foodEffect: foodEffectSchema.nullable(),
  opened: z.boolean()
})

export type DuelPickup = z.infer<typeof duelPickupSchema>

export const duelPlayerScoreSchema = z.object({
  clientId: z.string().min(1).max(64),
  playerName: z.string().min(1).max(40),
  color: z.string().min(4).max(16),
  hearts: z.number().int().min(0).max(DUEL_HEARTS_MAX),
  roundsWon: z.number().int().min(0).max(10),
  invulnUntilMs: z.number().int().min(0)
})

export type DuelPlayerScore = z.infer<typeof duelPlayerScoreSchema>

export const duelPhaseSchema = z.enum([
  'waiting',
  'countdown',
  'fighting',
  'round_over',
  'match_over'
])
export type DuelPhase = z.infer<typeof duelPhaseSchema>

export const duelSnapshotSchema = z.object({
  phase: duelPhaseSchema,
  roundNumber: z.number().int().min(1).max(20),
  countdownSec: z.number().min(0).max(10),
  endsAtMs: z.number().int().nullable().default(null),
  weaponSeed: z.number().int().default(0),
  roundWinnerId: z.string().min(1).nullable(),
  matchWinnerId: z.string().min(1).nullable(),
  scores: z.array(duelPlayerScoreSchema).max(PLAYERS_PER_ROOM_MAX),
  pickups: z.array(duelPickupSchema).max(24)
})

export type DuelSnapshot = z.infer<typeof duelSnapshotSchema>

export const clientWsMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('join'),
    playerId: z.string().min(1).max(64),
    playerName: z.string().trim().min(1).max(40),
    heroAssetId: z.string().min(1).nullable(),
    endsAt: z.number().int()
  }),
  z.object({
    type: z.literal('state'),
    x: z.number(),
    y: z.number(),
    vx: z.number(),
    vy: z.number(),
    facingX: z.union([z.literal(-1), z.literal(1)]),
    hopHeight: z.number().min(0).max(200),
    location: z.enum(['world', 'cave']).default('world'),
    heroAssetId: z.string().min(1).nullable(),
    weaponAssetId: z.string().min(1).nullable(),
    swingPhase: z.number().min(0).max(1),
    mountAssetId: z.string().min(1).nullable(),
    foodEffect: foodEffectSchema.nullable(),
    hasCrown: z.boolean()
  }),
  z.object({
    type: z.literal('event'),
    event: multiplayerEventSchema
  }),
  z.object({
    type: z.literal('duel_hit'),
    targetClientId: z.string().min(1).max(64),
    damage: z.number().int().min(1).max(2).default(1),
    knockX: z.number(),
    knockY: z.number()
  }),
  z.object({
    type: z.literal('duel_pickup'),
    pickupId: z.string().min(1).max(64)
  }),
  z.object({
    type: z.literal('duel_start')
  }),
  z.object({
    type: z.literal('duel_rematch')
  })
])

export type ClientWsMessage = z.infer<typeof clientWsMessageSchema>

export const serverWsMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('welcome'),
    clientId: z.string().min(1),
    code: roomCodeSchema,
    mode: roomModeSchema,
    worldSeed: z.number().int(),
    slotIndex: z
      .number()
      .int()
      .min(0)
      .max(PLAYERS_PER_ROOM_MAX - 1),
    color: z.string().min(4).max(16),
    isHost: z.boolean(),
    players: z.array(remotePlayerStateSchema).max(PLAYERS_PER_ROOM_MAX),
    duel: duelSnapshotSchema.nullable()
  }),
  z.object({
    type: z.literal('room_snapshot'),
    players: z.array(remotePlayerStateSchema).max(PLAYERS_PER_ROOM_MAX),
    hostClientId: z.string().min(1).nullable()
  }),
  z.object({
    type: z.literal('player_left'),
    clientId: z.string().min(1)
  }),
  z.object({
    type: z.literal('event'),
    fromClientId: z.string().min(1),
    event: multiplayerEventSchema
  }),
  z.object({
    type: z.literal('duel_snapshot'),
    duel: duelSnapshotSchema,
    lastHit: z
      .object({
        attackerId: z.string().min(1),
        targetId: z.string().min(1),
        knockX: z.number(),
        knockY: z.number()
      })
      .nullable()
      .default(null)
  }),
  z.object({
    type: z.literal('duel_ended'),
    winnerClientId: z.string().min(1).nullable()
  }),
  z.object({
    type: z.literal('error'),
    code: z.string().min(1),
    message: z.string().min(1)
  })
])

export type ServerWsMessage = z.infer<typeof serverWsMessageSchema>
