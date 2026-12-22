// Playful French random name generator geared toward each AssetCategory and weapon/story subtype.
import {
  type AssetCategory,
  FOOD_EFFECTS,
  type FoodEffect,
  type StoryRole,
  type WeaponKind
} from '../constants.ts'
import { STORY_ROLE_LABELS } from './common.ts'

const ANIMAL_NAMES = [
  'Lapin Bouboule',
  'Chiot Rigolo',
  'Canard Coin-Coin',
  'Chaton Moustache',
  'Hérisson Doux',
  'Tortue Fusée',
  'Renard Farceur',
  'Mouton Nuage',
  'Grenouille Boing',
  'Écureuil Noise',
  'Poussin Piou'
] as const

const MOUNT_NAMES = [
  'Poney Éclair',
  'Dino Turbo',
  'Licorne Galop',
  'Dragon Gentil',
  'Cheval Nuage',
  'Mammouth Doux',
  'Autruche Fusée',
  'Lama Supersonique',
  'Cerf Magique',
  'Tortue Géante'
] as const

const CHARACTER_NAMES = [
  'Capitaine Patate',
  'Super Zigzag',
  'Lulu Fusée',
  'Bibi Turbo',
  'Momo Nuage',
  'Zizou Galette',
  'Toto Comète',
  'Nino Biceps',
  'Riri Éclair',
  'Coco Banane',
  'Pipo Tornade',
  'Gigi Gribouille',
  'Léo Rebonds',
  'Mimi Étoile',
  'Doudou Ninja'
] as const

const ENEMY_NAMES = [
  'Glouglou Grognon',
  'Blob Piquant',
  'Gargouille Rigolote',
  'Poulpe Grincheux',
  'Patapouf Poilu',
  'Miam-Miam Farceur',
  'Bouboule Ronchon',
  'Zorglub Mou',
  'Gratte-Pieds',
  'Baveux Rigolo',
  'Krakatoa Mini',
  'Pikou Chatouille',
  'Croque-Chaussette',
  'Monstre Cornichon'
] as const

const WEAPON_BLUNT_NAMES = [
  'Bâton Boing',
  'Épée Patate',
  'Gourdin Rigolo',
  'Marteau Boum',
  'Baguette Paf',
  'Massue Tartine',
  'Sabre Guili',
  'Pelle Magique',
  'Tapette Géante',
  'Bâton Éclair'
] as const

const WEAPON_SHOOTING_NAMES = [
  'Lance-Pierre Fou',
  'Pisto-Boum',
  'Catapulte Zigzag',
  'Canon à Cornichons',
  'Lance-Cailloux Turbo',
  'Fronde Éclair',
  'Blaster Patate',
  'Tromblon Farceur',
  'Lance-Billes Magique'
] as const

const WEAPON_THROWABLE_NAMES = [
  'Caillou Sauteur',
  'Spirale Magique',
  'Galet Turbo',
  'Coquillage Boum',
  'Bille Filante',
  'Noisette Volante',
  'Caillou Farceur',
  'Tourbillon Mini',
  'Boule Boing'
] as const

const FOOD_NAMES = [
  'Poire Magique',
  'Gâteau Rigolo',
  'Champi Miam',
  'Tartine Turbo',
  'Donut Arc-en-ciel',
  'Pomme Rebond',
  'Brioche Géante',
  'Bonbon Fusée',
  'Crêpe Étoile',
  'Fraise Éclair',
  'Biscuit Boing',
  'Tartelette Folle'
] as const

const DECOR_NAMES = [
  'Champi Géant',
  'Arbre Gribouille',
  'Buisson Chatouille',
  'Rocher Souriant',
  'Touffe d’Herbe',
  'Feu de Camp',
  'Château Bleu',
  'Cabane Secrète',
  'Fleur Rigolote',
  'Rivière Bleue',
  'Tronc Moussu',
  'Cactus Farceur'
] as const

const GROUND_NAMES = [
  'Herbe Fraîche',
  'Terre Douce',
  'Prairie Dorée',
  'Flaque Bleue',
  'Sentier Cailloux',
  'Tapis de Mousse',
  'Sable Chaud',
  'Clairière Magique'
] as const

const LETTER_NAMES = ['G', 'A', 'S', 'P', 'R', 'D', 'C', 'H', 'O'] as const

function pickOne<T>(items: readonly T[], rng: () => number, avoid?: string): T {
  if (items.length <= 1) {
    return items[0] as T
  }
  const index = Math.floor(rng() * items.length) % items.length
  const chosen = items[index] as T
  if (avoid !== undefined && chosen === avoid) {
    return items[(index + 1) % items.length] as T
  }
  return chosen
}

export function generateRandomAssetName(
  category: AssetCategory,
  options?: {
    weaponKind?: WeaponKind | undefined
    storyRole?: StoryRole | undefined
    avoid?: string | undefined
  },
  rng: () => number = Math.random
): string {
  switch (category) {
    case 'animal':
      return pickOne(ANIMAL_NAMES, rng, options?.avoid)
    case 'character':
      return pickOne(CHARACTER_NAMES, rng, options?.avoid)
    case 'enemy':
      return pickOne(ENEMY_NAMES, rng, options?.avoid)
    case 'mount':
      return pickOne(MOUNT_NAMES, rng, options?.avoid)
    case 'weapon':
      if (options?.weaponKind === 'shooting') {
        return pickOne(WEAPON_SHOOTING_NAMES, rng, options.avoid)
      }
      if (options?.weaponKind === 'throwable') {
        return pickOne(WEAPON_THROWABLE_NAMES, rng, options.avoid)
      }
      return pickOne(WEAPON_BLUNT_NAMES, rng, options?.avoid)
    case 'food':
      return pickOne(FOOD_NAMES, rng, options?.avoid)
    case 'decor':
      return pickOne(DECOR_NAMES, rng, options?.avoid)
    case 'ground':
      return pickOne(GROUND_NAMES, rng, options?.avoid)
    case 'letter':
      return pickOne(LETTER_NAMES, rng, options?.avoid)
    case 'story':
      return STORY_ROLE_LABELS[options?.storyRole ?? 'fairy']
  }
}

export function pickRandomFoodEffect(rng: () => number = Math.random): FoodEffect {
  return pickOne(FOOD_EFFECTS, rng)
}
