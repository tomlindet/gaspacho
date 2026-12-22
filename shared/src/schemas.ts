// Zod schemas defining API trust boundaries, asset metadata, players, coins, and sessions.
import { z } from 'zod'

import {
  ASSET_CATEGORIES,
  COINS_GRANT_MAX,
  FOOD_EFFECTS,
  SESSION_MINUTES_DEFAULT,
  SESSION_MINUTES_MAX,
  SESSION_MINUTES_MIN,
  SPRITE_DIM_PX_MAX
} from './constants.ts'

export const assetCategorySchema = z.enum(ASSET_CATEGORIES)
export const foodEffectSchema = z.enum(FOOD_EFFECTS)

export const assetMetaSchema = z.object({
  solid: z.boolean().optional(),
  enemyHp: z.number().int().min(1).max(10).optional(),
  weaponReachPx: z.number().int().min(24).max(200).optional(),
  foodEffect: foodEffectSchema.optional()
})

export type AssetMeta = z.infer<typeof assetMetaSchema>

export const assetSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(60),
  category: assetCategorySchema,
  spriteUrl: z.string().min(1),
  rawUrl: z.string().min(1),
  widthPx: z.number().int().min(1).max(SPRITE_DIM_PX_MAX),
  heightPx: z.number().int().min(1).max(SPRITE_DIM_PX_MAX),
  meta: assetMetaSchema,
  createdAt: z.number().int(),
  deletedAt: z.number().int().nullable()
})

export type Asset = z.infer<typeof assetSchema>

export const assetUpdateInputSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  category: assetCategorySchema.optional(),
  meta: assetMetaSchema.optional(),
  archived: z.boolean().optional()
})

export type AssetUpdateInput = z.infer<typeof assetUpdateInputSchema>

export const playerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(40),
  avatarAssetId: z.string().min(1).nullable(),
  coins: z.number().int().min(0),
  sessionMinutes: z.number().int().min(SESSION_MINUTES_MIN).max(SESSION_MINUTES_MAX),
  createdAt: z.number().int(),
  archivedAt: z.number().int().nullable()
})

export type Player = z.infer<typeof playerSchema>

export const createPlayerInputSchema = z.object({
  name: z.string().trim().min(1).max(40),
  avatarAssetId: z.string().min(1).nullable().optional(),
  coins: z.number().int().min(0).max(COINS_GRANT_MAX).default(0),
  sessionMinutes: z
    .number()
    .int()
    .min(SESSION_MINUTES_MIN)
    .max(SESSION_MINUTES_MAX)
    .default(SESSION_MINUTES_DEFAULT)
})

export type CreatePlayerInput = z.infer<typeof createPlayerInputSchema>

export const updatePlayerInputSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  avatarAssetId: z.string().min(1).nullable().optional(),
  sessionMinutes: z.number().int().min(SESSION_MINUTES_MIN).max(SESSION_MINUTES_MAX).optional(),
  archived: z.boolean().optional()
})

export type UpdatePlayerInput = z.infer<typeof updatePlayerInputSchema>

export const grantCoinsInputSchema = z.object({
  delta: z
    .number()
    .int()
    .min(-COINS_GRANT_MAX)
    .max(COINS_GRANT_MAX)
    .refine((value) => value !== 0, 'delta must be non-zero'),
  note: z.string().trim().max(120).optional()
})

export type GrantCoinsInput = z.infer<typeof grantCoinsInputSchema>

export const startSessionInputSchema = z.object({
  playerId: z.string().min(1)
})

export type StartSessionInput = z.infer<typeof startSessionInputSchema>

export const activeSessionSchema = z.object({
  sessionId: z.string().min(1),
  playerId: z.string().min(1),
  worldSeed: z.number().int(),
  startsAt: z.number().int(),
  endsAt: z.number().int(),
  remainingMs: z.number().int().min(0),
  durationMs: z.number().int().positive(),
  coinsRemaining: z.number().int().min(0),
  resumed: z.boolean()
})

export type ActiveSession = z.infer<typeof activeSessionSchema>

export const adminLoginInputSchema = z.object({
  passcode: z.string().min(1).max(128)
})

export type AdminLoginInput = z.infer<typeof adminLoginInputSchema>

export const apiErrorSchema = z.object({
  error: z.string().min(1),
  code: z.string().min(1).optional()
})

export type ApiError = z.infer<typeof apiErrorSchema>
