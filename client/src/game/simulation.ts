// Core 2D sandbox simulation: chunk streaming, AZERTY/QWERTY controls, entities, powers, and events.
import {
  type Asset,
  type AssetCatalog,
  CHUNK_SIZE_PX,
  type ChunkData,
  clampDt,
  createPrng,
  FOOD_EFFECTS,
  type FoodEffect,
  FR,
  generateChunk,
  generateStoryWorldPlan,
  hashCoords,
  rectsOverlap,
  resolveAabbOverlap,
  type WorldSpawn
} from '@gaspacho/shared'

import type { IconName } from '../hand-drawn.ts'

import { playSound, type SoundName } from './audio.ts'
import {
  type ChaosState,
  createChaosState,
  runChaosGuarded,
  triggerChaos,
  updateChaos
} from './chaos.ts'
import { type BuiltinHeroKey, isDecorFallbackSolid } from './sprites.ts'
import {
  type CaveDpadDirection,
  computeEaseThrottle,
  STEER_SPEED_SCALE_MAX
} from './touch-controls.ts'

export type SandboxEventKind = 'critterStampede' | 'foodRain' | 'megaMonster' | 'weaponPile'

export type EquippedWeapon = {
  assetId: string | null
  variantIndex: number
  reachPx: number
  kind: 'blunt' | 'shooting'
  ammoAssetId: string | null
}

export type EquippedMount = {
  assetId: string | null
  variantIndex: number
  scale: number
}

export type ProjectileEntity = {
  kind: 'fireball' | 'standard'
  x: number
  y: number
  vx: number
  vy: number
  spinAngle: number
  spinSpeed: number
  assetId: string | null
  variantIndex: number
  lifeSec: number
  isDud: boolean
  powerCharged: boolean
}

export type FoodEatPopup = {
  effect: FoodEffect
  label: string
  x: number
  y: number
  remainingSec: number
  totalSec: number
}

export type StoryNpcState = {
  role: 'fairy' | 'magician'
  assetId: string | null
  x: number
  y: number
  boonGranted: boolean
  bobPhase: number
}

export type CavePathPoint = {
  x: number
  y: number
}

export type CrystalCaveState = {
  assetId: string | null
  x: number
  y: number
  crystalAssetId: string | null
  crystalCollected: boolean
  crystalBobPhase: number
  path: CavePathPoint[]
  floorRaiseProgress: number
  gooBounceTimerSec: number
  gooGraceTimerSec: number
}

export type CrystalPedestalState = {
  x: number
  y: number
  activated: boolean
  bossActive: boolean
  bossDefeated: boolean
  bossSplashTimerSec: number
  bossSplashTotalSec: number
  pulsePhase: number
}

export type StoryRuntimeState = {
  location: 'cave' | 'world'
  surfaceReturnX: number
  surfaceReturnY: number
  caveTransitionCooldownSec: number
  fairy: StoryNpcState
  magician: StoryNpcState
  crystalCave: CrystalCaveState
  pedestal: CrystalPedestalState
}

export type WeatherKind = 'flashlight' | 'leaves' | 'rain' | 'snow'

export type WeatherParticle = {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  color: string
  rotation: number
  phase: number
}

export type WeatherState = {
  activeKind: WeatherKind | null
  remainingSec: number
  totalSec: number
  triggeredCount: number
  nextCountdownSec: number
  usedKinds: WeatherKind[]
  particles: WeatherParticle[]
}

export const CAVE_RX = 470
export const CAVE_RY = 310
export const CAVE_CRYSTAL_X = 0
export const CAVE_CRYSTAL_Y = -200
export const CAVE_EXIT_X = 0
export const CAVE_EXIT_Y = 254
export const CAVE_RESPAWN_Y = 186
export const CAVE_PATH_HALF_WIDTH = 28
export const CAVE_PLATFORM_FORGIVENESS_PX = 10
export const CAVE_START_PAD_RADIUS = 52
export const CAVE_CRYSTAL_PAD_RADIUS = 56
export const WEATHER_EVENTS_MAX = 2

export function getGeodeWallPoint(angleRad: number, scale = 1): { x: number; y: number } {
  const wobble =
    1 +
    0.055 * Math.sin(angleRad * 2 + 0.6) +
    0.042 * Math.cos(angleRad * 3 - 0.8) +
    0.022 * Math.sin(angleRad * 5 + 0.3)
  return {
    x: Math.cos(angleRad) * CAVE_RX * wobble * scale,
    y: Math.sin(angleRad) * CAVE_RY * wobble * scale
  }
}

export type PlayerEntity = {
  x: number
  y: number
  vx: number
  vy: number
  facingX: -1 | 1
  facingAngle: number
  walkPhase: number
  hopHeight: number
  hitFlashSec: number
  invulnSec: number
  starBounceSec: number
  honkTimerSec: number
  honkCooldownSec: number
  heroAssetId: string | null
  heroFallbackKey: BuiltinHeroKey
  weapon: EquippedWeapon | null
  mount: EquippedMount | null
  swingTimerSec: number
  swingCooldownSec: number
  swingAngle: number
  swingHitIds: Set<string>
  foodEffect: FoodEffect | null
  foodEffectTimerSec: number
  foodEffectDurationSec: number
  fireCooldownSec: number
  hasFairyBoon: boolean
  hasMagicianBoon: boolean
  hasCrystal: boolean
  hasBossCrown: boolean
  rainbowTrailTimerSec: number
  lastValidX: number
  lastValidY: number
  stuckTimerSec: number
  finaleWavePhase: number
}

export type EnemyEntity = {
  spawnId: string
  assetId: string | null
  variantIndex: number
  x: number
  y: number
  vx: number
  vy: number
  facingX: -1 | 1
  hp: number
  maxHp: number
  isMega: boolean
  isGigaBoss: boolean
  isBlob: boolean
  isMiniBlob: boolean
  isExplosive: boolean
  isTall: boolean
  spawnInvulnSec: number
  stompCooldownSec: number
  frozenSec: number
  chilledSec: number
  confusedSec: number
  scale: number
  wobblePhase: number
  wanderAngle: number
  wanderTimerSec: number
  hitFlashSec: number
}

export type AnimalEntity = {
  spawnId: string
  parentSpawnId: string | null
  assetId: string | null
  variantIndex: number
  x: number
  y: number
  vx: number
  vy: number
  facingX: -1 | 1
  scale: number
  wobblePhase: number
  wanderAngle: number
  wanderTimerSec: number
  happyTimerSec: number
}

export type ChestEntity = {
  spawnId: string
  assetId: string | null
  variantIndex: number
  x: number
  y: number
  scale: number
  bobPhase: number
}

export type MountEntity = {
  spawnId: string
  assetId: string | null
  variantIndex: number
  x: number
  y: number
  vx: number
  vy: number
  facingX: -1 | 1
  scale: number
  wobblePhase: number
  wanderAngle: number
  wanderTimerSec: number
  isNearby: boolean
}

export type GroundWeapon = {
  spawnId: string
  assetId: string | null
  variantIndex: number
  x: number
  y: number
  reachPx: number
  kind: 'blunt' | 'shooting'
  ammoAssetId: string | null
  scale: number
  bobPhase: number
  pickupCooldownSec: number
}

export type GroundFood = {
  spawnId: string
  assetId: string | null
  variantIndex: number
  x: number
  y: number
  scale: number
  bobPhase: number
  effect: FoodEffect
}

export type DecorEntity = {
  spawnId: string
  assetId: string | null
  variantIndex: number
  x: number
  y: number
  scale: number
  solid: boolean
  wide: boolean
  rustleTimerSec: number
}

export type CritterEntity = {
  x: number
  y: number
  vx: number
  vy: number
  assetId: string | null
  variantIndex: number
  lifeSec: number
  hopPhase: number
}

export type FallingDrop = {
  id: string
  kind: 'food' | 'weapon'
  assetId: string | null
  variantIndex: number
  x: number
  y: number
  altitudePx: number
  fallSpeedPxPerSec: number
  swayPhase: number
  effect: FoodEffect
  reachPx: number
  weaponKind: 'blunt' | 'shooting'
  ammoAssetId: string | null
}

export type FxParticle = {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  color: string
  lifeSec: number
  maxLifeSec: number
  shape: 'circle' | 'confetti' | 'ring' | 'sparkle' | 'star'
  rotation: number
  rotationSpeed: number
}

export type ActiveEventBanner = {
  kind: SandboxEventKind | 'story'
  icon: IconName
  label: string
  remainingSec: number
  totalSec: number
}

export type InputState = {
  heldCodes: Set<string>
  pointerActive: boolean
  pointerLocked: boolean
  pointerOffsetX: number
  pointerOffsetY: number
  pointerIdleSec: number
  pointerAnchorAngle: number | null
  touchJoystickActive: boolean
  touchMoveX: number
  touchMoveY: number
  touchDpadDir: CaveDpadDirection | null
  swingQueued: boolean
  swapQueued: boolean
  honkQueued: boolean
  chaosQueued: boolean
}

export type PointerCursorState = {
  active: boolean
  locked: boolean
  heroCenterX: number
  heroCenterY: number
  cursorX: number
  cursorY: number
}

export type SimulationStats = {
  playTimeSec: number
  geodeTimeSec: number
  enemiesKilled: number
  bossKilled: number
  foodEaten: number
  randomEventsSeen: number
  weatherEventsSeen: number
  boonsCollected: number
  crystalsCollected: number
  weaponsPicked: number
  mountsRidden: number
}

export type GameSimulation = {
  worldSeed: number
  catalog: AssetCatalog
  assetsById: Map<string, Asset>
  loadedChunks: Map<string, ChunkData>
  clearedSpawnIds: Set<string>
  player: PlayerEntity
  enemies: EnemyEntity[]
  animals: AnimalEntity[]
  chests: ChestEntity[]
  mounts: MountEntity[]
  weapons: GroundWeapon[]
  projectiles: ProjectileEntity[]
  foods: GroundFood[]
  decors: DecorEntity[]
  critters: CritterEntity[]
  fallingDrops: FallingDrop[]
  story: StoryRuntimeState
  weather: WeatherState
  fx: FxParticle[]
  chaos: ChaosState
  stats: SimulationStats
  easyMode: boolean
  pointerCursor: PointerCursorState
  viewW: number
  viewH: number
  cameraX: number
  cameraY: number
  shakeIntensity: number
  elapsedSec: number
  eventCountdownSec: number
  eventIndex: number
  activeEvent: ActiveEventBanner | null
  eatPopup: FoodEatPopup | null
  finaleMode: boolean
  finaleElapsedSec: number
  dropCounter: number
}

const PLAYER_SPEED_BASE = 250
const PLAYER_RADIUS_W = 46
const PLAYER_RADIUS_H = 32
export const POINTER_DEADZONE_RADIUS_PX = 48
export const POINTER_FULL_SPEED_RADIUS_PX = 155
export const POINTER_CAPTURE_RADIUS_PX = 160
export const POINTER_SPEED_SCALE_MAX = STEER_SPEED_SCALE_MAX
export const POINTER_AUTO_STOP_SEC = 4
export const POINTER_AUTO_STOP_ARC_RAD = (5 * Math.PI) / 180
const EASY_MODE_SHOOT_RANGE_PX = 360

export function clampPointerToCircle(
  offsetX: number,
  offsetY: number,
  maxRadius = POINTER_CAPTURE_RADIUS_PX
): { x: number; y: number } {
  const dist = Math.hypot(offsetX, offsetY)
  if (dist <= maxRadius || dist === 0) {
    return { x: offsetX, y: offsetY }
  }
  const ratio = maxRadius / dist
  return { x: offsetX * ratio, y: offsetY * ratio }
}
const SWING_DURATION_SEC = 0.24
const SWING_COOLDOWN_SEC = 0.28
const FOOD_EFFECT_DURATION_SEC = 12
export const FOOD_EFFECT_WARN_SEC = 2
export const EAT_POPUP_DURATION_SEC = 1.3
export const FIRE_SHOOT_INTERVAL_SEC = 0.75
export const FREEZE_AURA_RADIUS_PX = 180
export const FREEZE_DURATION_SEC = 3
export const GHOST_CONFUSE_RADIUS_PX = 210
export const BOUNCY_SHOCKWAVE_RADIUS_PX = 135
export const TINY_SPEED_MULTIPLIER = 1.25
export const RAINBOW_SPEED_MULTIPLIER = 1.2
const FIREBALL_SPEED_PX = 430

export const FOOD_EFFECT_COLORS: Record<FoodEffect, string> = {
  bouncy: '#4fa444',
  fire: '#f26419',
  freeze: '#4ec5f1',
  ghost: '#9d7fe8',
  giant: '#df3b2c',
  rainbow: '#b24bf3',
  tiny: '#29a3d6',
  turbo: '#f5c423'
}

const FOOD_EFFECT_SOUNDS: Record<FoodEffect, SoundName> = {
  bouncy: 'foodBouncy',
  fire: 'foodFire',
  freeze: 'foodFreeze',
  ghost: 'foodGhost',
  giant: 'foodGiant',
  rainbow: 'foodRainbow',
  tiny: 'foodTiny',
  turbo: 'foodTurbo'
}

const ENEMY_AGGRO_RANGE_PX = 310
const ENEMY_DESPAWN_RANGE_PX = CHUNK_SIZE_PX * 2.2
const FX_MAX = 220
const EVENT_INTERVAL_MIN_SEC = 75
const EVENT_INTERVAL_MAX_SEC = 120
const FIRST_EVENT_DELAY_SEC = 58
const RAINBOW_TRAIL_COLORS = [
  '#df3b2c',
  '#f28c1b',
  '#f5c423',
  '#4fa444',
  '#29a3d6',
  '#7e3b8c',
  '#ec88b2'
] as const

export function createInputState(): InputState {
  return {
    chaosQueued: false,
    heldCodes: new Set(),
    honkQueued: false,
    pointerActive: false,
    pointerAnchorAngle: null,
    pointerIdleSec: 0,
    pointerLocked: false,
    pointerOffsetX: 0,
    pointerOffsetY: 0,
    swapQueued: false,
    swingQueued: false,
    touchDpadDir: null,
    touchJoystickActive: false,
    touchMoveX: 0,
    touchMoveY: 0
  }
}

const SHOOT_COOLDOWN_SEC = 0.34
const SHOOT_MISFIRE_CHANCE = 0.16
const SHOOT_SPREAD_RAD = 0.24
const PROJECTILE_SPEED_PX = 520
const PROJECTILE_MAX = 48
const STORY_CLEAR_RADIUS_PX = 165

export const BOSS_SPLASH_DURATION_SEC = 2.2
export const BOSS_SPAWN_INVULN_SEC = 2.8
export const BOSS_CAMERA_OFFSET_Y = -40
export const BOSS_ARENA_PAD_X = 56
export const BOSS_ARENA_PAD_TOP = 135
export const BOSS_ARENA_PAD_BOTTOM = 64
export const BOSS_CHEST_ARENA_MARGIN_PX = 40
export const BOSS_CHEST_SPAWN_ID = 'story:giga-boss-chest'
export const ENEMY_TALL_SCALE = 1.45
export const MOUNT_SIZE_MULTIPLIER = 1.2
export const CHEST_OPEN_RADIUS_PX = 50
export const ANIMAL_FOLLOW_RADIUS_PX = 72
export const ANIMAL_FOLLOW_SPEED_PX = 108

export type BossArenaBounds = {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

export function getBossArenaBounds(sim: GameSimulation): BossArenaBounds {
  const centerX = sim.story.pedestal.x
  const centerY = sim.story.pedestal.y + BOSS_CAMERA_OFFSET_Y
  const halfW = Math.max(140, sim.viewW / 2 - BOSS_ARENA_PAD_X)
  const topOffset = Math.max(100, sim.viewH / 2 - BOSS_ARENA_PAD_TOP)
  const bottomOffset = Math.max(90, sim.viewH / 2 - BOSS_ARENA_PAD_BOTTOM)
  return {
    maxX: centerX + halfW,
    maxY: centerY + bottomOffset,
    minX: centerX - halfW,
    minY: centerY - topOffset
  }
}

function isInsideBossArenaChestZone(x: number, y: number, bounds: BossArenaBounds): boolean {
  const minX = bounds.minX + BOSS_CHEST_ARENA_MARGIN_PX
  const maxX = bounds.maxX - BOSS_CHEST_ARENA_MARGIN_PX
  const minY = bounds.minY + BOSS_CHEST_ARENA_MARGIN_PX
  const maxY = bounds.maxY - BOSS_CHEST_ARENA_MARGIN_PX
  return x >= minX && x <= maxX && y >= minY && y <= maxY
}

export function pickBossArenaChestPosition(options: {
  bounds: BossArenaBounds
  pedestalX: number
  pedestalY: number
  playerX: number
  bossX: number
  bossY: number
  decors: readonly { x: number; y: number; solid: boolean; scale: number; wide: boolean }[]
}): { x: number; y: number } {
  const minX = options.bounds.minX + BOSS_CHEST_ARENA_MARGIN_PX
  const maxX = options.bounds.maxX - BOSS_CHEST_ARENA_MARGIN_PX
  const minY = options.bounds.minY + BOSS_CHEST_ARENA_MARGIN_PX
  const maxY = options.bounds.maxY - BOSS_CHEST_ARENA_MARGIN_PX
  const clamp = (value: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, value))

  // Prefer the side opposite the player so the chest stays visible and doesn't pop instantly.
  const firstSide = options.playerX >= options.pedestalX ? -1 : 1
  const lowerY = clamp(options.pedestalY + 52, minY, maxY)
  const midY = clamp(options.pedestalY + 8, minY, maxY)
  const upperY = clamp(options.pedestalY - 36, minY, maxY)
  const spreadX = Math.min(130, (maxX - minX) / 2)

  const candidates = [
    { x: clamp(options.pedestalX + firstSide * spreadX, minX, maxX), y: lowerY },
    { x: clamp(options.pedestalX - firstSide * spreadX, minX, maxX), y: lowerY },
    { x: clamp(options.pedestalX + firstSide * spreadX, minX, maxX), y: midY },
    { x: clamp(options.pedestalX - firstSide * spreadX, minX, maxX), y: midY },
    { x: clamp(options.pedestalX, minX, maxX), y: maxY },
    { x: clamp(options.pedestalX + firstSide * spreadX, minX, maxX), y: upperY },
    { x: clamp(options.pedestalX - firstSide * spreadX, minX, maxX), y: upperY }
  ]

  const overlapsSolidDecor = (x: number, y: number): boolean => {
    for (const decor of options.decors) {
      if (!decor.solid) continue
      const clearRadius = Math.max(46, 36 * decor.scale * (decor.wide ? 1.45 : 1))
      if (Math.hypot(x - decor.x, y - decor.y) < clearRadius) {
        return true
      }
    }
    return false
  }

  for (const candidate of candidates) {
    if (overlapsSolidDecor(candidate.x, candidate.y)) continue
    if (Math.hypot(candidate.x - options.bossX, candidate.y - options.bossY) < 70) continue
    return candidate
  }

  // Fallback: pick the candidate furthest from the boss that isn't blocked by a solid decor.
  const clearCandidates = candidates.filter((c) => !overlapsSolidDecor(c.x, c.y))
  const pool = clearCandidates.length > 0 ? clearCandidates : candidates
  let best = pool[0] ?? { x: clamp(options.pedestalX, minX, maxX), y: maxY }
  let bestDist = -1
  for (const candidate of pool) {
    const dist = Math.hypot(candidate.x - options.bossX, candidate.y - options.bossY)
    if (dist > bestDist) {
      bestDist = dist
      best = candidate
    }
  }
  return best
}

export function createGameSimulation(options: {
  worldSeed: number
  catalog: AssetCatalog
  assets: readonly Asset[]
  heroAssetId: string | null
  heroFallbackKey: BuiltinHeroKey
  easyMode?: boolean
  startX?: number
  startY?: number
  viewW?: number
  viewH?: number
}): GameSimulation {
  const startX = options.startX ?? CHUNK_SIZE_PX / 2
  const startY = options.startY ?? CHUNK_SIZE_PX / 2
  const assetsById = new Map<string, Asset>()
  for (const asset of options.assets) {
    if (asset.deletedAt === null) assetsById.set(asset.id, asset)
  }

  const storyPlan = generateStoryWorldPlan(options.worldSeed, options.catalog)
  const weatherRng = createPrng(options.worldSeed ^ 0x29c4a1)

  const sim: GameSimulation = {
    activeEvent: null,
    animals: [],
    assetsById,
    cameraX: startX,
    cameraY: startY,
    catalog: options.catalog,
    chaos: createChaosState(),
    chests: [],
    clearedSpawnIds: new Set(),
    critters: [],
    decors: [],
    dropCounter: 0,
    easyMode: options.easyMode ?? false,
    eatPopup: null,
    elapsedSec: 0,
    enemies: [],
    eventCountdownSec: FIRST_EVENT_DELAY_SEC,
    eventIndex: 0,
    fallingDrops: [],
    finaleElapsedSec: 0,
    finaleMode: false,
    foods: [],
    fx: [],
    loadedChunks: new Map(),
    mounts: [],
    player: {
      facingAngle: 0,
      facingX: 1,
      finaleWavePhase: 0,
      fireCooldownSec: 0,
      foodEffect: null,
      foodEffectDurationSec: FOOD_EFFECT_DURATION_SEC,
      foodEffectTimerSec: 0,
      hasBossCrown: false,
      hasCrystal: false,
      hasFairyBoon: false,
      hasMagicianBoon: false,
      heroAssetId: options.heroAssetId,
      heroFallbackKey: options.heroFallbackKey,
      hitFlashSec: 0,
      honkCooldownSec: 0,
      honkTimerSec: 0,
      hopHeight: 0,
      invulnSec: 0,
      lastValidX: startX,
      lastValidY: startY,
      mount: null,
      rainbowTrailTimerSec: 0,
      starBounceSec: 0,
      stuckTimerSec: 0,
      swingAngle: 0,
      swingCooldownSec: 0,
      swingHitIds: new Set(),
      swingTimerSec: 0,
      vx: 0,
      vy: 0,
      walkPhase: 0,
      weapon: null,
      x: startX,
      y: startY
    },
    projectiles: [],
    pointerCursor: {
      active: false,
      cursorX: startX,
      cursorY: startY - 28,
      heroCenterX: startX,
      heroCenterY: startY - 28,
      locked: false
    },
    shakeIntensity: 0,
    stats: {
      boonsCollected: 0,
      bossKilled: 0,
      crystalsCollected: 0,
      enemiesKilled: 0,
      foodEaten: 0,
      geodeTimeSec: 0,
      mountsRidden: 0,
      playTimeSec: 0,
      randomEventsSeen: 0,
      weaponsPicked: 0,
      weatherEventsSeen: 0
    },
    story: {
      caveTransitionCooldownSec: 0,
      crystalCave: {
        assetId: storyPlan.crystalCave.assetId,
        crystalAssetId: storyPlan.crystalAssetId,
        crystalBobPhase: 0,
        crystalCollected: false,
        floorRaiseProgress: 0,
        gooBounceTimerSec: 0,
        gooGraceTimerSec: 0,
        path: buildCavePath(options.worldSeed),
        x: storyPlan.crystalCave.x,
        y: storyPlan.crystalCave.y
      },
      fairy: {
        assetId: storyPlan.fairy.assetId,
        bobPhase: 0,
        boonGranted: false,
        role: 'fairy',
        x: storyPlan.fairy.x,
        y: storyPlan.fairy.y
      },
      location: 'world',
      magician: {
        assetId: storyPlan.magician.assetId,
        bobPhase: 1.8,
        boonGranted: false,
        role: 'magician',
        x: storyPlan.magician.x,
        y: storyPlan.magician.y
      },
      pedestal: {
        activated: false,
        bossActive: false,
        bossDefeated: false,
        bossSplashTimerSec: 0,
        bossSplashTotalSec: BOSS_SPLASH_DURATION_SEC,
        pulsePhase: 0,
        x: storyPlan.pedestal.x,
        y: storyPlan.pedestal.y
      },
      surfaceReturnX: startX,
      surfaceReturnY: startY
    },
    viewH: options.viewH ?? 768,
    viewW: options.viewW ?? 1024,
    weapons: [],
    weather: {
      activeKind: null,
      nextCountdownSec: 38 + weatherRng() * 20,
      particles: [],
      remainingSec: 0,
      totalSec: 0,
      triggeredCount: 0,
      usedKinds: []
    },
    worldSeed: options.worldSeed
  }

  streamChunksAroundPlayer(sim)
  return sim
}

export function triggerFinale(sim: GameSimulation): void {
  if (sim.finaleMode) return
  sim.finaleMode = true
  sim.finaleElapsedSec = 0
  sim.player.vx = 0
  sim.player.vy = 0
  playSound('sessionEnd')
  spawnConfettiBurst(sim, sim.player.x, sim.player.y - 36, 48)
}

export function stepSimulation(sim: GameSimulation, input: InputState, rawDtSec: number): void {
  const dt = clampDt(rawDtSec)
  sim.elapsedSec += dt

  if (sim.chaos.shakeRequested > 0) {
    sim.shakeIntensity = Math.max(sim.shakeIntensity, sim.chaos.shakeRequested)
    sim.chaos.shakeRequested = 0
  }
  sim.shakeIntensity = Math.max(0, sim.shakeIntensity - dt * 28)

  if (sim.finaleMode) {
    sim.finaleElapsedSec += dt
    sim.player.finaleWavePhase += dt * 7.5
    sim.player.hopHeight = Math.abs(Math.sin(sim.finaleElapsedSec * 5.2)) * 28
    if (Math.random() < dt * 12) {
      spawnConfettiBurst(sim, sim.player.x + (Math.random() - 0.5) * 260, sim.player.y - 120, 4)
    }
    updateFx(sim, dt)
    updateChaos(sim.chaos, dt)
    sim.cameraX += (sim.player.x - sim.cameraX) * Math.min(1, dt * 6)
    sim.cameraY += (sim.player.y - sim.cameraY) * Math.min(1, dt * 6)
    return
  }

  const p = sim.player
  sim.stats.playTimeSec += dt
  if (sim.story.location === 'cave') {
    sim.stats.geodeTimeSec += dt
  }

  if (input.chaosQueued) {
    input.chaosQueued = false
    triggerChaos(sim.chaos, p.x + p.facingX * 28, p.y - 12, 'player-fun-key')
  }

  if (input.honkQueued) {
    input.honkQueued = false
    if (p.honkCooldownSec <= 0) {
      p.honkTimerSec = 0.45
      p.honkCooldownSec = 0.5
      p.hopHeight = Math.max(p.hopHeight, 26)
      playSound('sillyHonk')
      spawnFxRing(sim, p.x, p.y - 26, '#ffd43b', 42)
      spawnStars(sim, p.x, p.y - 46, 5)
    }
  }

  // Freeze gameplay and damage during the dramatic Giga-Boss splash screen!
  if (sim.story.pedestal.bossActive && sim.story.pedestal.bossSplashTimerSec > 0) {
    sim.story.pedestal.bossSplashTimerSec = Math.max(0, sim.story.pedestal.bossSplashTimerSec - dt)
    sim.story.pedestal.pulsePhase += dt * 3.4
    sim.player.vx = 0
    sim.player.vy = 0
    if (sim.activeEvent) {
      sim.activeEvent.remainingSec = Math.max(0, sim.activeEvent.remainingSec - dt)
      if (sim.activeEvent.remainingSec <= 0) sim.activeEvent = null
    }
    const targetCamX = sim.story.pedestal.x
    const targetCamY = sim.story.pedestal.y + BOSS_CAMERA_OFFSET_Y
    const snap = Math.min(1, dt * 8)
    sim.cameraX += (targetCamX - sim.cameraX) * snap
    sim.cameraY += (targetCamY - sim.cameraY) * snap
    updateFx(sim, dt)
    updateChaos(sim.chaos, dt)
    return
  }

  updatePlayer(sim, input, dt)
  updateProjectiles(sim, dt)
  updateStoryElements(sim, dt)

  // If the crystal just triggered the Giga-Boss splash this frame, freeze immediately!
  if (sim.story.pedestal.bossActive && sim.story.pedestal.bossSplashTimerSec > 0) {
    sim.player.vx = 0
    sim.player.vy = 0
    updateFx(sim, dt)
    updateChaos(sim.chaos, dt)
    return
  }

  if (sim.story.location === 'world') {
    streamChunksAroundPlayer(sim)
    updateDecors(sim, dt)
    updateChests(sim, dt)
    updateWeapons(sim, dt)
    updateMounts(sim, input, dt)
    updateFoods(sim, dt)
    updateEnemies(sim, dt)
    updateAnimals(sim, dt)
    updateFallingDrops(sim, dt)
    updateCritters(sim, dt)
    updateEvents(sim, dt)
    updateWeather(sim, dt)
  } else {
    if (input.swapQueued) {
      input.swapQueued = false
      if (p.mount) {
        dismountPlayer(sim)
      }
    }
    if (sim.activeEvent) {
      sim.activeEvent.remainingSec -= dt
      if (sim.activeEvent.remainingSec <= 0) {
        sim.activeEvent = null
      }
    }
  }

  updateFx(sim, dt)
  updateChaos(sim.chaos, dt)
  updateEatPopup(sim, dt)

  // Smooth camera follow (centered in cave, locked on pedestal during boss fight, look-ahead outside).
  if (sim.story.location === 'cave') {
    sim.cameraX += (p.x * 0.25 - sim.cameraX) * Math.min(1, dt * 8)
    sim.cameraY += (p.y * 0.25 - sim.cameraY) * Math.min(1, dt * 8)
  } else if (sim.story.pedestal.bossActive) {
    sim.cameraX = sim.story.pedestal.x
    sim.cameraY = sim.story.pedestal.y + BOSS_CAMERA_OFFSET_Y
  } else {
    const targetCamX = p.x + p.vx * 0.14
    const targetCamY = p.y + p.vy * 0.14
    const camLerp = Math.min(1, dt * 8)
    sim.cameraX += (targetCamX - sim.cameraX) * camLerp
    sim.cameraY += (targetCamY - sim.cameraY) * camLerp
  }
}

function updatePlayer(sim: GameSimulation, input: InputState, dt: number): void {
  const p = sim.player
  runChaosGuarded(sim.chaos, p.lastValidX, p.lastValidY, 'player-update', () => {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
      triggerChaos(sim.chaos, p.lastValidX, p.lastValidY, 'player-non-finite')
      p.x = p.lastValidX
      p.y = p.lastValidY
      p.vx = 0
      p.vy = 0
    }

    p.hitFlashSec = Math.max(0, p.hitFlashSec - dt)
    p.invulnSec = Math.max(0, p.invulnSec - dt)
    p.starBounceSec = Math.max(0, p.starBounceSec - dt)
    p.honkTimerSec = Math.max(0, p.honkTimerSec - dt)
    p.honkCooldownSec = Math.max(0, p.honkCooldownSec - dt)
    p.swingCooldownSec = Math.max(0, p.swingCooldownSec - dt)

    if (p.foodEffect !== null) {
      p.foodEffectTimerSec -= dt
      if (p.foodEffectTimerSec <= 0) {
        p.foodEffect = null
        p.foodEffectTimerSec = 0
        p.fireCooldownSec = 0
      }
    }

    let moveX = 0
    let moveY = 0
    if (input.heldCodes.has('ArrowLeft') || input.heldCodes.has('KeyA')) moveX -= 1
    if (input.heldCodes.has('ArrowRight') || input.heldCodes.has('KeyD')) moveX += 1
    if (input.heldCodes.has('ArrowUp') || input.heldCodes.has('KeyW')) moveY -= 1
    if (input.heldCodes.has('ArrowDown') || input.heldCodes.has('KeyS')) moveY += 1

    if (moveX === 0 && moveY === 0 && sim.story.location === 'cave' && input.touchDpadDir) {
      if (input.touchDpadDir === 'ArrowLeft') moveX -= 1
      else if (input.touchDpadDir === 'ArrowRight') moveX += 1
      else if (input.touchDpadDir === 'ArrowUp') moveY -= 1
      else moveY += 1
    }

    const playerScale = getPlayerScale(p, sim.story.location === 'cave')
    const heroCenterX = p.x
    const heroCenterY = p.y - 28 * playerScale
    let moveLen = Math.hypot(moveX, moveY)
    if (moveLen > 0) {
      moveX /= moveLen
      moveY /= moveLen
      p.facingAngle = Math.atan2(moveY, moveX)
      if (moveX < -0.1) p.facingX = -1
      else if (moveX > 0.1) p.facingX = 1
    } else if (input.touchJoystickActive && sim.story.location !== 'cave') {
      // Floating ghost joystick feeds pre-damped velocity directly with no 4-second auto-stop.
      const touchLen = Math.hypot(input.touchMoveX, input.touchMoveY)
      if (touchLen > 0.001) {
        moveX = input.touchMoveX
        moveY = input.touchMoveY
        moveLen = touchLen
        p.facingAngle = Math.atan2(moveY, moveX)
        if (moveX < -0.02) p.facingX = -1
        else if (moveX > 0.02) p.facingX = 1
      }
    } else if (input.pointerActive && sim.story.location !== 'cave') {
      // Steer toward the cursor once it leaves the cozy deadzone around the hero.
      let dx: number
      let dy: number
      if (input.pointerLocked) {
        const clamped = clampPointerToCircle(input.pointerOffsetX, input.pointerOffsetY)
        input.pointerOffsetX = clamped.x
        input.pointerOffsetY = clamped.y
        dx = clamped.x
        dy = clamped.y
      } else {
        dx = sim.cameraX + input.pointerOffsetX - heroCenterX
        dy = sim.cameraY + input.pointerOffsetY - heroCenterY
      }
      const dist = Math.hypot(dx, dy)
      if (dist > POINTER_DEADZONE_RADIUS_PX) {
        const angle = Math.atan2(dy, dx)
        if (input.pointerAnchorAngle === null) {
          input.pointerAnchorAngle = angle
          input.pointerIdleSec = dt
        } else {
          const angleDiff = Math.abs(
            Math.atan2(
              Math.sin(angle - input.pointerAnchorAngle),
              Math.cos(angle - input.pointerAnchorAngle)
            )
          )
          if (angleDiff <= POINTER_AUTO_STOP_ARC_RAD) {
            input.pointerIdleSec += dt
          } else {
            input.pointerAnchorAngle = angle
            input.pointerIdleSec = 0
          }
        }

        if (input.pointerIdleSec >= POINTER_AUTO_STOP_SEC) {
          // Auto-stop and recenter cursor after drifting in the same ~5° arc too long.
          input.pointerIdleSec = 0
          input.pointerAnchorAngle = null
          input.pointerOffsetX = 0
          input.pointerOffsetY = 0
          if (!input.pointerLocked) {
            input.pointerActive = false
          }
        } else {
          const rawThrottle =
            (dist - POINTER_DEADZONE_RADIUS_PX) /
            (POINTER_FULL_SPEED_RADIUS_PX - POINTER_DEADZONE_RADIUS_PX)
          // Gently eased & dampened curve so hitting the outer ring never feels runaway.
          const throttle = computeEaseThrottle(rawThrottle)
          moveX = (dx / dist) * throttle
          moveY = (dy / dist) * throttle
          moveLen = throttle
          p.facingAngle = angle
          if (dx < -4) p.facingX = -1
          else if (dx > 4) p.facingX = 1
        }
      } else {
        input.pointerIdleSec = 0
        input.pointerAnchorAngle = null
      }
    }

    const fairyBoost = p.hasFairyBoon ? 1.24 : 1
    const mountBoost = p.mount ? 1.55 : 1
    const speedBoost =
      p.foodEffect === 'turbo'
        ? 1.72
        : p.foodEffect === 'tiny'
          ? TINY_SPEED_MULTIPLIER
          : p.foodEffect === 'rainbow'
            ? RAINBOW_SPEED_MULTIPLIER
            : p.foodEffect === 'giant'
              ? 0.9
              : 1
    const rawMaxSpeed = PLAYER_SPEED_BASE * speedBoost * fairyBoost * mountBoost
    // Inside the geode platforming room, keep pace crisp and non-slippery.
    const maxSpeed = sim.story.location === 'cave' ? Math.min(rawMaxSpeed, 235) : rawMaxSpeed
    const accel = sim.story.location === 'cave' ? 16 : moveLen > 0 ? 12 : 8.5
    p.vx += (moveX * maxSpeed - p.vx) * Math.min(1, accel * dt)
    p.vy += (moveY * maxSpeed - p.vy) * Math.min(1, accel * dt)

    const prevX = p.x
    const prevY = p.y
    p.x += p.vx * dt
    p.y += p.vy * dt

    // Resolve collisions against cave walls OR surface solid decor.
    const boxW = PLAYER_RADIUS_W * Math.min(1.25, playerScale)
    const boxH = PLAYER_RADIUS_H * Math.min(1.25, playerScale)
    let collidedSolid = false

    if (sim.story.location === 'cave') {
      const angle = Math.atan2(p.y / CAVE_RY, p.x / CAVE_RX)
      const wall = getGeodeWallPoint(angle, 0.85)
      const normDist = Math.hypot(
        p.x / Math.max(1, Math.abs(wall.x) || CAVE_RX),
        p.y / Math.max(1, Math.abs(wall.y) || CAVE_RY)
      )
      // Smoothly clamp inside the horizontal potato geode interior (keeping doorway accessible).
      const wallRadius = Math.hypot(wall.x, wall.y)
      const curRadius = Math.hypot(p.x, p.y)
      if (curRadius > wallRadius && curRadius > 0.001 && !(Math.abs(p.x) < 58 && p.y > 0)) {
        p.x = (p.x / curRadius) * wallRadius
        p.y = (p.y / curRadius) * wallRadius
      }
      if (normDist > 1.4 && curRadius > wallRadius) {
        p.x = (p.x / curRadius) * wallRadius
        p.y = (p.y / curRadius) * wallRadius
      }
      if (p.y > CAVE_EXIT_Y + 12) {
        p.y = CAVE_EXIT_Y + 12
      }
    } else {
      if (p.foodEffect !== 'ghost') {
        for (const decor of sim.decors) {
          if (!decor.solid) continue
          const moverRect = { h: boxH, w: boxW, x: p.x - boxW / 2, y: p.y - boxH }
          const obsW = 52 * decor.scale * (decor.wide ? 1.85 : 1)
          const obsH = 34 * decor.scale * (decor.wide ? 0.85 : 1)
          const obstacleRect = {
            h: obsH,
            w: obsW,
            x: decor.x - obsW / 2,
            y: decor.y - obsH
          }
          const push = resolveAabbOverlap(moverRect, obstacleRect)
          if (push) {
            p.x += push.x
            p.y += push.y
            collidedSolid = true
          }
        }
      }

      if (sim.story.pedestal.bossActive) {
        const bounds = getBossArenaBounds(sim)
        const clampedX = Math.max(bounds.minX, Math.min(bounds.maxX, p.x))
        const clampedY = Math.max(bounds.minY, Math.min(bounds.maxY, p.y))
        if (clampedX !== p.x) {
          p.x = clampedX
          p.vx = 0
        }
        if (clampedY !== p.y) {
          p.y = clampedY
          p.vy = 0
        }
      }
    }

    // Playful stuck-collision chaos recovery.
    const movedDist = Math.hypot(p.x - prevX, p.y - prevY)
    if (collidedSolid && moveLen > 0 && movedDist < 0.35) {
      p.stuckTimerSec += dt
      if (p.stuckTimerSec > 1.8) {
        p.stuckTimerSec = 0
        triggerChaos(sim.chaos, p.x, p.y, 'stuck-collision')
        p.vx = -moveX * 260
        p.vy = -moveY * 260
      }
    } else {
      p.stuckTimerSec = 0
      if (!collidedSolid) {
        p.lastValidX = p.x
        p.lastValidY = p.y
      }
    }

    // Paper Mario walking hop wobble (faster gallop when mounted, springy shockwaves when bouncy!).
    const currentSpeed = Math.hypot(p.vx, p.vy)
    if (currentSpeed > 25) {
      const hopRate =
        p.foodEffect === 'turbo' ? 17 : p.mount ? 15 : p.foodEffect === 'bouncy' ? 13.5 : 12
      const prevSin = Math.sin(p.walkPhase)
      p.walkPhase += dt * hopRate
      const nextSin = Math.sin(p.walkPhase)
      const hopPeak = p.foodEffect === 'bouncy' ? 34 : p.mount ? 18 : p.hasFairyBoon ? 18 : 12
      p.hopHeight = Math.abs(nextSin) * hopPeak

      if (prevSin < 0 && nextSin >= 0) {
        if (p.foodEffect === 'bouncy') {
          triggerBouncyShockwave(sim)
        } else {
          playSound('stepHop')
        }
        if (p.foodEffect === 'giant') {
          sim.shakeIntensity = Math.max(sim.shakeIntensity, 2.2)
          spawnDust(sim, p.x, p.y)
        } else if (p.foodEffect === 'turbo' || p.hasFairyBoon || p.mount) {
          spawnDust(sim, p.x, p.y)
        }
      }
    } else {
      p.hopHeight = Math.max(0, p.hopHeight - dt * 95)
    }

    // Fire breath: automatically burp fireballs in the hero's facing direction!
    if (p.foodEffect === 'fire' && sim.story.location === 'world') {
      p.fireCooldownSec -= dt
      if (p.fireCooldownSec <= 0) {
        p.fireCooldownSec = FIRE_SHOOT_INTERVAL_SEC
        fireBreathOrb(sim)
      }
    }

    // Rainbow, turbo wind/gold sparkle, or Fairy sparkle trail!
    if (
      p.foodEffect === 'rainbow' ||
      (p.foodEffect === 'turbo' && currentSpeed > 45) ||
      (p.hasFairyBoon && currentSpeed > 45)
    ) {
      p.rainbowTrailTimerSec -= dt
      if (p.rainbowTrailTimerSec <= 0) {
        p.rainbowTrailTimerSec =
          p.foodEffect === 'rainbow' ? 0.055 : p.foodEffect === 'turbo' ? 0.065 : 0.14
        const color =
          p.foodEffect === 'rainbow'
            ? (RAINBOW_TRAIL_COLORS[
                Math.floor(sim.elapsedSec * 12) % RAINBOW_TRAIL_COLORS.length
              ] ?? '#ffca3a')
            : p.foodEffect === 'turbo'
              ? Math.random() < 0.5
                ? '#f5c423'
                : '#fff9db'
              : Math.random() < 0.5
                ? '#ffc9f0'
                : '#ffd43b'
        pushFx(sim, {
          color,
          lifeSec: p.foodEffect === 'turbo' ? 0.42 : 0.65,
          maxLifeSec: p.foodEffect === 'turbo' ? 0.42 : 0.65,
          rotation: Math.random() * Math.PI * 2,
          rotationSpeed: (Math.random() - 0.5) * 4,
          shape: p.foodEffect === 'turbo' && Math.random() < 0.45 ? 'circle' : 'sparkle',
          size: p.foodEffect === 'turbo' ? 7 + Math.random() * 6 : 10 + Math.random() * 8,
          vx:
            p.foodEffect === 'turbo'
              ? -p.vx * 0.18 + (Math.random() - 0.5) * 35
              : (Math.random() - 0.5) * 35,
          vy:
            p.foodEffect === 'turbo'
              ? -p.vy * 0.18 + (Math.random() - 0.5) * 24
              : -25 - Math.random() * 35,
          x: p.x + (Math.random() - 0.5) * 20,
          y: p.y - 10 - Math.random() * 20
        })
      }
    }

    // Keep the virtual cursor display anchored to the updated hero position (hidden inside the cave).
    const postCenterX = p.x
    const postCenterY = p.y - 28 * playerScale
    const inCave = sim.story.location === 'cave'
    sim.pointerCursor.active = input.pointerActive && !inCave
    sim.pointerCursor.locked = input.pointerLocked && !inCave
    sim.pointerCursor.heroCenterX = postCenterX
    sim.pointerCursor.heroCenterY = postCenterY
    if (input.pointerLocked) {
      sim.pointerCursor.cursorX = postCenterX + input.pointerOffsetX
      sim.pointerCursor.cursorY = postCenterY + input.pointerOffsetY
    } else {
      sim.pointerCursor.cursorX = sim.cameraX + input.pointerOffsetX
      sim.pointerCursor.cursorY = sim.cameraY + input.pointerOffsetY
    }

    // Easy mode: auto-swing or auto-shoot whenever an enemy enters weapon range!
    if (sim.easyMode && sim.story.location === 'world' && p.weapon && p.swingCooldownSec <= 0) {
      const target = findEasyModeTarget(sim, p, p.weapon, playerScale)
      if (target) {
        const aimAngle = Math.atan2(
          target.y - 24 * target.scale - postCenterY,
          target.x - postCenterX
        )
        p.facingAngle = aimAngle
        if (target.x < p.x - 4) p.facingX = -1
        else if (target.x > p.x + 4) p.facingX = 1
        triggerWeaponAttack(sim, p, p.weapon)
      }
    }

    // Weapon action: blunt melee swing OR janky shooting weapon with unlimited ammo!
    if (input.swingQueued) {
      input.swingQueued = false
      if (p.weapon && p.swingCooldownSec <= 0) {
        triggerWeaponAttack(sim, p, p.weapon)
      } else if (!p.weapon) {
        // Playful hop if pressing Space with empty hands!
        p.hopHeight = Math.max(p.hopHeight, 18)
        playSound('stepHop')
      }
    }

    if (p.swingTimerSec > 0) {
      p.swingTimerSec = Math.max(0, p.swingTimerSec - dt)
      if (p.weapon?.kind === 'blunt' && sim.story.location === 'world') {
        checkWeaponSwingHits(sim)
      }
    }
  })
}

export function getPlayerScale(p: PlayerEntity, inCave = false): number {
  if (inCave) return 0.62
  if (p.foodEffect === 'giant') return 1.58
  if (p.foodEffect === 'tiny') return 0.62
  return 1
}

function triggerWeaponAttack(sim: GameSimulation, p: PlayerEntity, weapon: EquippedWeapon): void {
  if (weapon.kind === 'shooting') {
    fireShootingWeapon(sim, weapon)
  } else {
    p.swingTimerSec = SWING_DURATION_SEC
    p.swingCooldownSec = SWING_COOLDOWN_SEC
    p.swingAngle = p.facingAngle
    p.swingHitIds.clear()
    playSound('weaponSwing')
  }
}

function findEasyModeTarget(
  sim: GameSimulation,
  p: PlayerEntity,
  weapon: EquippedWeapon,
  playerScale: number
): EnemyEntity | null {
  const heroCenterY = p.y - 28 * playerScale
  const magicianBonus = p.hasMagicianBoon ? 1.3 : 1
  const meleeReach = weapon.reachPx * (p.foodEffect === 'giant' ? 1.45 : 1) * magicianBonus

  let best: EnemyEntity | null = null
  let bestDist = Number.POSITIVE_INFINITY
  for (const enemy of sim.enemies) {
    const dist = Math.hypot(enemy.x - p.x, enemy.y - 24 * enemy.scale - heroCenterY)
    const maxRange =
      weapon.kind === 'shooting'
        ? EASY_MODE_SHOOT_RANGE_PX + 24 * enemy.scale
        : meleeReach * 1.15 + 30 * enemy.scale
    if (dist <= maxRange && dist < bestDist) {
      bestDist = dist
      best = enemy
    }
  }
  return best
}

function getDistanceToEnemyHitbox(enemy: EnemyEntity, targetX: number, targetY: number): number {
  const topY = enemy.isTall
    ? enemy.y - 56 * enemy.scale * ENEMY_TALL_SCALE
    : enemy.y - 24 * enemy.scale
  const bottomY = enemy.y - 24 * enemy.scale
  return distanceToSegment(targetX, targetY, enemy.x, bottomY, enemy.x, topY)
}

function hitEnemy(
  sim: GameSimulation,
  enemyIndex: number,
  damage: number,
  knockAngle: number,
  knockForce: number,
  hitX: number,
  hitY: number,
  shake: number
): void {
  const enemy = sim.enemies[enemyIndex]
  if (!enemy) return
  if (enemy.spawnInvulnSec > 0) {
    playSound('shieldClink')
    spawnFxRing(sim, enemy.x, enemy.y - 40 * enemy.scale, '#f5c423', 48)
    spawnStars(sim, hitX, hitY, 3)
    return
  }
  if (enemy.frozenSec > 0) {
    enemy.frozenSec = 0
    playSound('iceShatter')
    spawnIceShatter(sim, enemy.x, enemy.y - 30 * enemy.scale)
  }
  enemy.hp -= damage
  enemy.hitFlashSec = 0.16
  enemy.vx = Math.cos(knockAngle) * knockForce
  enemy.vy = Math.sin(knockAngle) * knockForce
  sim.shakeIntensity = Math.max(sim.shakeIntensity, shake)

  if (enemy.hp <= 0) {
    defeatEnemy(sim, enemyIndex)
  } else {
    playSound('enemyHit')
    spawnStars(sim, enemy.x, enemy.y - 34 * enemy.scale * (enemy.isTall ? ENEMY_TALL_SCALE : 1), 4)
  }
}

function checkWeaponSwingHits(sim: GameSimulation): void {
  const p = sim.player
  if (!p.weapon) return

  const scale = getPlayerScale(p)
  const magicianBonus = p.hasMagicianBoon ? 1.3 : 1
  const reach = p.weapon.reachPx * (p.foodEffect === 'giant' ? 1.45 : 1) * magicianBonus
  const hitCenterX = p.x + Math.cos(p.swingAngle) * (reach * 0.62)
  const hitCenterY = p.y - 22 * scale + Math.sin(p.swingAngle) * (reach * 0.5)
  const hitRadius = reach * 0.65

  for (let i = sim.enemies.length - 1; i >= 0; i--) {
    const enemy = sim.enemies[i]
    if (!enemy || p.swingHitIds.has(enemy.spawnId)) continue
    const dist = getDistanceToEnemyHitbox(enemy, hitCenterX, hitCenterY)
    const enemyRadius = 30 * enemy.scale * (enemy.isTall ? 1.2 : 1)
    if (dist > hitRadius + enemyRadius) continue

    p.swingHitIds.add(enemy.spawnId)
    const dmg = (p.foodEffect === 'giant' ? 2 : 1) + (p.hasMagicianBoon ? 1 : 0)
    const knockAngle = Math.atan2(enemy.y - p.y, enemy.x - p.x)
    const knockForce = (p.foodEffect === 'giant' ? 520 : 380) * (p.hasMagicianBoon ? 1.3 : 1)
    hitEnemy(
      sim,
      i,
      dmg,
      knockAngle,
      knockForce,
      hitCenterX,
      hitCenterY,
      p.foodEffect === 'giant' ? 9 : 5
    )
  }

  // Open chests on melee swing!
  for (let ci = sim.chests.length - 1; ci >= 0; ci--) {
    const chest = sim.chests[ci]
    if (!chest || p.swingHitIds.has(chest.spawnId)) continue
    const dist = Math.hypot(chest.x - hitCenterX, chest.y - 24 * chest.scale - hitCenterY)
    if (dist > hitRadius + 30 * chest.scale) continue
    p.swingHitIds.add(chest.spawnId)
    openChest(sim, ci)
  }

  // Friendly animals cannot be killed — they just do a happy/startled hop!
  for (const animal of sim.animals) {
    if (p.swingHitIds.has(animal.spawnId)) continue
    const dist = Math.hypot(animal.x - hitCenterX, animal.y - 24 * animal.scale - hitCenterY)
    if (dist > hitRadius + 30 * animal.scale) continue
    p.swingHitIds.add(animal.spawnId)
    animal.happyTimerSec = 0.65
    animal.vy -= 40
    playSound('stepHop')
    spawnStars(sim, animal.x, animal.y - 34 * animal.scale, 3)
  }
}

function resolveProjectileAssetId(sim: GameSimulation, weapon: EquippedWeapon): string | null {
  if (weapon.ammoAssetId && sim.assetsById.has(weapon.ammoAssetId)) {
    return weapon.ammoAssetId
  }
  if (sim.catalog.throwables.length > 0) {
    const picked = sim.catalog.throwables[Math.floor(Math.random() * sim.catalog.throwables.length)]
    return picked?.id ?? null
  }
  return null
}

function fireShootingWeapon(sim: GameSimulation, weapon: EquippedWeapon): void {
  const p = sim.player
  const scale = getPlayerScale(p)
  p.swingTimerSec = 0.14
  p.swingCooldownSec = SHOOT_COOLDOWN_SEC
  p.swingAngle = p.facingAngle

  const barrelX = p.x + Math.cos(p.facingAngle) * 34 * scale
  const barrelY = p.y - 28 * scale - p.hopHeight + Math.sin(p.facingAngle) * 20 * scale
  const ammoAssetId = resolveProjectileAssetId(sim, weapon)

  // Playful janky misfire (~16% chance): comical puff, tiny hop, and a wobbly dud plop!
  if (Math.random() < SHOOT_MISFIRE_CHANCE) {
    playSound('misfire')
    p.hopHeight = Math.max(p.hopHeight, 14)
    p.vx -= Math.cos(p.facingAngle) * 90
    p.vy -= Math.sin(p.facingAngle) * 90
    spawnDust(sim, barrelX, barrelY)
    spawnStars(sim, barrelX, barrelY, 3)
    const dudAngle = p.facingAngle + (Math.random() - 0.5) * 0.7
    pushProjectile(sim, {
      assetId: ammoAssetId,
      isDud: true,
      kind: 'standard',
      lifeSec: 0.45,
      powerCharged: false,
      spinAngle: 0,
      spinSpeed: 8,
      variantIndex: Math.floor(Math.random() * 3),
      vx: Math.cos(dudAngle) * 145,
      vy: Math.sin(dudAngle) * 145,
      x: barrelX,
      y: barrelY
    })
    return
  }

  playSound('shootPop')
  spawnDust(sim, barrelX, barrelY)
  const offsets = p.hasMagicianBoon ? [-0.14, 0.14] : [0]
  for (const baseOffset of offsets) {
    const spread = (Math.random() - 0.5) * 2 * SHOOT_SPREAD_RAD
    const angle = p.facingAngle + baseOffset + spread
    const speed = PROJECTILE_SPEED_PX * (0.9 + Math.random() * 0.22)
    pushProjectile(sim, {
      assetId: ammoAssetId,
      isDud: false,
      kind: 'standard',
      lifeSec: 1.5,
      powerCharged: p.hasMagicianBoon,
      spinAngle: Math.random() * Math.PI * 2,
      spinSpeed: (Math.random() < 0.5 ? -1 : 1) * (10 + Math.random() * 6),
      variantIndex: Math.floor(Math.random() * 3),
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      x: barrelX,
      y: barrelY
    })
  }
}

function fireBreathOrb(sim: GameSimulation): void {
  const p = sim.player
  const scale = getPlayerScale(p)
  const angle = p.facingAngle
  const spawnX = p.x + Math.cos(angle) * 28 * scale
  const spawnY = p.y - 26 * scale - p.hopHeight + Math.sin(angle) * 18 * scale
  playSound('fireBurp')
  pushProjectile(sim, {
    assetId: null,
    isDud: false,
    kind: 'fireball',
    lifeSec: 1.35,
    powerCharged: false,
    spinAngle: angle,
    spinSpeed: 0,
    variantIndex: 0,
    vx: Math.cos(angle) * FIREBALL_SPEED_PX,
    vy: Math.sin(angle) * FIREBALL_SPEED_PX,
    x: spawnX,
    y: spawnY
  })
  for (let i = 0; i < 4; i++) {
    const sparkAngle = angle + (Math.random() - 0.5) * 0.9
    const sparkSpeed = 60 + Math.random() * 80
    pushFx(sim, {
      color: i % 2 === 0 ? '#ff922b' : '#ffd43b',
      lifeSec: 0.26,
      maxLifeSec: 0.26,
      rotation: 0,
      rotationSpeed: 0,
      shape: 'circle',
      size: 5 + Math.random() * 3,
      vx: Math.cos(sparkAngle) * sparkSpeed,
      vy: Math.sin(sparkAngle) * sparkSpeed,
      x: spawnX,
      y: spawnY
    })
  }
}

function triggerBouncyShockwave(sim: GameSimulation): void {
  const p = sim.player
  playSound('bouncyHop')
  spawnFxRing(sim, p.x, p.y, '#7bd34e', BOUNCY_SHOCKWAVE_RADIUS_PX * 0.52)
  spawnFxRing(sim, p.x, p.y, '#f5c423', BOUNCY_SHOCKWAVE_RADIUS_PX * 0.34)
  if (sim.story.location !== 'world') return
  for (const enemy of sim.enemies) {
    if (enemy.isGigaBoss) continue
    const dx = enemy.x - p.x
    const dy = enemy.y - p.y
    const dist = Math.hypot(dx, dy)
    if (dist > BOUNCY_SHOCKWAVE_RADIUS_PX) continue
    const angle = dist > 0.001 ? Math.atan2(dy, dx) : Math.random() * Math.PI * 2
    enemy.vx = Math.cos(angle) * 380
    enemy.vy = Math.sin(angle) * 380
    enemy.hitFlashSec = Math.max(enemy.hitFlashSec, 0.14)
    spawnStars(sim, enemy.x, enemy.y - 26 * enemy.scale, 3)
  }
}

function pushProjectile(sim: GameSimulation, proj: ProjectileEntity): void {
  sim.projectiles.push(proj)
  if (sim.projectiles.length > PROJECTILE_MAX) {
    sim.projectiles.splice(0, sim.projectiles.length - PROJECTILE_MAX)
  }
}

function updateProjectiles(sim: GameSimulation, dt: number): void {
  for (let i = sim.projectiles.length - 1; i >= 0; i--) {
    const proj = sim.projectiles[i]
    if (!proj) continue

    proj.lifeSec -= dt
    proj.spinAngle += proj.spinSpeed * dt
    proj.x += proj.vx * dt
    proj.y += proj.vy * dt

    if (proj.isDud) {
      proj.vx *= Math.exp(-4.5 * dt)
      proj.vy *= Math.exp(-4.5 * dt)
    }

    if (proj.kind === 'fireball' && Math.random() < dt * 32) {
      pushFx(sim, {
        color: Math.random() < 0.5 ? '#ff7b00' : '#ffe066',
        lifeSec: 0.28,
        maxLifeSec: 0.28,
        rotation: 0,
        rotationSpeed: 0,
        shape: 'circle',
        size: 5 + Math.random() * 4,
        vx: (Math.random() - 0.5) * 40,
        vy: -20 - Math.random() * 35,
        x: proj.x + (Math.random() - 0.5) * 10,
        y: proj.y + (Math.random() - 0.5) * 10
      })
    }

    if (proj.lifeSec <= 0) {
      spawnDust(sim, proj.x, proj.y)
      sim.projectiles.splice(i, 1)
      continue
    }

    if (sim.story.location === 'cave') {
      const angle = Math.atan2(proj.y / CAVE_RY, proj.x / CAVE_RX)
      const wall = getGeodeWallPoint(angle, 0.92)
      if (Math.hypot(proj.x, proj.y) > Math.hypot(wall.x, wall.y)) {
        spawnStars(sim, proj.x, proj.y, 3)
        sim.projectiles.splice(i, 1)
      }
      continue
    }

    // Check enemy hits on the surface map!
    let hit = false
    for (let ei = sim.enemies.length - 1; ei >= 0; ei--) {
      const enemy = sim.enemies[ei]
      if (!enemy) continue
      const dist = getDistanceToEnemyHitbox(enemy, proj.x, proj.y)
      const enemyRadius = 34 * enemy.scale * (enemy.isTall ? 1.2 : 1)
      if (dist > enemyRadius + 16) continue

      hit = true
      const dmg = proj.isDud ? 1 : proj.powerCharged ? 2 : 1
      const knockAngle = Math.atan2(proj.vy, proj.vx)
      const knockForce = proj.isDud ? 180 : proj.powerCharged ? 460 : 320
      hitEnemy(sim, ei, dmg, knockAngle, knockForce, proj.x, proj.y, proj.powerCharged ? 7 : 4)
      break
    }

    if (!hit) {
      // Open chests on projectile hit!
      for (let ci = sim.chests.length - 1; ci >= 0; ci--) {
        const chest = sim.chests[ci]
        if (!chest) continue
        const dist = Math.hypot(chest.x - proj.x, chest.y - 24 * chest.scale - proj.y)
        if (dist > 34 * chest.scale + 16) continue
        hit = true
        openChest(sim, ci)
        break
      }
    }

    if (!hit) {
      // Friendly animals cannot be harmed by projectiles either!
      for (const animal of sim.animals) {
        const dist = Math.hypot(animal.x - proj.x, animal.y - 24 * animal.scale - proj.y)
        if (dist > 30 * animal.scale + 16) continue
        hit = true
        animal.happyTimerSec = 0.65
        playSound('stepHop')
        spawnStars(sim, proj.x, proj.y, 3)
        break
      }
    }

    if (hit) {
      sim.projectiles.splice(i, 1)
      continue
    }

    // Clink off solid decor
    for (const decor of sim.decors) {
      if (!decor.solid) continue
      const halfW = 30 * decor.scale * (decor.wide ? 1.85 : 1)
      const halfH = 26 * decor.scale * (decor.wide ? 0.85 : 1)
      if (
        Math.abs(decor.x - proj.x) < halfW &&
        Math.abs(decor.y - 20 * decor.scale - proj.y) < halfH
      ) {
        spawnDust(sim, proj.x, proj.y)
        sim.projectiles.splice(i, 1)
        break
      }
    }
  }
}

function updateStoryElements(sim: GameSimulation, dt: number): void {
  const p = sim.player
  const story = sim.story
  story.caveTransitionCooldownSec = Math.max(0, story.caveTransitionCooldownSec - dt)
  story.crystalCave.gooBounceTimerSec = Math.max(0, story.crystalCave.gooBounceTimerSec - dt)
  story.fairy.bobPhase += dt * 3.8
  story.magician.bobPhase += dt * 2.6
  story.crystalCave.crystalBobPhase += dt * 3.2
  story.pedestal.pulsePhase += dt * 3.4

  if (story.location === 'cave') {
    const cave = story.crystalCave

    // Smoothly raise the crystal floor over the purple goo once the giant crystal is collected!
    if (cave.crystalCollected) {
      cave.floorRaiseProgress = Math.min(1, cave.floorRaiseProgress + dt / 1.35)
      cave.gooGraceTimerSec = 0
    } else if (isPointOnCavePlatform(p.x, p.y, cave.path)) {
      cave.gooGraceTimerSec = 0
    } else if (cave.gooBounceTimerSec <= 0) {
      // Brief coyote-time grace so clipping a 90° corner while turning doesn't immediately punish.
      cave.gooGraceTimerSec += dt
      if (cave.gooGraceTimerSec >= 0.1) {
        cave.gooGraceTimerSec = 0
        // Fell into the bubbling purple goo -> playful boing back to the straight start runway!
        cave.gooBounceTimerSec = 0.55
        story.caveTransitionCooldownSec = Math.max(story.caveTransitionCooldownSec, 0.65)
        playSound('gagBonk')
        spawnFxRing(sim, p.x, p.y, '#9c36b5', 46)
        for (let i = 0; i < 10; i++) {
          const a = (Math.PI * 2 * i) / 10
          pushFx(sim, {
            color: i % 2 === 0 ? '#ae3ec9' : '#da77f2',
            lifeSec: 0.5,
            maxLifeSec: 0.5,
            rotation: 0,
            rotationSpeed: 0,
            shape: 'circle',
            size: 8 + Math.random() * 6,
            vx: Math.cos(a) * (70 + Math.random() * 55),
            vy: Math.sin(a) * (70 + Math.random() * 55) - 55,
            x: p.x,
            y: p.y
          })
        }
        p.x = CAVE_EXIT_X
        p.y = CAVE_RESPAWN_Y
        p.lastValidX = p.x
        p.lastValidY = p.y
        p.vx = 0
        p.vy = 0
        p.hopHeight = 36
        sim.shakeIntensity = Math.max(sim.shakeIntensity, 5)
      }
    }

    // Collect the glowing Crystal inside the cave!
    if (!cave.crystalCollected && Math.hypot(p.x - CAVE_CRYSTAL_X, p.y - CAVE_CRYSTAL_Y) < 62) {
      cave.crystalCollected = true
      p.hasCrystal = true
      sim.stats.crystalsCollected += 1
      p.hopHeight = 32
      playSound('magicChime')
      playSound('eventFanfare')
      spawnConfettiBurst(sim, CAVE_CRYSTAL_X, CAVE_CRYSTAL_Y - 24, 48)
      spawnFxRing(sim, CAVE_CRYSTAL_X, CAVE_CRYSTAL_Y - 12, '#3bc9db', 96)
      sim.activeEvent = {
        icon: 'crystal',
        kind: 'story',
        label: FR.arcade.story.crystalCollected,
        remainingSec: 5.5,
        totalSec: 5.5
      }
    }

    // Walk back out through the bottom exit doorway!
    if (
      story.caveTransitionCooldownSec <= 0 &&
      Math.hypot(p.x - CAVE_EXIT_X, p.y - CAVE_EXIT_Y) < 42
    ) {
      story.location = 'world'
      story.caveTransitionCooldownSec = 0.85
      sim.projectiles = []
      p.x = story.surfaceReturnX
      p.y = story.surfaceReturnY
      p.lastValidX = p.x
      p.lastValidY = p.y
      p.vx = 0
      p.vy = 0
      sim.cameraX = p.x
      sim.cameraY = p.y
      playSound('stepHop')
      spawnStars(sim, p.x, p.y - 24, 6)
    }
    return
  }

  // Surface world: Crystal Pedestal summons the Giga-Boss once the Crystal is brought to it!
  const pedestal = story.pedestal
  if (p.hasCrystal && !pedestal.activated && Math.hypot(p.x - pedestal.x, p.y - pedestal.y) < 76) {
    pedestal.activated = true
    pedestal.bossActive = true
    pedestal.bossSplashTimerSec = BOSS_SPLASH_DURATION_SEC
    pedestal.bossSplashTotalSec = BOSS_SPLASH_DURATION_SEC
    p.hopHeight = 30
    sim.shakeIntensity = Math.max(sim.shakeIntensity, 12)
    playSound('magicChime')
    playSound('eventFanfare')
    spawnFxRing(sim, pedestal.x, pedestal.y - 18, '#f5c423', 110)
    spawnConfettiBurst(sim, pedestal.x, pedestal.y - 36, 40)

    const bossRng = createPrng(sim.worldSeed ^ 0x9b055)
    const bossAsset = pickAsset(sim.catalog.enemies, bossRng)
    const bossMaxHp = p.hasMagicianBoon ? 20 : 10
    const bounds = getBossArenaBounds(sim)
    const spawnY = Math.max(bounds.minY + 90, pedestal.y - 130)
    sim.enemies.push({
      assetId: bossAsset?.id ?? null,
      chilledSec: 0,
      confusedSec: 0,
      facingX: 1,
      frozenSec: 0,
      hitFlashSec: 0,
      hp: bossMaxHp,
      isBlob: false,
      isExplosive: false,
      isGigaBoss: true,
      isMega: true,
      isMiniBlob: false,
      isTall: false,
      maxHp: bossMaxHp,
      scale: 2.8,
      spawnId: 'story:giga-boss',
      spawnInvulnSec: BOSS_SPAWN_INVULN_SEC,
      stompCooldownSec: 3.5,
      variantIndex: Math.floor(bossRng() * 3),
      vx: 0,
      vy: 0,
      wanderAngle: Math.PI / 2,
      wanderTimerSec: 2,
      wobblePhase: 0,
      x: pedestal.x,
      y: spawnY
    })

    // Guarantee at least one reachable chest inside the locked Giga-Boss arena.
    const hasArenaChest = sim.chests.some((chest) =>
      isInsideBossArenaChestZone(chest.x, chest.y, bounds)
    )
    if (!hasArenaChest) {
      const chestAssets = sim.catalog.stories.filter(
        (asset) => asset.deletedAt === null && asset.meta.storyRole === 'chest'
      )
      const chestAsset = pickAsset(chestAssets, bossRng)
      const chestPos = pickBossArenaChestPosition({
        bossX: pedestal.x,
        bossY: spawnY,
        bounds,
        decors: sim.decors,
        pedestalX: pedestal.x,
        pedestalY: pedestal.y,
        playerX: p.x
      })
      sim.chests.push({
        assetId: chestAsset?.id ?? null,
        bobPhase: bossRng() * Math.PI * 2,
        scale: 1,
        spawnId: BOSS_CHEST_SPAWN_ID,
        variantIndex: Math.floor(bossRng() * 3),
        x: chestPos.x,
        y: chestPos.y
      })
    }

    sim.activeEvent = {
      icon: 'bolt',
      kind: 'story',
      label: FR.arcade.story.bossSummoned,
      remainingSec: 5.5,
      totalSec: 5.5
    }
  }

  // Surface world: Fairy permanent boon (only active when a Fairy sprite is uploaded)
  if (
    story.fairy.assetId &&
    !story.fairy.boonGranted &&
    Math.hypot(p.x - story.fairy.x, p.y - story.fairy.y) < 68
  ) {
    story.fairy.boonGranted = true
    p.hasFairyBoon = true
    sim.stats.boonsCollected += 1
    p.hopHeight = 30
    playSound('magicChime')
    spawnConfettiBurst(sim, story.fairy.x, story.fairy.y - 36, 30)
    spawnFxRing(sim, story.fairy.x, story.fairy.y - 24, '#ff85b3', 72)
    sim.activeEvent = {
      icon: 'fairy',
      kind: 'story',
      label: FR.arcade.story.boonFairy,
      remainingSec: 5,
      totalSec: 5
    }
  }

  // Surface world: Magician permanent boon (only active when a Magician sprite is uploaded)
  if (
    story.magician.assetId &&
    !story.magician.boonGranted &&
    Math.hypot(p.x - story.magician.x, p.y - story.magician.y) < 68
  ) {
    story.magician.boonGranted = true
    p.hasMagicianBoon = true
    sim.stats.boonsCollected += 1
    p.hopHeight = 30
    playSound('magicChime')
    spawnConfettiBurst(sim, story.magician.x, story.magician.y - 36, 30)
    spawnFxRing(sim, story.magician.x, story.magician.y - 24, '#9775fa', 72)
    sim.activeEvent = {
      icon: 'wand',
      kind: 'story',
      label: FR.arcade.story.boonMagician,
      remainingSec: 5,
      totalSec: 5
    }
  }

  // Surface world: Walk into the Crystal Cave doorway (only active when uploaded)
  const cave = story.crystalCave
  if (
    cave.assetId &&
    story.caveTransitionCooldownSec <= 0 &&
    Math.hypot(p.x - cave.x, p.y - (cave.y - 8)) < 66
  ) {
    story.location = 'cave'
    story.caveTransitionCooldownSec = 0.75
    story.surfaceReturnX = cave.x
    story.surfaceReturnY = cave.y + 92
    sim.projectiles = []
    p.x = CAVE_EXIT_X
    p.y = CAVE_RESPAWN_Y
    p.lastValidX = p.x
    p.lastValidY = p.y
    p.vx = 0
    p.vy = 0
    sim.cameraX = 0
    sim.cameraY = 0
    playSound('magicChime')
    spawnStars(sim, p.x, p.y - 20, 8)
    sim.activeEvent = {
      icon: 'crystal',
      kind: 'story',
      label: FR.arcade.story.caveEntered,
      remainingSec: 3.5,
      totalSec: 3.5
    }
  }
}

/**
 * Generates an orthogonal (90-degree turns only) stone walkway inside the horizontal potato geode:
 * Exit pad -> always a straight vertical runway -> well-separated randomized 90-degree turns -> Crystal pad.
 * Guaranteed >= 104px vertical separation between parallel lanes so purple goo channels cannot be bypassed.
 */
export function buildCavePath(worldSeed: number): CavePathPoint[] {
  const rng = createPrng(worldSeed ^ 0x47e0de)
  const firstDir = rng() < 0.5 ? -1 : 1
  const yStraightEnd = Math.round(126 + rng() * 14)
  const x1 = Math.round(firstDir * (155 + rng() * 115))
  const yMid = Math.round(-4 + rng() * 20)
  const x2 = Math.round(-firstDir * (145 + rng() * 115))
  const yTopTurn = Math.round(-114 - rng() * 12)

  return [
    { x: CAVE_EXIT_X, y: CAVE_EXIT_Y },
    { x: CAVE_EXIT_X, y: yStraightEnd },
    { x: x1, y: yStraightEnd },
    { x: x1, y: yMid },
    { x: x2, y: yMid },
    { x: x2, y: yTopTurn },
    { x: CAVE_CRYSTAL_X, y: yTopTurn },
    { x: CAVE_CRYSTAL_X, y: CAVE_CRYSTAL_Y }
  ]
}

export function isPointOnCavePlatform(
  x: number,
  y: number,
  path: readonly CavePathPoint[]
): boolean {
  const safeHalfWidth = CAVE_PATH_HALF_WIDTH + CAVE_PLATFORM_FORGIVENESS_PX
  if (Math.hypot(x - CAVE_EXIT_X, y - CAVE_EXIT_Y) <= CAVE_START_PAD_RADIUS + 8) {
    return true
  }
  if (Math.hypot(x - CAVE_CRYSTAL_X, y - CAVE_CRYSTAL_Y) <= CAVE_CRYSTAL_PAD_RADIUS + 8) {
    return true
  }
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i]
    const b = path[i + 1]
    if (!a || !b) continue
    if (distanceToSegment(x, y, a.x, a.y, b.x, b.y) <= safeHalfWidth) {
      return true
    }
  }
  return false
}

function distanceToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax
  const dy = by - ay
  const lenSq = dx * dx + dy * dy
  if (lenSq < 0.0001) return Math.hypot(px - ax, py - ay)
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

function defeatEnemy(sim: GameSimulation, index: number): void {
  const enemy = sim.enemies[index]
  if (!enemy) return
  sim.enemies.splice(index, 1)
  sim.clearedSpawnIds.add(enemy.spawnId)
  sim.stats.enemiesKilled += 1
  playSound('enemyPop')

  if (enemy.isGigaBoss) {
    sim.story.pedestal.bossActive = false
    sim.story.pedestal.bossDefeated = true
    sim.player.hasBossCrown = true
    sim.stats.bossKilled += 1
    sim.player.hopHeight = 34
    sim.shakeIntensity = Math.max(sim.shakeIntensity, 14)
    playSound('eventFanfare')
    playSound('magicChime')
    triggerChaos(sim.chaos, enemy.x - 45, enemy.y - 50, 'giga-boss-fireworks-1')
    triggerChaos(sim.chaos, enemy.x + 45, enemy.y - 30, 'giga-boss-fireworks-2')
    spawnConfettiBurst(sim, enemy.x, enemy.y - 44, 72)
    spawnFxRing(sim, enemy.x, enemy.y - 32, '#f5c423', 130)
    dropRandomFood(sim, enemy.x - 56, enemy.y)
    dropRandomFood(sim, enemy.x + 56, enemy.y)
    dropRandomFood(sim, enemy.x, enemy.y - 44)
    dropRandomWeapon(sim, enemy.x - 28, enemy.y + 34)
    dropRandomWeapon(sim, enemy.x + 28, enemy.y + 34)
    sim.activeEvent = {
      icon: 'crown',
      kind: 'story',
      label: FR.arcade.story.bossDefeated,
      remainingSec: 6.5,
      totalSec: 6.5
    }
    return
  }

  if (enemy.isBlob && !enemy.isMiniBlob) {
    spawnBlobSplitChildren(sim, enemy)
  }

  if (enemy.isMega) {
    // Huge rainbow celebration!
    triggerChaos(sim.chaos, enemy.x, enemy.y - 40, 'mega-monster-victory')
    spawnConfettiBurst(sim, enemy.x, enemy.y - 40, 42)
    dropRandomFood(sim, enemy.x - 36, enemy.y)
    dropRandomFood(sim, enemy.x + 36, enemy.y)
    dropRandomWeapon(sim, enemy.x, enemy.y + 24)
    return
  }

  if (Math.random() < 0.28) {
    triggerChaos(sim.chaos, enemy.x, enemy.y - 24, 'enemy-silly-pop')
  } else {
    spawnConfettiBurst(sim, enemy.x, enemy.y - 24, 16)
  }

  // Occasional surprise drop so kids keep discovering toys and snacks.
  const dropRoll = Math.random()
  if (dropRoll < 0.32) {
    dropRandomFood(sim, enemy.x, enemy.y)
  } else if (dropRoll < 0.48) {
    dropRandomWeapon(sim, enemy.x, enemy.y)
  }
}

function spawnBlobSplitChildren(sim: GameSimulation, parent: EnemyEntity): void {
  const splitCount = Math.random() < 0.5 ? 2 : 3
  const baseAngle = Math.random() * Math.PI * 2
  const miniScale = Math.max(0.48, parent.scale * 0.56)
  spawnFxRing(sim, parent.x, parent.y - 16, '#4fa444', 74)
  spawnConfettiBurst(sim, parent.x, parent.y - 20, 14)

  for (let i = 0; i < splitCount; i++) {
    const angle = baseAngle + (Math.PI * 2 * i) / splitCount + (Math.random() - 0.5) * 0.35
    const offsetDist = 20 * parent.scale
    const burstSpeed = 175 + Math.random() * 45
    const childSpawnId = `blob-split:${String(sim.dropCounter++)}`
    // Protect freshly split mini blobs from being clipped by the same active swing frames.
    sim.player.swingHitIds.add(childSpawnId)
    sim.enemies.push({
      assetId: parent.assetId,
      chilledSec: 0,
      confusedSec: 0,
      facingX: Math.cos(angle) < 0 ? -1 : 1,
      frozenSec: 0,
      hitFlashSec: 0.14,
      hp: 1,
      isBlob: false,
      isExplosive: parent.isExplosive,
      isGigaBoss: false,
      isMega: false,
      isMiniBlob: true,
      isTall: parent.isTall,
      maxHp: 1,
      scale: miniScale,
      spawnId: childSpawnId,
      spawnInvulnSec: 0,
      stompCooldownSec: 0,
      variantIndex: parent.variantIndex,
      vx: Math.cos(angle) * burstSpeed,
      vy: Math.sin(angle) * burstSpeed,
      wanderAngle: angle,
      wanderTimerSec: 1.2 + Math.random(),
      wobblePhase: Math.random() * Math.PI * 2,
      x: parent.x + Math.cos(angle) * offsetDist,
      y: parent.y + Math.sin(angle) * offsetDist
    })
  }
}

function explodeEnemyOnContact(
  sim: GameSimulation,
  index: number,
  bounceAngle: number,
  playerScale: number
): void {
  const enemy = sim.enemies[index]
  if (!enemy) return
  const p = sim.player

  sim.enemies.splice(index, 1)
  sim.clearedSpawnIds.add(enemy.spawnId)

  p.vx = Math.cos(bounceAngle) * 560
  p.vy = Math.sin(bounceAngle) * 560
  p.hopHeight = 42
  p.invulnSec = 1.35
  p.starBounceSec = 1.0
  p.hitFlashSec = 0.25
  sim.shakeIntensity = Math.max(sim.shakeIntensity, 13)

  playSound('chaosBurst')
  playSound('enemyHit')
  spawnFxRing(sim, enemy.x, enemy.y - 18, '#df3b2c', 124)
  spawnFxRing(sim, enemy.x, enemy.y - 18, '#f5c423', 84)
  spawnConfettiBurst(sim, enemy.x, enemy.y - 20, 32)
  spawnStars(sim, p.x, p.y - 42 * playerScale, 10)

  // Blast wave playfully knocks back nearby enemies too!
  const blastRadius = 150
  for (const other of sim.enemies) {
    const dx = other.x - enemy.x
    const dy = other.y - enemy.y
    const dist = Math.hypot(dx, dy)
    if (dist > 0 && dist < blastRadius) {
      const push = ((blastRadius - dist) / blastRadius) * 420
      other.vx += (dx / dist) * push
      other.vy += (dy / dist) * push
      other.hitFlashSec = Math.max(other.hitFlashSec, 0.14)
    }
  }
}

function updateEnemies(sim: GameSimulation, dt: number): void {
  const p = sim.player
  for (let i = sim.enemies.length - 1; i >= 0; i--) {
    const enemy = sim.enemies[i]
    if (!enemy) continue

    const alive = runChaosGuarded(sim.chaos, enemy.x, enemy.y, 'enemy-update', () => {
      if (!Number.isFinite(enemy.x) || !Number.isFinite(enemy.y)) {
        triggerChaos(sim.chaos, p.x, p.y, 'enemy-non-finite')
        sim.enemies.splice(i, 1)
        return
      }

      const distToPlayer = Math.hypot(p.x - enemy.x, p.y - enemy.y)
      if (!enemy.isMega && !enemy.isGigaBoss && distToPlayer > ENEMY_DESPAWN_RANGE_PX) {
        sim.enemies.splice(i, 1)
        return
      }

      enemy.hitFlashSec = Math.max(0, enemy.hitFlashSec - dt)
      enemy.spawnInvulnSec = Math.max(0, enemy.spawnInvulnSec - dt)
      enemy.frozenSec = Math.max(0, enemy.frozenSec - dt)
      enemy.chilledSec = Math.max(0, enemy.chilledSec - dt)
      enemy.confusedSec = Math.max(0, enemy.confusedSec - dt)

      // Freeze aura: regular & mega enemies freeze solid; Giga-Boss gets a 50% chill.
      if (p.foodEffect === 'freeze' && distToPlayer <= FREEZE_AURA_RADIUS_PX) {
        if (enemy.isGigaBoss) {
          enemy.chilledSec = Math.max(enemy.chilledSec, 0.5)
        } else {
          enemy.frozenSec = FREEZE_DURATION_SEC
        }
      }

      // Ghost effect: regular & mega enemies near the ghostly hero get confused and flee.
      if (
        p.foodEffect === 'ghost' &&
        !enemy.isGigaBoss &&
        distToPlayer <= GHOST_CONFUSE_RADIUS_PX
      ) {
        enemy.confusedSec = 0.65
      }

      enemy.wobblePhase +=
        dt *
        (enemy.frozenSec > 0
          ? 2.2
          : enemy.chilledSec > 0
            ? 2.8
            : enemy.isGigaBoss
              ? 5.2
              : enemy.isMega
                ? 4.5
                : 7.2)

      if (enemy.isGigaBoss) {
        enemy.stompCooldownSec -= dt
        if (enemy.stompCooldownSec <= 0 && distToPlayer < 360) {
          enemy.stompCooldownSec = 4.5
          sim.shakeIntensity = Math.max(sim.shakeIntensity, 7)
          spawnFxRing(sim, enemy.x, enemy.y, '#f5c423', 96)
          spawnDust(sim, enemy.x, enemy.y)
          playSound('enemyHit')
        }
      }

      const chillMultiplier = enemy.chilledSec > 0 ? 0.5 : 1
      const aggroRange = enemy.isGigaBoss ? 900 : ENEMY_AGGRO_RANGE_PX
      const targetSpeed = (enemy.isGigaBoss ? 68 : enemy.isMega ? 54 : 78) * chillMultiplier
      if (enemy.frozenSec > 0) {
        const drag = Math.exp(-10 * dt)
        enemy.vx *= drag
        enemy.vy *= drag
      } else if (enemy.confusedSec > 0) {
        const awayAngle = Math.atan2(enemy.y - p.y, enemy.x - p.x)
        const fleeSpeed = 48
        enemy.vx += (Math.cos(awayAngle) * fleeSpeed - enemy.vx) * Math.min(1, 3 * dt)
        enemy.vy += (Math.sin(awayAngle) * fleeSpeed - enemy.vy) * Math.min(1, 3 * dt)
      } else if (distToPlayer < aggroRange) {
        const dirAngle = Math.atan2(p.y - enemy.y, p.x - enemy.x)
        enemy.vx += (Math.cos(dirAngle) * targetSpeed - enemy.vx) * Math.min(1, 3.2 * dt)
        enemy.vy += (Math.sin(dirAngle) * targetSpeed - enemy.vy) * Math.min(1, 3.2 * dt)
      } else {
        enemy.wanderTimerSec -= dt
        if (enemy.wanderTimerSec <= 0) {
          enemy.wanderTimerSec = 1.6 + Math.random() * 2.2
          enemy.wanderAngle = Math.random() * Math.PI * 2
        }
        const wanderSpeed = (enemy.isMega ? 28 : 42) * chillMultiplier
        enemy.vx += (Math.cos(enemy.wanderAngle) * wanderSpeed - enemy.vx) * Math.min(1, 2.5 * dt)
        enemy.vy += (Math.sin(enemy.wanderAngle) * wanderSpeed - enemy.vy) * Math.min(1, 2.5 * dt)
      }

      if (enemy.frozenSec <= 0) {
        if (enemy.vx < -5) enemy.facingX = -1
        else if (enemy.vx > 5) enemy.facingX = 1
      }

      enemy.x += enemy.vx * dt
      enemy.y += enemy.vy * dt

      // Keep the Giga-Boss inside the locked arena and bounce it cleanly off edges on knockback.
      if (enemy.isGigaBoss && sim.story.pedestal.bossActive) {
        const bounds = getBossArenaBounds(sim)
        const minX = bounds.minX + 36
        const maxX = bounds.maxX - 36
        const minY = bounds.minY + 90
        const maxY = bounds.maxY - 6
        if (enemy.x < minX) {
          enemy.x = minX
          enemy.vx = Math.abs(enemy.vx) * 0.72
          spawnDust(sim, enemy.x, enemy.y)
        } else if (enemy.x > maxX) {
          enemy.x = maxX
          enemy.vx = -Math.abs(enemy.vx) * 0.72
          spawnDust(sim, enemy.x, enemy.y)
        }
        if (enemy.y < minY) {
          enemy.y = minY
          enemy.vy = Math.abs(enemy.vy) * 0.72
          spawnDust(sim, enemy.x, enemy.y)
        } else if (enemy.y > maxY) {
          enemy.y = maxY
          enemy.vy = -Math.abs(enemy.vy) * 0.72
          spawnDust(sim, enemy.x, enemy.y)
        }
      }

      // Contact with player: frozen & confused enemies are harmless; rainbow launches regular enemies away!
      const playerScale = getPlayerScale(p)
      const contactDist = 30 * enemy.scale + 24 * playerScale
      if (distToPlayer < contactDist && enemy.frozenSec <= 0 && enemy.confusedSec <= 0) {
        if (p.foodEffect === 'rainbow' && !enemy.isGigaBoss) {
          if (enemy.hitFlashSec <= 0) {
            const awayAngle = Math.atan2(enemy.y - p.y, enemy.x - p.x)
            enemy.vx = Math.cos(awayAngle) * 520
            enemy.vy = Math.sin(awayAngle) * 520
            enemy.x += Math.cos(awayAngle) * 14
            enemy.y += Math.sin(awayAngle) * 14
            enemy.hitFlashSec = 0.22
            playSound('enemyPop')
            spawnConfettiBurst(sim, enemy.x, enemy.y - 24 * enemy.scale, 18)
            spawnFxRing(sim, enemy.x, enemy.y - 20 * enemy.scale, '#b24bf3', 46)
          }
          return
        }
        if (p.invulnSec <= 0) {
          const bounceAngle = Math.atan2(p.y - enemy.y, p.x - enemy.x)
          if (enemy.isExplosive && !enemy.isGigaBoss) {
            explodeEnemyOnContact(sim, i, bounceAngle, playerScale)
            return
          }
          p.vx = Math.cos(bounceAngle) * 340
          p.vy = Math.sin(bounceAngle) * 340
          p.hopHeight = 28
          p.invulnSec = 1.15
          p.starBounceSec = 0.85
          p.hitFlashSec = 0.18
          sim.shakeIntensity = Math.max(sim.shakeIntensity, 6)
          playSound('enemyHit')
          spawnStars(sim, p.x, p.y - 42 * playerScale, 7)
        }
      }
    })

    if (!alive) {
      sim.enemies.splice(i, 1)
    }
  }
}

function updateChests(sim: GameSimulation, dt: number): void {
  const p = sim.player
  for (let i = sim.chests.length - 1; i >= 0; i--) {
    const chest = sim.chests[i]
    if (!chest) continue
    chest.bobPhase += dt * 2.8

    const dist = Math.hypot(p.x - chest.x, p.y - chest.y)
    if (dist > ENEMY_DESPAWN_RANGE_PX) {
      sim.chests.splice(i, 1)
      continue
    }

    if (dist < CHEST_OPEN_RADIUS_PX) {
      openChest(sim, i)
    }
  }
}

function openChest(sim: GameSimulation, index: number): void {
  const chest = sim.chests[index]
  if (!chest) return
  sim.chests.splice(index, 1)
  sim.clearedSpawnIds.add(chest.spawnId)
  playSound('magicChime')
  playSound('enemyPop')
  spawnFxRing(sim, chest.x, chest.y - 24, '#f5c423', 68)
  spawnConfettiBurst(sim, chest.x, chest.y - 28, 22)
  spawnStars(sim, chest.x, chest.y - 36, 6)
  dropRandomWeapon(sim, chest.x, chest.y + 6, 0.35)
}

function updateWeapons(sim: GameSimulation, dt: number): void {
  const p = sim.player

  for (let i = sim.weapons.length - 1; i >= 0; i--) {
    const w = sim.weapons[i]
    if (!w) continue
    w.bobPhase += dt * 3.5
    if (w.pickupCooldownSec > 0) {
      w.pickupCooldownSec = Math.max(0, w.pickupCooldownSec - dt)
    }

    const dist = Math.hypot(p.x - w.x, p.y - w.y)
    if (dist > ENEMY_DESPAWN_RANGE_PX) {
      sim.weapons.splice(i, 1)
      continue
    }

    if (dist < 48 && w.pickupCooldownSec <= 0) {
      const previous = p.weapon
      equipWeapon(sim, i)
      if (previous) {
        sim.weapons.push({
          ammoAssetId: previous.ammoAssetId,
          assetId: previous.assetId,
          bobPhase: 0,
          kind: previous.kind,
          pickupCooldownSec: 1.4,
          reachPx: previous.reachPx,
          scale: 1,
          spawnId: `dropped:${String(sim.dropCounter++)}`,
          variantIndex: previous.variantIndex,
          x: p.x - p.facingX * 42,
          y: p.y + 12
        })
      }
      break
    }
  }
}

function updateMounts(sim: GameSimulation, input: InputState, dt: number): void {
  const p = sim.player
  let closestIdx = -1
  let closestDist = 128

  for (let i = sim.mounts.length - 1; i >= 0; i--) {
    const mount = sim.mounts[i]
    if (!mount) continue
    mount.isNearby = false

    const dist = Math.hypot(p.x - mount.x, p.y - mount.y)
    if (dist > ENEMY_DESPAWN_RANGE_PX) {
      sim.mounts.splice(i, 1)
      continue
    }

    mount.wobblePhase += dt * 4.5
    mount.wanderTimerSec -= dt
    if (mount.wanderTimerSec <= 0) {
      mount.wanderTimerSec = 2 + Math.random() * 2.5
      mount.wanderAngle = Math.random() * Math.PI * 2
    }
    const wanderSpeed = 28
    mount.vx += (Math.cos(mount.wanderAngle) * wanderSpeed - mount.vx) * Math.min(1, 2 * dt)
    mount.vy += (Math.sin(mount.wanderAngle) * wanderSpeed - mount.vy) * Math.min(1, 2 * dt)
    if (mount.vx < -5) mount.facingX = -1
    else if (mount.vx > 5) mount.facingX = 1
    mount.x += mount.vx * dt
    mount.y += mount.vy * dt

    if (dist < closestDist) {
      closestDist = dist
      closestIdx = i
    }
  }

  if (closestIdx >= 0 && !p.mount) {
    const nearby = sim.mounts[closestIdx]
    if (nearby) {
      nearby.isNearby = true
      if (input.swapQueued) {
        input.swapQueued = false
        sim.mounts.splice(closestIdx, 1)
        sim.clearedSpawnIds.add(nearby.spawnId)
        p.mount = {
          assetId: nearby.assetId,
          scale: nearby.scale,
          variantIndex: nearby.variantIndex
        }
        sim.stats.mountsRidden += 1
        p.hopHeight = Math.max(p.hopHeight, 26)
        playSound('powerUp')
        spawnFxRing(sim, p.x, p.y - 24, '#f5c423', 56)
        spawnStars(sim, p.x, p.y - 40, 5)
        return
      }
    }
  }

  if (input.swapQueued) {
    input.swapQueued = false
    if (p.mount) {
      dismountPlayer(sim)
    }
  }
}

function dismountPlayer(sim: GameSimulation): void {
  const p = sim.player
  if (!p.mount) return
  const oldMount = p.mount
  p.mount = null
  p.hopHeight = Math.max(p.hopHeight, 22)
  playSound('stepHop')
  spawnDust(sim, p.x, p.y)
  if (sim.story.location === 'world') {
    sim.mounts.push({
      assetId: oldMount.assetId,
      facingX: p.facingX,
      isNearby: false,
      scale: oldMount.scale,
      spawnId: `dismounted:${String(sim.dropCounter++)}`,
      variantIndex: oldMount.variantIndex,
      vx: 0,
      vy: 0,
      wanderAngle: Math.random() * Math.PI * 2,
      wanderTimerSec: 2,
      wobblePhase: 0,
      x: p.x - p.facingX * 24,
      y: p.y + 8
    })
  }
}

function updateAnimals(sim: GameSimulation, dt: number): void {
  const p = sim.player
  const bySpawnId = new Map<string, AnimalEntity>()
  for (const animal of sim.animals) {
    bySpawnId.set(animal.spawnId, animal)
  }

  for (let i = sim.animals.length - 1; i >= 0; i--) {
    const animal = sim.animals[i]
    if (!animal) continue

    const distToPlayer = Math.hypot(p.x - animal.x, p.y - animal.y)
    if (distToPlayer > ENEMY_DESPAWN_RANGE_PX) {
      sim.animals.splice(i, 1)
      continue
    }

    animal.happyTimerSec = Math.max(0, animal.happyTimerSec - dt)
    animal.wobblePhase += dt * (animal.happyTimerSec > 0 ? 11 : 6)

    // Friendly animals wander calmly and occasionally hop happily when the player honks nearby.
    if (p.honkTimerSec > 0.3 && distToPlayer < 220 && animal.happyTimerSec <= 0) {
      animal.happyTimerSec = 0.7
    }

    const parent = animal.parentSpawnId ? bySpawnId.get(animal.parentSpawnId) : undefined
    if (parent) {
      const dx = parent.x - animal.x
      const dy = parent.y - animal.y
      const distToParent = Math.hypot(dx, dy)
      if (distToParent > ANIMAL_FOLLOW_RADIUS_PX) {
        const followAngle = Math.atan2(dy, dx) + Math.sin(animal.wobblePhase * 0.45) * 0.25
        const followSpeed = Math.min(
          180,
          ANIMAL_FOLLOW_SPEED_PX + (distToParent - ANIMAL_FOLLOW_RADIUS_PX) * 0.5
        )
        animal.vx += (Math.cos(followAngle) * followSpeed - animal.vx) * Math.min(1, 4.5 * dt)
        animal.vy += (Math.sin(followAngle) * followSpeed - animal.vy) * Math.min(1, 4.5 * dt)
      } else {
        animal.wanderTimerSec -= dt
        if (animal.wanderTimerSec <= 0) {
          animal.wanderTimerSec = 1.2 + Math.random() * 1.6
          animal.wanderAngle = Math.random() * Math.PI * 2
        }
        const idleSpeed = 24
        animal.vx += (Math.cos(animal.wanderAngle) * idleSpeed - animal.vx) * Math.min(1, 2.5 * dt)
        animal.vy += (Math.sin(animal.wanderAngle) * idleSpeed - animal.vy) * Math.min(1, 2.5 * dt)
      }
    } else {
      animal.wanderTimerSec -= dt
      if (animal.wanderTimerSec <= 0) {
        animal.wanderTimerSec = 1.6 + Math.random() * 2.6
        animal.wanderAngle = Math.random() * Math.PI * 2
      }
      const speed = animal.happyTimerSec > 0 ? 64 : 44
      animal.vx += (Math.cos(animal.wanderAngle) * speed - animal.vx) * Math.min(1, 2.5 * dt)
      animal.vy += (Math.sin(animal.wanderAngle) * speed - animal.vy) * Math.min(1, 2.5 * dt)
    }

    if (animal.vx < -5) animal.facingX = -1
    else if (animal.vx > 5) animal.facingX = 1

    animal.x += animal.vx * dt
    animal.y += animal.vy * dt
  }
}

function equipWeapon(sim: GameSimulation, index: number): void {
  const ground = sim.weapons[index]
  if (!ground) return
  sim.weapons.splice(index, 1)
  sim.clearedSpawnIds.add(ground.spawnId)
  sim.player.weapon = {
    ammoAssetId: ground.ammoAssetId,
    assetId: ground.assetId,
    kind: ground.kind,
    reachPx: ground.reachPx,
    variantIndex: ground.variantIndex
  }
  sim.stats.weaponsPicked += 1
  sim.player.hopHeight = Math.max(sim.player.hopHeight, 16)
  playSound('powerUp')
  spawnFxRing(sim, sim.player.x, sim.player.y - 20, '#ffd43b', 46)
}

function updateFoods(sim: GameSimulation, dt: number): void {
  const p = sim.player
  for (let i = sim.foods.length - 1; i >= 0; i--) {
    const food = sim.foods[i]
    if (!food) continue
    food.bobPhase += dt * 4

    const dist = Math.hypot(p.x - food.x, p.y - food.y)
    if (dist > ENEMY_DESPAWN_RANGE_PX) {
      sim.foods.splice(i, 1)
      continue
    }

    if (dist < 44) {
      sim.foods.splice(i, 1)
      sim.clearedSpawnIds.add(food.spawnId)
      sim.stats.foodEaten += 1
      p.foodEffect = food.effect
      p.foodEffectDurationSec = FOOD_EFFECT_DURATION_SEC
      p.foodEffectTimerSec = FOOD_EFFECT_DURATION_SEC
      p.fireCooldownSec = food.effect === 'fire' ? 0.12 : 0
      p.hopHeight = Math.max(p.hopHeight, 26)
      const effectColor = FOOD_EFFECT_COLORS[food.effect]
      sim.eatPopup = {
        effect: food.effect,
        label: FR.arcade.foodPopups[food.effect],
        remainingSec: EAT_POPUP_DURATION_SEC,
        totalSec: EAT_POPUP_DURATION_SEC,
        x: p.x,
        y: p.y - 72
      }
      playSound('foodCrunch')
      playSound(FOOD_EFFECT_SOUNDS[food.effect])
      spawnFxRing(sim, food.x, food.y - 16, effectColor, 58)
      spawnFoodEatBurst(sim, food.x, food.y - 18, effectColor)
    }
  }
}

function updateDecors(sim: GameSimulation, dt: number): void {
  const p = sim.player
  const pRect = { h: 32, w: 40, x: p.x - 20, y: p.y - 32 }

  for (let i = sim.decors.length - 1; i >= 0; i--) {
    const decor = sim.decors[i]
    if (!decor) continue
    if (Math.hypot(p.x - decor.x, p.y - decor.y) > ENEMY_DESPAWN_RANGE_PX) {
      sim.decors.splice(i, 1)
      continue
    }
    decor.rustleTimerSec = Math.max(0, decor.rustleTimerSec - dt)
    if (!decor.solid) {
      const dW = 64 * decor.scale * (decor.wide ? 1.85 : 1)
      const dH = 48 * decor.scale * (decor.wide ? 0.85 : 1)
      const dRect = {
        h: dH,
        w: dW,
        x: decor.x - dW / 2,
        y: decor.y - dH
      }
      if (rectsOverlap(pRect, dRect) && Math.hypot(p.vx, p.vy) > 40) {
        decor.rustleTimerSec = 0.4
      }
    }
  }
}

function updateFallingDrops(sim: GameSimulation, dt: number): void {
  for (let i = sim.fallingDrops.length - 1; i >= 0; i--) {
    const drop = sim.fallingDrops[i]
    if (!drop) continue
    drop.swayPhase += dt * 4.5
    drop.altitudePx -= drop.fallSpeedPxPerSec * dt
    drop.x += Math.sin(drop.swayPhase) * 26 * dt
    if (drop.altitudePx <= 0) {
      sim.fallingDrops.splice(i, 1)
      spawnDust(sim, drop.x, drop.y)
      if (drop.kind === 'food') {
        sim.foods.push({
          assetId: drop.assetId,
          bobPhase: 0,
          effect: drop.effect,
          scale: 1,
          spawnId: drop.id,
          variantIndex: drop.variantIndex,
          x: drop.x,
          y: drop.y
        })
      } else {
        sim.weapons.push({
          ammoAssetId: drop.ammoAssetId,
          assetId: drop.assetId,
          bobPhase: 0,
          kind: drop.weaponKind,
          pickupCooldownSec: 0,
          reachPx: drop.reachPx,
          scale: 1,
          spawnId: drop.id,
          variantIndex: drop.variantIndex,
          x: drop.x,
          y: drop.y
        })
      }
    }
  }
}

function updateCritters(sim: GameSimulation, dt: number): void {
  for (let i = sim.critters.length - 1; i >= 0; i--) {
    const critter = sim.critters[i]
    if (!critter) continue
    critter.lifeSec -= dt
    critter.hopPhase += dt * 16
    critter.x += critter.vx * dt
    critter.y += critter.vy * dt
    if (critter.lifeSec <= 0) {
      sim.critters.splice(i, 1)
    }
  }
}

function updateEvents(sim: GameSimulation, dt: number): void {
  if (sim.activeEvent) {
    sim.activeEvent.remainingSec -= dt
    if (sim.activeEvent.remainingSec <= 0) {
      sim.activeEvent = null
    }
  }

  sim.eventCountdownSec -= dt
  if (sim.eventCountdownSec > 0) return

  const rng = createPrng(hashCoords(sim.worldSeed, 42, sim.eventIndex))
  const eventPool: SandboxEventKind[] = []
  if (sim.catalog.foods.length > 0) eventPool.push('foodRain')
  if (sim.catalog.weapons.length > 0) eventPool.push('weaponPile')
  if (sim.catalog.enemies.length > 0) {
    eventPool.push('megaMonster', 'critterStampede')
  }
  sim.eventIndex += 1
  sim.eventCountdownSec =
    EVENT_INTERVAL_MIN_SEC + rng() * (EVENT_INTERVAL_MAX_SEC - EVENT_INTERVAL_MIN_SEC)

  const chosen = eventPool[Math.floor(rng() * eventPool.length)]
  if (!chosen) return

  triggerSandboxEvent(sim, chosen, rng)
}

function triggerSandboxEvent(sim: GameSimulation, kind: SandboxEventKind, rng: () => number): void {
  sim.stats.randomEventsSeen += 1
  playSound('eventFanfare')
  const icon: IconName =
    kind === 'foodRain'
      ? 'apple'
      : kind === 'megaMonster'
        ? 'monster'
        : kind === 'weaponPile'
          ? 'gift'
          : 'paw'
  sim.activeEvent = {
    icon,
    kind,
    label: FR.arcade.events[kind],
    remainingSec: 4.5,
    totalSec: 4.5
  }
  const p = sim.player

  if (kind === 'foodRain') {
    for (let i = 0; i < 8; i++) {
      const angle = (Math.PI * 2 * i) / 8 + rng() * 0.4
      const dist = 70 + rng() * 190
      const foodAsset = pickAsset(sim.catalog.foods, rng)
      const effect =
        foodAsset?.meta.foodEffect ??
        FOOD_EFFECTS[Math.floor(rng() * FOOD_EFFECTS.length)] ??
        'rainbow'
      sim.fallingDrops.push({
        altitudePx: 260 + rng() * 190,
        ammoAssetId: null,
        assetId: foodAsset?.id ?? null,
        effect,
        fallSpeedPxPerSec: 95 + rng() * 35,
        id: `rain:${String(sim.dropCounter++)}`,
        kind: 'food',
        reachPx: 70,
        swayPhase: rng() * Math.PI * 2,
        variantIndex: Math.floor(rng() * 3),
        weaponKind: 'blunt',
        x: p.x + Math.cos(angle) * dist,
        y: p.y + Math.sin(angle) * dist
      })
    }
    return
  }

  if (kind === 'megaMonster') {
    const enemyAsset = pickAsset(sim.catalog.enemies, rng)
    const angle = rng() * Math.PI * 2
    sim.enemies.push({
      assetId: enemyAsset?.id ?? null,
      chilledSec: 0,
      confusedSec: 0,
      facingX: 1,
      frozenSec: 0,
      hitFlashSec: 0,
      hp: 5,
      isBlob: enemyAsset?.meta.enemyBlob ?? false,
      isExplosive: enemyAsset?.meta.enemyExplodes ?? false,
      isGigaBoss: false,
      isMega: true,
      isMiniBlob: false,
      isTall: enemyAsset?.meta.enemyTall ?? false,
      maxHp: 5,
      scale: 2.15,
      spawnId: `mega:${String(sim.eventIndex)}`,
      spawnInvulnSec: 0,
      stompCooldownSec: 0,
      variantIndex: Math.floor(rng() * 3),
      vx: 0,
      vy: 0,
      wanderAngle: angle + Math.PI,
      wanderTimerSec: 2,
      wobblePhase: 0,
      x: p.x + Math.cos(angle) * 280,
      y: p.y + Math.sin(angle) * 210
    })
    return
  }

  if (kind === 'weaponPile') {
    for (let i = 0; i < 3; i++) {
      const angle = (Math.PI * 2 * i) / 3 + 0.3
      const weaponAsset = pickAsset(sim.catalog.weapons, rng)
      const wKind = weaponAsset?.meta.weaponKind === 'shooting' ? 'shooting' : 'blunt'
      sim.fallingDrops.push({
        altitudePx: 210 + i * 35,
        ammoAssetId: weaponAsset?.meta.ammoAssetId ?? null,
        assetId: weaponAsset?.id ?? null,
        effect: 'rainbow',
        fallSpeedPxPerSec: 170,
        id: `gift:${String(sim.dropCounter++)}`,
        kind: 'weapon',
        reachPx: weaponAsset?.meta.weaponReachPx ?? 76,
        swayPhase: rng() * Math.PI * 2,
        variantIndex: i % 3,
        weaponKind: wKind,
        x: p.x + Math.cos(angle) * 95,
        y: p.y + Math.sin(angle) * 75
      })
    }
    return
  }

  // critterStampede: harmless tiny critters zip playfully across the screen!
  const fromLeft = rng() < 0.5
  const dir = fromLeft ? 1 : -1
  for (let i = 0; i < 10; i++) {
    const enemyAsset = pickAsset(sim.catalog.enemies, rng)
    sim.critters.push({
      assetId: enemyAsset?.id ?? null,
      hopPhase: rng() * Math.PI * 2,
      lifeSec: 6.5,
      variantIndex: i % 3,
      vx: dir * (210 + rng() * 90),
      vy: (rng() - 0.5) * 45,
      x: p.x - dir * (380 + rng() * 240),
      y: p.y + (rng() - 0.5) * 300
    })
  }
}

const WEATHER_KINDS: readonly WeatherKind[] = ['rain', 'leaves', 'snow', 'flashlight']
const WEATHER_DURATION_SEC = 30
const WEATHER_FIELD_W = 1480
const WEATHER_FIELD_H = 980

function updateWeather(sim: GameSimulation, dt: number): void {
  const weather = sim.weather

  if (weather.activeKind !== null) {
    weather.remainingSec -= dt
    if (weather.remainingSec <= 0) {
      weather.activeKind = null
      weather.remainingSec = 0
      weather.particles = []
      const rng = createPrng(sim.worldSeed ^ (0x61a00 + weather.triggeredCount * 31))
      weather.nextCountdownSec = 90 + rng() * 40
      return
    }

    const minX = sim.cameraX - WEATHER_FIELD_W / 2
    const maxX = sim.cameraX + WEATHER_FIELD_W / 2
    const minY = sim.cameraY - WEATHER_FIELD_H / 2
    const maxY = sim.cameraY + WEATHER_FIELD_H / 2

    for (const part of weather.particles) {
      part.phase += dt * 3.2
      if (weather.activeKind === 'leaves') {
        part.x += (part.vx + Math.sin(part.phase) * 42) * dt
        part.y += (part.vy + Math.cos(part.phase * 0.7) * 18) * dt
        part.rotation += dt * 2.1
      } else if (weather.activeKind === 'snow') {
        part.x += (part.vx + Math.sin(part.phase * 0.9) * 24) * dt
        part.y += part.vy * dt
      } else if (weather.activeKind === 'rain') {
        part.x += part.vx * dt
        part.y += part.vy * dt
      }

      if (part.x < minX) part.x += WEATHER_FIELD_W
      if (part.x > maxX) part.x -= WEATHER_FIELD_W
      if (part.y < minY) part.y += WEATHER_FIELD_H
      if (part.y > maxY) part.y -= WEATHER_FIELD_H
    }
    return
  }

  if (weather.triggeredCount >= WEATHER_EVENTS_MAX || sim.story.pedestal.bossActive) {
    return
  }

  weather.nextCountdownSec -= dt
  if (weather.nextCountdownSec > 0) return

  const rng = createPrng(sim.worldSeed ^ (0x5e71e + weather.triggeredCount * 97))
  const available = WEATHER_KINDS.filter((k) => !weather.usedKinds.includes(k))
  const pool = available.length > 0 ? available : WEATHER_KINDS
  const chosen = pool[Math.floor(rng() * pool.length)] ?? 'rain'

  weather.activeKind = chosen
  weather.remainingSec = WEATHER_DURATION_SEC
  weather.totalSec = WEATHER_DURATION_SEC
  weather.triggeredCount += 1
  sim.stats.weatherEventsSeen += 1
  weather.usedKinds.push(chosen)
  weather.particles = createWeatherParticles(chosen, sim.cameraX, sim.cameraY, rng)

  const icon: IconName =
    chosen === 'rain' ? 'rain' : chosen === 'leaves' ? 'leaf' : chosen === 'snow' ? 'snow' : 'torch'
  playSound('magicChime')
  sim.activeEvent = {
    icon,
    kind: 'story',
    label: FR.arcade.weather[chosen],
    remainingSec: 4.5,
    totalSec: 4.5
  }
}

function createWeatherParticles(
  kind: WeatherKind,
  camX: number,
  camY: number,
  rng: () => number
): WeatherParticle[] {
  if (kind === 'flashlight') return []
  const count = kind === 'rain' ? 75 : kind === 'snow' ? 58 : 44
  const leafColors = ['#df3b2c', '#f28c1b', '#f5c423', '#9b5630'] as const
  const particles: WeatherParticle[] = []
  for (let i = 0; i < count; i++) {
    const x = camX + (rng() - 0.5) * WEATHER_FIELD_W
    const y = camY + (rng() - 0.5) * WEATHER_FIELD_H
    if (kind === 'rain') {
      particles.push({
        color: i % 3 === 0 ? '#1f8a7b' : '#29a3d6',
        phase: rng() * Math.PI * 2,
        rotation: 0.22,
        size: 16 + rng() * 14,
        vx: -95 - rng() * 30,
        vy: 420 + rng() * 140,
        x,
        y
      })
    } else if (kind === 'leaves') {
      particles.push({
        color: leafColors[i % leafColors.length] ?? '#f28c1b',
        phase: rng() * Math.PI * 2,
        rotation: rng() * Math.PI * 2,
        size: 10 + rng() * 8,
        vx: 36 + rng() * 44,
        vy: 54 + rng() * 44,
        x,
        y
      })
    } else {
      particles.push({
        color: i % 4 === 0 ? '#d8f5ff' : '#fffdf7',
        phase: rng() * Math.PI * 2,
        rotation: 0,
        size: 5 + rng() * 6,
        vx: -14 + rng() * 28,
        vy: 58 + rng() * 42,
        x,
        y
      })
    }
  }
  return particles
}

function streamChunksAroundPlayer(sim: GameSimulation): void {
  const centerChunkX = Math.floor(sim.player.x / CHUNK_SIZE_PX)
  const centerChunkY = Math.floor(sim.player.y / CHUNK_SIZE_PX)
  const keepKeys = new Set<string>()

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = centerChunkX + dx
      const cy = centerChunkY + dy
      const key = `${String(cx)}:${String(cy)}`
      keepKeys.add(key)
      if (!sim.loadedChunks.has(key)) {
        const chunk = generateChunk(sim.worldSeed, cx, cy, sim.catalog)
        sim.loadedChunks.set(key, chunk)
        hydrateChunkSpawns(sim, chunk)
      }
    }
  }

  for (const key of sim.loadedChunks.keys()) {
    if (!keepKeys.has(key)) {
      sim.loadedChunks.delete(key)
    }
  }
}

function hydrateChunkSpawns(sim: GameSimulation, chunk: ChunkData): void {
  const activeIds = new Set<string>()
  for (const d of sim.decors) activeIds.add(d.spawnId)
  for (const c of sim.chests) activeIds.add(c.spawnId)
  for (const e of sim.enemies) activeIds.add(e.spawnId)
  for (const a of sim.animals) activeIds.add(a.spawnId)
  for (const m of sim.mounts) activeIds.add(m.spawnId)
  for (const f of sim.foods) activeIds.add(f.spawnId)
  for (const w of sim.weapons) activeIds.add(w.spawnId)

  for (const spawn of chunk.spawns) {
    if (sim.clearedSpawnIds.has(spawn.spawnId) || activeIds.has(spawn.spawnId)) continue
    const hash = hashCoords(sim.worldSeed, Math.round(spawn.x), Math.round(spawn.y))
    const asset = spawn.assetId ? sim.assetsById.get(spawn.assetId) : undefined
    hydrateSingleSpawn(sim, spawn, asset, hash)
  }
}

function hydrateSingleSpawn(
  sim: GameSimulation,
  spawn: WorldSpawn,
  asset: Asset | undefined,
  hash: number
): void {
  switch (spawn.kind) {
    case 'decor': {
      // Keep the Fairy, Magician, Crystal Cave, and Pedestal clear of random solid obstacles.
      const { crystalCave, fairy, magician, pedestal } = sim.story
      if (
        Math.hypot(spawn.x - fairy.x, spawn.y - fairy.y) < STORY_CLEAR_RADIUS_PX ||
        Math.hypot(spawn.x - magician.x, spawn.y - magician.y) < STORY_CLEAR_RADIUS_PX ||
        Math.hypot(spawn.x - pedestal.x, spawn.y - pedestal.y) < STORY_CLEAR_RADIUS_PX ||
        Math.hypot(spawn.x - crystalCave.x, spawn.y - crystalCave.y) < STORY_CLEAR_RADIUS_PX + 40
      ) {
        return
      }
      const solid = asset ? (asset.meta.solid ?? true) : isDecorFallbackSolid(hash)
      sim.decors.push({
        assetId: spawn.assetId,
        rustleTimerSec: 0,
        scale: spawn.scale,
        solid,
        spawnId: spawn.spawnId,
        variantIndex: hash % 4,
        wide: asset?.meta.wide ?? false,
        x: spawn.x,
        y: spawn.y
      })
      break
    }
    case 'enemy': {
      const maxHp = asset?.meta.enemyHp ?? 3
      sim.enemies.push({
        assetId: spawn.assetId,
        chilledSec: 0,
        confusedSec: 0,
        facingX: 1,
        frozenSec: 0,
        hitFlashSec: 0,
        hp: maxHp,
        isBlob: asset?.meta.enemyBlob ?? false,
        isExplosive: asset?.meta.enemyExplodes ?? false,
        isGigaBoss: false,
        isMega: false,
        isMiniBlob: false,
        isTall: asset?.meta.enemyTall ?? false,
        maxHp,
        scale: spawn.scale,
        spawnId: spawn.spawnId,
        spawnInvulnSec: 0,
        stompCooldownSec: 0,
        variantIndex: hash % 3,
        vx: 0,
        vy: 0,
        wanderAngle: ((hash % 360) * Math.PI) / 180,
        wanderTimerSec: 1.5,
        wobblePhase: (hash % 100) / 10,
        x: spawn.x,
        y: spawn.y
      })
      break
    }
    case 'animal': {
      sim.animals.push({
        assetId: spawn.assetId,
        facingX: 1,
        happyTimerSec: 0,
        parentSpawnId: spawn.parentSpawnId ?? null,
        scale: spawn.scale,
        spawnId: spawn.spawnId,
        variantIndex: hash % 3,
        vx: 0,
        vy: 0,
        wanderAngle: ((hash % 360) * Math.PI) / 180,
        wanderTimerSec: 1.5,
        wobblePhase: (hash % 100) / 10,
        x: spawn.x,
        y: spawn.y
      })
      break
    }
    case 'chest': {
      sim.chests.push({
        assetId: spawn.assetId,
        bobPhase: (hash % 60) / 10,
        scale: spawn.scale,
        spawnId: spawn.spawnId,
        variantIndex: hash % 3,
        x: spawn.x,
        y: spawn.y
      })
      break
    }
    case 'mount': {
      sim.mounts.push({
        assetId: spawn.assetId,
        facingX: 1,
        isNearby: false,
        scale: Math.max(1.25, spawn.scale * 1.35) * MOUNT_SIZE_MULTIPLIER,
        spawnId: spawn.spawnId,
        variantIndex: hash % 3,
        vx: 0,
        vy: 0,
        wanderAngle: ((hash % 360) * Math.PI) / 180,
        wanderTimerSec: 2,
        wobblePhase: (hash % 100) / 10,
        x: spawn.x,
        y: spawn.y
      })
      break
    }
    case 'food': {
      const effect = asset?.meta.foodEffect ?? FOOD_EFFECTS[hash % FOOD_EFFECTS.length] ?? 'rainbow'
      sim.foods.push({
        assetId: spawn.assetId,
        bobPhase: (hash % 60) / 10,
        effect,
        scale: spawn.scale,
        spawnId: spawn.spawnId,
        variantIndex: hash % 3,
        x: spawn.x,
        y: spawn.y
      })
      break
    }
    case 'weapon': {
      const wKind = asset?.meta.weaponKind === 'shooting' ? 'shooting' : 'blunt'
      sim.weapons.push({
        ammoAssetId: asset?.meta.ammoAssetId ?? null,
        assetId: spawn.assetId,
        bobPhase: (hash % 60) / 10,
        kind: wKind,
        pickupCooldownSec: 0,
        reachPx: asset?.meta.weaponReachPx ?? 74,
        scale: spawn.scale,
        spawnId: spawn.spawnId,
        variantIndex: hash % 3,
        x: spawn.x,
        y: spawn.y
      })
      break
    }
  }
}

function dropRandomFood(sim: GameSimulation, x: number, y: number): void {
  if (sim.catalog.foods.length === 0) return
  const asset = sim.catalog.foods[Math.floor(Math.random() * sim.catalog.foods.length)]
  if (!asset) return
  const effect =
    asset.meta.foodEffect ??
    FOOD_EFFECTS[Math.floor(Math.random() * FOOD_EFFECTS.length)] ??
    'rainbow'
  sim.foods.push({
    assetId: asset.id,
    bobPhase: 0,
    effect,
    scale: 1,
    spawnId: `drop-food:${String(sim.dropCounter++)}`,
    variantIndex: Math.floor(Math.random() * 3),
    x,
    y
  })
}

function dropRandomWeapon(sim: GameSimulation, x: number, y: number, pickupCooldownSec = 0): void {
  if (sim.catalog.weapons.length === 0) return
  const asset = sim.catalog.weapons[Math.floor(Math.random() * sim.catalog.weapons.length)]
  if (!asset) return
  const wKind = asset.meta.weaponKind === 'shooting' ? 'shooting' : 'blunt'
  sim.weapons.push({
    ammoAssetId: asset.meta.ammoAssetId ?? null,
    assetId: asset.id,
    bobPhase: 0,
    kind: wKind,
    pickupCooldownSec,
    reachPx: asset.meta.weaponReachPx ?? 74,
    scale: 1,
    spawnId: `drop-weapon:${String(sim.dropCounter++)}`,
    variantIndex: Math.floor(Math.random() * 3),
    x,
    y
  })
}

function pickAsset(pool: readonly Asset[], rng: () => number): Asset | undefined {
  if (pool.length === 0) return undefined
  return pool[Math.floor(rng() * pool.length)]
}

function updateFx(sim: GameSimulation, dt: number): void {
  for (let i = sim.fx.length - 1; i >= 0; i--) {
    const p = sim.fx[i]
    if (!p) continue
    p.lifeSec -= dt
    if (p.lifeSec <= 0) {
      sim.fx.splice(i, 1)
      continue
    }
    if (p.shape === 'confetti' || p.shape === 'star') {
      p.vy += 220 * dt
    }
    p.x += p.vx * dt
    p.y += p.vy * dt
    p.rotation += p.rotationSpeed * dt
  }
}

function pushFx(sim: GameSimulation, particle: FxParticle): void {
  sim.fx.push(particle)
  if (sim.fx.length > FX_MAX) {
    sim.fx.splice(0, sim.fx.length - FX_MAX)
  }
}

function spawnConfettiBurst(sim: GameSimulation, x: number, y: number, count: number): void {
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2
    const speed = 70 + Math.random() * 190
    const color = RAINBOW_TRAIL_COLORS[i % RAINBOW_TRAIL_COLORS.length] ?? RAINBOW_TRAIL_COLORS[0]
    pushFx(sim, {
      color,
      lifeSec: 0.75 + Math.random() * 0.65,
      maxLifeSec: 1.4,
      rotation: Math.random() * Math.PI * 2,
      rotationSpeed: (Math.random() - 0.5) * 12,
      shape: 'confetti',
      size: 7 + Math.random() * 6,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 90,
      x,
      y
    })
  }
}

function spawnStars(sim: GameSimulation, x: number, y: number, count: number): void {
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count
    pushFx(sim, {
      color: i % 2 === 0 ? '#ffd43b' : '#fff3bf',
      lifeSec: 0.45 + Math.random() * 0.25,
      maxLifeSec: 0.7,
      rotation: Math.random() * Math.PI,
      rotationSpeed: 6,
      shape: 'star',
      size: 10 + Math.random() * 5,
      vx: Math.cos(angle) * 95,
      vy: Math.sin(angle) * 75 - 80,
      x,
      y
    })
  }
}

function spawnDust(sim: GameSimulation, x: number, y: number): void {
  for (let i = 0; i < 3; i++) {
    pushFx(sim, {
      color: '#e6dcc5',
      lifeSec: 0.4,
      maxLifeSec: 0.4,
      rotation: 0,
      rotationSpeed: 0,
      shape: 'circle',
      size: 8 + Math.random() * 5,
      vx: (Math.random() - 0.5) * 45,
      vy: -15 - Math.random() * 20,
      x: x + (Math.random() - 0.5) * 16,
      y
    })
  }
}

function updateEatPopup(sim: GameSimulation, dt: number): void {
  if (!sim.eatPopup) return
  sim.eatPopup.remainingSec -= dt
  sim.eatPopup.y -= 36 * dt
  if (sim.eatPopup.remainingSec <= 0) {
    sim.eatPopup = null
  }
}

function spawnFoodEatBurst(sim: GameSimulation, x: number, y: number, color: string): void {
  for (let i = 0; i < 16; i++) {
    const angle = (Math.PI * 2 * i) / 16 + (Math.random() - 0.5) * 0.25
    const speed = 95 + Math.random() * 140
    pushFx(sim, {
      color: i % 3 === 0 ? '#fffdf7' : color,
      lifeSec: 0.55 + Math.random() * 0.3,
      maxLifeSec: 0.85,
      rotation: Math.random() * Math.PI * 2,
      rotationSpeed: (Math.random() - 0.5) * 10,
      shape: i % 2 === 0 ? 'sparkle' : 'confetti',
      size: 8 + Math.random() * 6,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 40,
      x,
      y
    })
  }
}

function spawnIceShatter(sim: GameSimulation, x: number, y: number): void {
  spawnFxRing(sim, x, y, '#74c0fc', 44)
  for (let i = 0; i < 10; i++) {
    const angle = (Math.PI * 2 * i) / 10 + (Math.random() - 0.5) * 0.3
    const speed = 85 + Math.random() * 130
    pushFx(sim, {
      color: i % 2 === 0 ? '#a5d8ff' : '#e7f5ff',
      lifeSec: 0.45 + Math.random() * 0.2,
      maxLifeSec: 0.65,
      rotation: Math.random() * Math.PI,
      rotationSpeed: (Math.random() - 0.5) * 12,
      shape: 'confetti',
      size: 7 + Math.random() * 5,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 65,
      x,
      y
    })
  }
}

function spawnFxRing(sim: GameSimulation, x: number, y: number, color: string, size: number): void {
  pushFx(sim, {
    color,
    lifeSec: 0.35,
    maxLifeSec: 0.35,
    rotation: 0,
    rotationSpeed: 0,
    shape: 'ring',
    size,
    vx: 0,
    vy: 0,
    x,
    y
  })
}
