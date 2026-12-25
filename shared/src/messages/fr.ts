// Unified French UI catalogue for Gaspacho; code stays English, all UI copy lives here.
import { ADMIN_MESSAGES } from './admin.ts'
import { ARCADE_MESSAGES } from './arcade.ts'
import {
  ASSET_CATEGORY_LABELS,
  COMMON_MESSAGES,
  DECOR_AMOUNT_LABELS,
  DECOR_SCALE_LABELS,
  FOOD_EFFECT_LABELS,
  STORY_ROLE_LABELS,
  WEAPON_KIND_LABELS
} from './common.ts'
import { LAB_MESSAGES } from './lab.ts'
import { MULTIPLAYER_MESSAGES } from './multiplayer.ts'
import { SCAN_MESSAGES } from './scan.ts'

export const FR = {
  admin: ADMIN_MESSAGES,
  arcade: ARCADE_MESSAGES,
  common: COMMON_MESSAGES,
  lab: LAB_MESSAGES,
  labels: {
    category: ASSET_CATEGORY_LABELS,
    decorAmount: DECOR_AMOUNT_LABELS,
    decorScale: DECOR_SCALE_LABELS,
    foodEffect: FOOD_EFFECT_LABELS,
    storyRole: STORY_ROLE_LABELS,
    weaponKind: WEAPON_KIND_LABELS
  },
  multiplayer: MULTIPLAYER_MESSAGES,
  scan: SCAN_MESSAGES
} as const

export type MessageCatalogue = typeof FR
