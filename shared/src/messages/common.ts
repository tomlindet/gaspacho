// Shared French labels and common UI copy used across arcade, scanner, and admin views.
import type {
  AssetCategory,
  DecorAmountHint,
  DecorScaleHint,
  FoodEffect,
  StoryRole,
  WeaponKind
} from '../constants.ts'

export const ASSET_CATEGORY_LABELS: Record<AssetCategory, string> = {
  animal: 'Animal',
  character: 'Personnage',
  decor: 'Décor',
  enemy: 'Monstre',
  food: 'Nourriture',
  ground: 'Sol',
  letter: 'Lettre',
  mount: 'Monture',
  story: 'Histoire',
  weapon: 'Arme'
}

export const DECOR_SCALE_LABELS: Record<DecorScaleHint, string> = {
  large: 'Grand',
  medium: 'Moyen',
  small: 'Petit'
}

export const DECOR_AMOUNT_LABELS: Record<DecorAmountHint, string> = {
  few: 'Quelques-uns',
  lots: 'Beaucoup',
  unique: 'Unique'
}

export const FOOD_EFFECT_LABELS: Record<FoodEffect, string> = {
  bouncy: 'Super rebond',
  fire: 'Souffle de feu',
  freeze: 'Gel',
  ghost: 'Fantôme',
  giant: 'Mode géant',
  rainbow: 'Traînée arc-en-ciel',
  tiny: 'Mode mini',
  turbo: 'Turbo fusée'
}

export const WEAPON_KIND_LABELS: Record<WeaponKind, string> = {
  blunt: 'Corps à corps',
  shooting: 'Tir (munitions infinies)',
  throwable: 'Projectile (munitions)'
}

export const STORY_ROLE_LABELS: Record<StoryRole, string> = {
  arcade_coin: 'Pièce de jeu',
  chest: 'Coffre',
  crystal: 'Cristal',
  crystal_cave: 'Grotte de cristal',
  fairy: 'Fée',
  magician: 'Magicien',
  splash_tomato: 'Tomate du générique'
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
