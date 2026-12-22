// Shared French labels and common UI copy used across arcade, scanner, and admin views.
import type { AssetCategory, FoodEffect } from '../constants.ts'

export const ASSET_CATEGORY_LABELS: Record<AssetCategory, string> = {
  character: 'Personnage',
  decor: 'Décor',
  enemy: 'Monstre',
  food: 'Nourriture',
  ground: 'Sol',
  weapon: 'Arme'
}

export const FOOD_EFFECT_LABELS: Record<FoodEffect, string> = {
  bouncy: 'Super rebond',
  giant: 'Mode géant',
  rainbow: 'Traînée arc-en-ciel',
  tiny: 'Mode mini',
  turbo: 'Turbo fusée'
}

export const COMMON_MESSAGES = {
  appName: 'Gaspacho',
  cancel: 'Annuler',
  close: 'Fermer',
  confirm: 'Valider',
  delete: 'Archiver',
  edit: 'Modifier',
  errorGeneric: 'Oups, quelque chose a coincé.',
  loading: 'Chargement…',
  restore: 'Restaurer',
  retry: 'Réessayer',
  save: 'Enregistrer'
} as const
