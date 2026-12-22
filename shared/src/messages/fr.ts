// Unified French UI catalogue for Gaspacho; code stays English, all UI copy lives here.
import { ADMIN_MESSAGES } from './admin.ts'
import { ARCADE_MESSAGES } from './arcade.ts'
import { ASSET_CATEGORY_LABELS, COMMON_MESSAGES, FOOD_EFFECT_LABELS } from './common.ts'
import { SCAN_MESSAGES } from './scan.ts'

export const FR = {
  admin: ADMIN_MESSAGES,
  arcade: ARCADE_MESSAGES,
  common: COMMON_MESSAGES,
  labels: {
    category: ASSET_CATEGORY_LABELS,
    foodEffect: FOOD_EFFECT_LABELS
  },
  scan: SCAN_MESSAGES
} as const

export type MessageCatalogue = typeof FR
