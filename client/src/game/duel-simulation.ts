// Pure 2D Paper Duel Arena simulation supporting online 20 Hz sync and offline solo practice.
import {
  type Asset,
  type AssetCatalog,
  clampDt,
  DUEL_ARENA_H,
  DUEL_ARENA_W,
  DUEL_HEARTS_MAX,
  type DuelPhase,
  type DuelPickup,
  type DuelPlayerScore,
  type DuelSnapshot,
  FOOD_EFFECTS,
  type FoodEffect,
  FR,
  PLAYER_SLOT_COLORS,
  type RemotePlayerState
} from '@gaspacho/shared'

import { playSound, type SoundName } from './audio.ts'
import {
  type ChaosState,
  createChaosState,
  runChaosGuarded,
  triggerChaos,
  updateChaos
} from './chaos.ts'
import {
  clampPointerToCircle,
  type EquippedWeapon,
  FIRE_SHOOT_INTERVAL_SEC,
  FOOD_EFFECT_COLORS,
  type FxParticle,
  type InputState,
  POINTER_AUTO_STOP_ARC_RAD,
  POINTER_AUTO_STOP_SEC,
  POINTER_DEADZONE_RADIUS_PX,
  POINTER_FULL_SPEED_RADIUS_PX,
  RAINBOW_SPEED_MULTIPLIER,
  TINY_SPEED_MULTIPLIER
} from './simulation.ts'
import { type BuiltinHeroKey } from './sprites.ts'
import { computeEaseThrottle } from './touch-controls.ts'

export type DuelHitWord = {
  text: string
  color: string
  x: number
  y: number
  lifeSec: number
  maxLifeSec: number
}

export type DuelLastHit = {
  attackerId: string
  targetId: string
  knockX: number
  knockY: number
}

export type DuelLocalPlayer = {
  clientId: string
  playerName: string
  slotIndex: number
  color: string
  heroAssetId: string | null
  heroFallbackKey: BuiltinHeroKey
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
  honkTimerSec: number
  honkCooldownSec: number
  weapon: EquippedWeapon | null
  swingTimerSec: number
  swingCooldownSec: number
  swingAngle: number
  swingHitIds: Set<string>
  foodEffect: FoodEffect | null
  foodEffectTimerSec: number
  foodEffectDurationSec: number
  fireCooldownSec: number
  rainbowTrailTimerSec: number
  hasCrown: boolean
  hearts: number
  roundsWon: number
  lastValidX: number
  lastValidY: number
}

export type DuelProjectile = {
  id: string
  ownerClientId: string
  kind: 'fireball' | 'weapon'
  x: number
  y: number
  vx: number
  vy: number
  spinAngle: number
  spinSpeed: number
  assetId: string | null
  variantIndex: number
  lifeSec: number
  bouncesLeft: number
  powerCharged: boolean
}

export type DuelEatPopup = {
  effect: FoodEffect
  label: string
  x: number
  y: number
  remainingSec: number
  totalSec: number
}

export type DuelSimulationCallbacks = {
  onLocalHit?: (targetClientId: string, damage: number, knockX: number, knockY: number) => void
  onLocalPickup?: (pickupId: string) => void
  onLocalProjectile?: (
    x: number,
    y: number,
    vx: number,
    vy: number,
    projectileKind: 'fireball' | 'weapon',
    assetId: string | null
  ) => void
}

export type DuelSimulationOptions = {
  clientId: string
  playerName: string
  slotIndex: number
  color?: string
  heroAssetId: string | null
  heroFallbackKey: BuiltinHeroKey
  catalog: AssetCatalog
  assets: readonly Asset[]
  roomCode?: string
  online?: boolean
  easyMode?: boolean
  callbacks?: DuelSimulationCallbacks
}

export type DuelSimulation = {
  online: boolean
  roomCode: string
  catalog: AssetCatalog
  assetsById: Map<string, Asset>
  easyMode: boolean
  phase: DuelPhase
  roundNumber: number
  countdownSec: number
  endsAtMs: number | null
  weaponSeed: number
  lastCountdownBeep: number
  roundWinnerId: string | null
  matchWinnerId: string | null
  scores: DuelPlayerScore[]
  pickups: DuelPickup[]
  pickupVisualY: Map<string, number>
  localPlayer: DuelLocalPlayer
  projectiles: DuelProjectile[]
  fx: FxParticle[]
  hitWords: DuelHitWord[]
  chaos: ChaosState
  eatPopup: DuelEatPopup | null
  hitCooldownByTargetMs: Map<string, number>
  callbacks: DuelSimulationCallbacks
  elapsedSec: number
  shakeIntensity: number
  projectileCounter: number
  goFlashSec: number
}

export const DUEL_ARENA_HALF_W = DUEL_ARENA_W / 2
export const DUEL_ARENA_HALF_H = DUEL_ARENA_H / 2
export const DUEL_FLOOR_Y = 215
export const DUEL_CEILING_Y = -DUEL_ARENA_HALF_H + 36
export const DUEL_GRAVITY_PX_PER_SEC2 = 1550
export const DUEL_JUMP_SPEED_PX = 640
export const DUEL_FOOD_FALL_SPEED_PX = 95
export const DUEL_PLAYER_RADIUS_PX = 28
export const DUEL_PLAYER_SPEED_PX = 310
export const DUEL_INVULN_SEC = 0.65
export const DUEL_INVULN_MS = DUEL_INVULN_SEC * 1000
export const DUEL_SWING_DURATION_SEC = 0.24
export const DUEL_SWING_COOLDOWN_SEC = 0.3
export const DUEL_FOOD_EFFECT_DURATION_SEC = 10
export const DUEL_FIREBALL_SPEED_PX = 500
export const DUEL_PROJECTILE_RADIUS_PX = 16
export const DUEL_PROJECTILES_MAX = 40
export const DUEL_FX_MAX = 220
export const DUEL_PICKUP_RADIUS_PX = 46
export const DUEL_KNOCKBACK_SPEED_PX = 560
export const DUEL_KNOCKBACK_UP_PX = -470
export const DUEL_DEFAULT_MELEE_REACH_PX = 92

const SPAWN_POSITIONS: readonly { x: number; y: number; facingX: -1 | 1 }[] = [
  { facingX: 1, x: -240, y: DUEL_FLOOR_Y },
  { facingX: -1, x: 240, y: DUEL_FLOOR_Y },
  { facingX: 1, x: -380, y: DUEL_FLOOR_Y },
  { facingX: -1, x: 380, y: DUEL_FLOOR_Y }
]

const COMIC_HIT_WORDS = ['BONK !', 'PAF !', 'BAM !', 'BOING !', 'POUF !'] as const
const COMIC_HIT_COLORS = ['#f5c423', '#ff7043', '#df3b2c', '#29a3d6', '#ec88b2'] as const

const RAINBOW_TRAIL_COLORS = [
  '#df3b2c',
  '#f28c1b',
  '#f5c423',
  '#4fa444',
  '#29a3d6',
  '#7e3b8c',
  '#ec88b2'
] as const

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

const MAX_KNOCKBACK_COMPONENT_PX = 860
const ARENA_WALL_BOUNCE = 0.78

/** True while a Duel match is actively in progress so session overtime never cuts it short. */
export function isMatchActive(duel: Pick<DuelSimulation, 'phase'>): boolean {
  return duel.phase === 'countdown' || duel.phase === 'fighting' || duel.phase === 'round_over'
}

/** Auto-fits the full 1100 × 700 arena cleanly on desktop and mobile portrait/landscape. */
export function computeDuelArenaZoom(viewW: number, viewH: number): number {
  const safeW = Math.max(240, viewW)
  const safeH = Math.max(240, viewH)
  const isCompactPortrait = safeW < 600
  const isCompactLandscape = safeH < 520

  const padX = isCompactPortrait ? 24 : isCompactLandscape ? 48 : 80
  const padTop = isCompactLandscape ? 70 : isCompactPortrait ? 96 : 104
  const padBottom = isCompactLandscape ? 26 : isCompactPortrait ? 64 : 52

  const availW = Math.max(120, safeW - padX)
  const availH = Math.max(120, safeH - padTop - padBottom)
  const zoom = Math.min(availW / DUEL_ARENA_W, availH / DUEL_ARENA_H)
  return Math.max(0.22, Math.min(1, zoom))
}

export function getDuelSpawnForSlot(slotIndex: number): {
  x: number
  y: number
  facingX: -1 | 1
} {
  const idx = Math.abs(slotIndex) % SPAWN_POSITIONS.length
  return SPAWN_POSITIONS[idx] ?? { facingX: 1, x: -240, y: DUEL_FLOOR_Y }
}

export function getDuelPlayerScale(player: { foodEffect: FoodEffect | null }): number {
  if (player.foodEffect === 'giant') return 1.5
  if (player.foodEffect === 'tiny') return 0.65
  return 1
}

export function getDuelLocalWeaponReach(player: DuelLocalPlayer): number {
  const base = player.weapon?.reachPx ?? DUEL_DEFAULT_MELEE_REACH_PX
  const giantBoost = player.foodEffect === 'giant' ? 1.25 : 1
  return base * giantBoost
}

/** Deterministically picks the exact same melee hitting weapon for every player in the brawl. */
export function pickSharedMeleeWeapon(catalog: AssetCatalog, weaponSeed: number): EquippedWeapon {
  const meleePool = catalog.weapons.filter(
    (asset) => asset.meta.weaponKind !== 'shooting' && asset.meta.weaponKind !== 'throwable'
  )
  const pool = meleePool.length > 0 ? meleePool : catalog.weapons
  if (pool.length === 0) {
    return {
      ammoAssetId: null,
      assetId: null,
      kind: 'blunt',
      reachPx: DUEL_DEFAULT_MELEE_REACH_PX,
      variantIndex: Math.abs(weaponSeed) % 3
    }
  }
  const index = Math.abs(weaponSeed) % pool.length
  const chosen = pool[index] ?? pool[0]
  if (!chosen) {
    return {
      ammoAssetId: null,
      assetId: null,
      kind: 'blunt',
      reachPx: DUEL_DEFAULT_MELEE_REACH_PX,
      variantIndex: 0
    }
  }
  return {
    ammoAssetId: null,
    assetId: chosen.id,
    kind: 'blunt',
    reachPx: chosen.meta.weaponReachPx ?? DUEL_DEFAULT_MELEE_REACH_PX,
    variantIndex: index
  }
}

/** Deterministically maps a sky-dropped food pickup to a real food asset from the catalog. */
export function resolveDuelFoodAsset(catalog: AssetCatalog, pickup: DuelPickup): Asset | null {
  if (pickup.assetId) {
    const direct = catalog.foods.find((a) => a.id === pickup.assetId)
    if (direct) return direct
  }
  if (catalog.foods.length === 0) return null
  let hash = 0
  for (let i = 0; i < pickup.id.length; i++) {
    hash = (hash * 31 + pickup.id.charCodeAt(i)) | 0
  }
  return catalog.foods[Math.abs(hash) % catalog.foods.length] ?? catalog.foods[0] ?? null
}

/** Clamps a circular body inside the side-view stage (walls, ceiling, and ground floor). */
export function clampToDuelArena(
  x: number,
  y: number,
  radius: number,
  vx: number,
  vy: number,
  wallBounce = ARENA_WALL_BOUNCE
): { x: number; y: number; vx: number; vy: number; hitWall: boolean; hitFloor: boolean } {
  const minX = -DUEL_ARENA_HALF_W + radius
  const maxX = DUEL_ARENA_HALF_W - radius
  const minY = DUEL_CEILING_Y + radius
  const maxY = DUEL_FLOOR_Y

  let nextX = x
  let nextY = y
  let nextVx = vx
  let nextVy = vy
  let hitWall = false
  let hitFloor = false

  if (nextX < minX) {
    nextX = minX
    nextVx = Math.abs(nextVx) * wallBounce
    hitWall = true
  } else if (nextX > maxX) {
    nextX = maxX
    nextVx = -Math.abs(nextVx) * wallBounce
    hitWall = true
  }

  if (nextY < minY) {
    nextY = minY
    nextVy = Math.abs(nextVy) * 0.4
    hitWall = true
  } else if (nextY >= maxY) {
    nextY = maxY
    hitFloor = true
    if (nextVy > 360) {
      nextVy = -nextVy * 0.34
    } else if (nextVy > 0) {
      nextVy = 0
    }
  }

  return { hitFloor, hitWall, vx: nextVx, vy: nextVy, x: nextX, y: nextY }
}

export function createDuelSimulation(options: DuelSimulationOptions): DuelSimulation {
  const assetsById = new Map<string, Asset>()
  for (const asset of options.assets) {
    if (asset.deletedAt === null) assetsById.set(asset.id, asset)
  }

  const spawn = getDuelSpawnForSlot(options.slotIndex)
  const color =
    options.color ??
    PLAYER_SLOT_COLORS[Math.abs(options.slotIndex) % PLAYER_SLOT_COLORS.length] ??
    '#f5c423'

  const online = options.online ?? false
  const initialWeaponSeed = online ? 0 : Math.floor(Math.random() * 10_000)
  const starterWeapon = pickSharedMeleeWeapon(options.catalog, initialWeaponSeed)

  const localPlayer: DuelLocalPlayer = {
    clientId: options.clientId,
    color,
    facingAngle: spawn.facingX === 1 ? 0 : Math.PI,
    facingX: spawn.facingX,
    fireCooldownSec: 0,
    foodEffect: null,
    foodEffectDurationSec: DUEL_FOOD_EFFECT_DURATION_SEC,
    foodEffectTimerSec: 0,
    hasCrown: false,
    hearts: DUEL_HEARTS_MAX,
    heroAssetId: options.heroAssetId,
    heroFallbackKey: options.heroFallbackKey,
    hitFlashSec: 0,
    honkCooldownSec: 0,
    honkTimerSec: 0,
    hopHeight: 0,
    invulnSec: 0,
    lastValidX: spawn.x,
    lastValidY: spawn.y,
    playerName: options.playerName,
    rainbowTrailTimerSec: 0,
    roundsWon: 0,
    slotIndex: options.slotIndex,
    swingAngle: spawn.facingX === 1 ? 0 : Math.PI,
    swingCooldownSec: 0,
    swingHitIds: new Set(),
    swingTimerSec: 0,
    vx: 0,
    vy: 0,
    walkPhase: 0,
    weapon: starterWeapon,
    x: spawn.x,
    y: spawn.y
  }

  const duel: DuelSimulation = {
    assetsById,
    callbacks: options.callbacks ?? {},
    catalog: options.catalog,
    chaos: createChaosState(),
    countdownSec: 0,
    easyMode: options.easyMode ?? false,
    eatPopup: null,
    elapsedSec: 0,
    endsAtMs: null,
    fx: [],
    goFlashSec: 0,
    hitCooldownByTargetMs: new Map(),
    hitWords: [],
    lastCountdownBeep: -1,
    localPlayer,
    matchWinnerId: null,
    online,
    phase: online ? 'waiting' : 'fighting',
    pickups: online ? [] : createPracticePickups(options.catalog),
    pickupVisualY: new Map(),
    projectileCounter: 0,
    projectiles: [],
    roomCode: options.roomCode ?? '',
    roundNumber: 1,
    roundWinnerId: null,
    scores: [
      {
        clientId: options.clientId,
        color,
        hearts: DUEL_HEARTS_MAX,
        invulnUntilMs: 0,
        playerName: options.playerName,
        roundsWon: 0
      }
    ],
    shakeIntensity: 0,
    weaponSeed: initialWeaponSeed
  }

  return duel
}

/** Applies an authoritative server DuelSnapshot and incoming knockback impulse. */
export function applyDuelSnapshot(
  duel: DuelSimulation,
  snapshot: DuelSnapshot,
  lastHit: DuelLastHit | null = null,
  _nowMs = Date.now()
): void {
  const prevPhase = duel.phase
  const prevRound = duel.roundNumber
  const p = duel.localPlayer

  duel.phase = snapshot.phase
  duel.roundNumber = snapshot.roundNumber
  duel.countdownSec = snapshot.countdownSec
  duel.endsAtMs = snapshot.endsAtMs
  duel.roundWinnerId = snapshot.roundWinnerId
  duel.matchWinnerId = snapshot.matchWinnerId
  duel.scores = snapshot.scores.map((s) => ({ ...s }))
  duel.pickups = snapshot.pickups.map((item) => ({ ...item }))

  // Ensure every player equips the exact same randomly chosen melee hitting weapon.
  const nextSeed = snapshot.weaponSeed
  if (nextSeed !== duel.weaponSeed && nextSeed > 0) {
    duel.weaponSeed = nextSeed
    p.weapon = pickSharedMeleeWeapon(duel.catalog, nextSeed)
  }

  for (const item of duel.pickups) {
    if (!duel.pickupVisualY.has(item.id)) {
      duel.pickupVisualY.set(item.id, item.y)
    }
  }

  const localScore = snapshot.scores.find((s) => s.clientId === p.clientId)
  if (localScore) {
    p.hearts = localScore.hearts
    p.roundsWon = localScore.roundsWon
  }
  p.hasCrown = false

  // Reset positions cleanly when a new brawl countdown begins.
  if (
    (snapshot.phase === 'countdown' && prevPhase !== 'countdown') ||
    snapshot.roundNumber !== prevRound
  ) {
    if (snapshot.phase === 'countdown') {
      resetLocalPlayerForRound(duel)
    }
  }

  if (snapshot.phase === 'countdown') {
    const whole = Math.ceil(snapshot.countdownSec)
    if (whole > 0 && whole <= 3 && whole !== duel.lastCountdownBeep) {
      duel.lastCountdownBeep = whole
      playSound('letterDoink')
    }
  } else {
    duel.lastCountdownBeep = -1
  }

  if (prevPhase !== 'fighting' && snapshot.phase === 'fighting') {
    duel.goFlashSec = 0.85
    playSound('eventFanfare')
    spawnConfettiBurst(duel, 0, -40, 26)
  }

  if (prevPhase !== 'match_over' && snapshot.phase === 'match_over') {
    playSound('sessionEnd')
    spawnConfettiBurst(duel, 0, -120, 72)
  }

  if (lastHit?.targetId === p.clientId) {
    const kx = Number.isFinite(lastHit.knockX)
      ? Math.max(-MAX_KNOCKBACK_COMPONENT_PX, Math.min(MAX_KNOCKBACK_COMPONENT_PX, lastHit.knockX))
      : 0
    const ky = Number.isFinite(lastHit.knockY)
      ? Math.max(-MAX_KNOCKBACK_COMPONENT_PX, Math.min(MAX_KNOCKBACK_COMPONENT_PX, lastHit.knockY))
      : DUEL_KNOCKBACK_UP_PX
    p.vx = kx
    p.vy = Math.min(ky, DUEL_KNOCKBACK_UP_PX * 0.7)
    p.hitFlashSec = 0.28
    p.invulnSec = DUEL_INVULN_SEC
    duel.shakeIntensity = Math.max(duel.shakeIntensity, 10)
    playSound('gagBonk')
    spawnStars(duel, p.x, p.y - 34, 10)
    spawnConfettiBurst(duel, p.x, p.y - 28, 10)
    spawnFxRing(duel, p.x, p.y - 24, '#df3b2c', 56)
    spawnHitWord(duel, p.x, p.y - 68)
  }
}

/** Spawns a remote player's visual projectile in the local arena (never emits local hits). */
export function addRemoteDuelProjectile(
  duel: DuelSimulation,
  ownerClientId: string,
  x: number,
  y: number,
  vx: number,
  vy: number,
  kind: 'fireball' | 'weapon',
  assetId: string | null
): void {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(vx) || !Number.isFinite(vy)) {
    return
  }
  pushProjectile(duel, {
    assetId,
    bouncesLeft: 2,
    id: `proj-r-${String(++duel.projectileCounter)}`,
    kind,
    lifeSec: kind === 'fireball' ? 1.8 : 2.1,
    ownerClientId,
    powerCharged: kind === 'fireball',
    spinAngle: 0,
    spinSpeed: kind === 'fireball' ? 0 : 12,
    variantIndex: duel.projectileCounter % 3,
    vx,
    vy,
    x,
    y
  })
}

export function stepDuelSimulation(
  duel: DuelSimulation,
  input: InputState,
  remotePlayers: readonly RemotePlayerState[],
  rawDtSec: number,
  nowMs = Date.now()
): void {
  const dt = clampDt(rawDtSec)
  duel.elapsedSec += dt

  if (duel.chaos.shakeRequested > 0) {
    duel.shakeIntensity = Math.max(duel.shakeIntensity, duel.chaos.shakeRequested)
    duel.chaos.shakeRequested = 0
  }
  duel.shakeIntensity = Math.max(0, duel.shakeIntensity - dt * 28)
  duel.goFlashSec = Math.max(0, duel.goFlashSec - dt)

  // Celebratory confetti shower at the end of the brawl!
  if (duel.phase === 'match_over' && Math.random() < dt * 14) {
    spawnConfettiBurst(duel, (Math.random() - 0.5) * 620, -220, 4)
  }

  const p = duel.localPlayer
  if (input.chaosQueued) {
    input.chaosQueued = false
    triggerChaos(duel.chaos, p.x + p.facingX * 28, p.y - 12, 'duel-fun-key')
  }

  if (input.honkQueued) {
    input.honkQueued = false
    if (p.honkCooldownSec <= 0) {
      p.honkTimerSec = 0.45
      p.honkCooldownSec = 0.55
      p.hopHeight = Math.max(p.hopHeight, 26)
      playSound('sillyHonk')
      spawnFxRing(duel, p.x, p.y - 26, '#ffd43b', 42)
      spawnStars(duel, p.x, p.y - 46, 5)
    }
  }

  if (input.swapQueued) {
    input.swapQueued = false
    p.hopHeight = Math.max(p.hopHeight, 20)
    playSound('stepHop')
  }

  const canMove = duel.phase === 'waiting' || duel.phase === 'fighting'
  const canFight = duel.phase === 'fighting'
  const canPickUp = duel.phase === 'waiting' || duel.phase === 'fighting'

  runChaosGuarded(duel.chaos, p.lastValidX, p.lastValidY, 'duel-player-update', () => {
    updateLocalPlayer(duel, input, remotePlayers, dt, nowMs, canMove, canFight)
  })
  updateProjectiles(duel, remotePlayers, dt, nowMs, canFight)

  if (canPickUp) {
    updatePickups(duel, dt)
  }

  updateFx(duel, dt)
  updateHitWords(duel, dt)
  updateChaos(duel.chaos, dt)
  updateEatPopup(duel, dt)

  // Keep offline solo practice lively: respawn practice food drops when all eaten.
  if (!duel.online && duel.pickups.every((item) => item.opened)) {
    duel.pickups = createPracticePickups(duel.catalog)
    duel.pickupVisualY.clear()
  }
}

function updateLocalPlayer(
  duel: DuelSimulation,
  input: InputState,
  remotePlayers: readonly RemotePlayerState[],
  dt: number,
  nowMs: number,
  canMove: boolean,
  canFight: boolean
): void {
  const p = duel.localPlayer
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
    triggerChaos(duel.chaos, p.lastValidX, p.lastValidY, 'duel-player-non-finite')
    p.x = p.lastValidX
    p.y = p.lastValidY
    p.vx = 0
    p.vy = 0
  }

  p.hitFlashSec = Math.max(0, p.hitFlashSec - dt)
  p.invulnSec = Math.max(0, p.invulnSec - dt)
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
  let wantJump = false
  if (canMove) {
    if (input.heldCodes.has('ArrowLeft') || input.heldCodes.has('KeyA')) moveX -= 1
    if (input.heldCodes.has('ArrowRight') || input.heldCodes.has('KeyD')) moveX += 1
    if (input.heldCodes.has('ArrowUp') || input.heldCodes.has('KeyW')) wantJump = true

    if (moveX !== 0) {
      p.facingX = moveX < 0 ? -1 : 1
      p.facingAngle = p.facingX === 1 ? 0 : Math.PI
    } else if (input.touchJoystickActive) {
      if (Math.abs(input.touchMoveX) > 0.05) {
        moveX = Math.max(-1, Math.min(1, input.touchMoveX))
        p.facingX = moveX < 0 ? -1 : 1
        p.facingAngle = p.facingX === 1 ? 0 : Math.PI
      }
      if (input.touchMoveY < -0.58) {
        wantJump = true
      }
    } else if (input.pointerActive) {
      const dxRaw = input.pointerLocked ? input.pointerOffsetX : input.pointerOffsetX - p.x
      const dyRaw = input.pointerLocked ? input.pointerOffsetY : input.pointerOffsetY - (p.y - 36)
      const clamped = input.pointerLocked
        ? clampPointerToCircle(dxRaw, dyRaw)
        : { x: dxRaw, y: dyRaw }
      if (input.pointerLocked) {
        input.pointerOffsetX = clamped.x
        input.pointerOffsetY = clamped.y
      }
      const absDx = Math.abs(clamped.x)
      if (absDx > POINTER_DEADZONE_RADIUS_PX) {
        const angle = Math.atan2(clamped.y, clamped.x)
        if (input.pointerAnchorAngle === null) {
          input.pointerAnchorAngle = angle
          input.pointerIdleSec = dt
        } else {
          const diff = Math.abs(
            Math.atan2(
              Math.sin(angle - input.pointerAnchorAngle),
              Math.cos(angle - input.pointerAnchorAngle)
            )
          )
          if (diff <= POINTER_AUTO_STOP_ARC_RAD) {
            input.pointerIdleSec += dt
          } else {
            input.pointerAnchorAngle = angle
            input.pointerIdleSec = 0
          }
        }

        if (input.pointerIdleSec >= POINTER_AUTO_STOP_SEC) {
          input.pointerIdleSec = 0
          input.pointerAnchorAngle = null
          input.pointerOffsetX = 0
          input.pointerOffsetY = 0
          if (!input.pointerLocked) input.pointerActive = false
        } else {
          const rawThrottle =
            (absDx - POINTER_DEADZONE_RADIUS_PX) /
            (POINTER_FULL_SPEED_RADIUS_PX - POINTER_DEADZONE_RADIUS_PX)
          const throttle = computeEaseThrottle(rawThrottle)
          moveX = Math.sign(clamped.x) * throttle
          p.facingX = clamped.x < 0 ? -1 : 1
          p.facingAngle = p.facingX === 1 ? 0 : Math.PI
        }
      } else {
        input.pointerIdleSec = 0
        input.pointerAnchorAngle = null
      }
      if (clamped.y < -115) {
        wantJump = true
      }
    }
  }

  const speedBoost =
    p.foodEffect === 'turbo'
      ? 1.58
      : p.foodEffect === 'tiny'
        ? TINY_SPEED_MULTIPLIER
        : p.foodEffect === 'rainbow'
          ? RAINBOW_SPEED_MULTIPLIER
          : p.foodEffect === 'giant'
            ? 0.9
            : 1
  const maxSpeed = DUEL_PLAYER_SPEED_PX * speedBoost
  const isGrounded = p.y >= DUEL_FLOOR_Y - 2 && Math.abs(p.vy) < 40
  // Keep strong knockback velocity gliding in the air while letting players steer cleanly on the floor.
  const horizAccel = isGrounded ? (Math.abs(moveX) > 0 ? 12 : 9.5) : 3.2
  p.vx += (moveX * maxSpeed - p.vx) * Math.min(1, horizAccel * dt)

  if (wantJump && isGrounded) {
    const jumpBoost = p.foodEffect === 'bouncy' ? 1.3 : p.foodEffect === 'giant' ? 0.92 : 1
    p.vy = -DUEL_JUMP_SPEED_PX * jumpBoost
    playSound(p.foodEffect === 'bouncy' ? 'bouncyHop' : 'stepHop')
    spawnStars(duel, p.x, DUEL_FLOOR_Y - 4, 3)
  }

  // Side-view gravity pulls airborne brawlers down onto the stage floor.
  const gravityScale = p.foodEffect === 'bouncy' ? 0.88 : 1
  p.vy += DUEL_GRAVITY_PX_PER_SEC2 * gravityScale * dt

  const prevVx = p.vx
  const prevVy = p.vy
  p.x += p.vx * dt
  p.y += p.vy * dt

  const scale = getDuelPlayerScale(p)
  const radius = DUEL_PLAYER_RADIUS_PX * Math.min(1.3, scale)

  // Stage bounds clamping with rubbery cardboard wall-boing & landing bounce!
  const wallResult = clampToDuelArena(p.x, p.y, radius, p.vx, p.vy)
  p.x = wallResult.x
  p.y = wallResult.y
  p.vx = wallResult.vx
  p.vy = wallResult.vy

  if (wallResult.hitWall && Math.abs(prevVx) > 220) {
    duel.shakeIntensity = Math.max(duel.shakeIntensity, 6)
    playSound('bouncyHop')
    spawnStars(duel, p.x, p.y - 28, 6)
    spawnFxRing(duel, p.x, p.y - 24, '#f5c423', 44)
    spawnHitWord(duel, p.x, p.y - 56, 'BOING !', '#29a3d6')
  }
  if (wallResult.hitFloor && prevVy > 360) {
    duel.shakeIntensity = Math.max(duel.shakeIntensity, 4)
    playSound('bouncyHop')
    spawnStars(duel, p.x, DUEL_FLOOR_Y - 6, 4)
  }

  p.lastValidX = p.x
  p.lastValidY = p.y

  // Playful Paper Mario walking hop wobble when grounded.
  const groundedNow = p.y >= DUEL_FLOOR_Y - 2
  const speed = Math.abs(p.vx)
  if (groundedNow && speed > 28 && canMove) {
    const hopRate = p.foodEffect === 'turbo' ? 17 : p.foodEffect === 'bouncy' ? 14 : 12
    const prevSin = Math.sin(p.walkPhase)
    p.walkPhase += dt * hopRate
    const nextSin = Math.sin(p.walkPhase)
    const hopPeak = p.foodEffect === 'bouncy' ? 24 : 12
    p.hopHeight = Math.max(p.hopHeight * Math.pow(0.05, dt), Math.abs(nextSin) * hopPeak)
    if (prevSin < 0 && nextSin >= 0) {
      playSound(p.foodEffect === 'bouncy' ? 'bouncyHop' : 'stepHop')
    }
  } else {
    p.hopHeight = Math.max(0, p.hopHeight - dt * 110)
  }

  // Fire breath auto-burps fireballs during active fight or waiting practice.
  if (p.foodEffect === 'fire' && (canFight || duel.phase === 'waiting')) {
    p.fireCooldownSec -= dt
    if (p.fireCooldownSec <= 0) {
      p.fireCooldownSec = FIRE_SHOOT_INTERVAL_SEC
      fireDuelFireball(duel)
    }
  }

  // Rainbow / turbo sparkle trail.
  if (p.foodEffect === 'rainbow' || (p.foodEffect === 'turbo' && speed > 45)) {
    p.rainbowTrailTimerSec -= dt
    if (p.rainbowTrailTimerSec <= 0) {
      p.rainbowTrailTimerSec = p.foodEffect === 'rainbow' ? 0.055 : 0.075
      const color =
        p.foodEffect === 'rainbow'
          ? (RAINBOW_TRAIL_COLORS[Math.floor(duel.elapsedSec * 12) % RAINBOW_TRAIL_COLORS.length] ??
            '#ffca3a')
          : '#f5c423'
      pushFx(duel, {
        color,
        lifeSec: 0.48,
        maxLifeSec: 0.48,
        rotation: Math.random() * Math.PI * 2,
        rotationSpeed: (Math.random() - 0.5) * 4,
        shape: 'sparkle',
        size: 9 + Math.random() * 6,
        vx: (Math.random() - 0.5) * 35,
        vy: -25 - Math.random() * 25,
        x: p.x + (Math.random() - 0.5) * 18,
        y: p.y - 12 - Math.random() * 18
      })
    }
  }

  // Easy mode auto-attack against opponent players within melee reach.
  if (duel.easyMode && canFight && p.swingCooldownSec <= 0) {
    const target = findNearestVulnerableOpponent(duel, remotePlayers, nowMs)
    if (target) {
      const reach = getDuelLocalWeaponReach(p) + 22
      const dist = Math.hypot(target.x - p.x, target.y - p.y)
      if (dist <= reach) {
        p.facingX = target.x < p.x ? -1 : 1
        p.facingAngle = p.facingX === 1 ? 0 : Math.PI
        triggerLocalAttack(duel)
      }
    }
  }

  // Explicit Space / Tap attack button swing.
  if (input.swingQueued) {
    input.swingQueued = false
    if ((canFight || duel.phase === 'waiting') && p.swingCooldownSec <= 0) {
      triggerLocalAttack(duel)
    }
  }

  if (p.swingTimerSec > 0) {
    p.swingTimerSec = Math.max(0, p.swingTimerSec - dt)
    if (canFight) {
      checkLocalMeleeHits(duel, remotePlayers, nowMs)
    }
  }
}

function triggerLocalAttack(duel: DuelSimulation): void {
  const p = duel.localPlayer
  p.swingTimerSec = DUEL_SWING_DURATION_SEC
  p.swingCooldownSec = DUEL_SWING_COOLDOWN_SEC
  p.swingAngle = p.facingX === 1 ? 0 : Math.PI
  p.swingHitIds.clear()
  playSound('weaponSwing')
}

function fireDuelFireball(duel: DuelSimulation): void {
  const p = duel.localPlayer
  const vx = p.facingX * DUEL_FIREBALL_SPEED_PX
  const vy = 0
  const spawnX = p.x + p.facingX * 32
  const spawnY = p.y - 30
  pushProjectile(duel, {
    assetId: null,
    bouncesLeft: 2,
    id: `proj-f-${String(++duel.projectileCounter)}`,
    kind: 'fireball',
    lifeSec: 1.9,
    ownerClientId: p.clientId,
    powerCharged: true,
    spinAngle: 0,
    spinSpeed: 0,
    variantIndex: 0,
    vx,
    vy,
    x: spawnX,
    y: spawnY
  })
  duel.callbacks.onLocalProjectile?.(spawnX, spawnY, vx, vy, 'fireball', null)
  playSound('fireBurp')
}

function checkLocalMeleeHits(
  duel: DuelSimulation,
  remotePlayers: readonly RemotePlayerState[],
  nowMs: number
): void {
  const p = duel.localPlayer
  const reach = getDuelLocalWeaponReach(p)
  const hitRadius = reach * 0.55 + DUEL_PLAYER_RADIUS_PX
  const arcCenterX = p.x + Math.cos(p.swingAngle) * reach * 0.52
  const arcCenterY = p.y + Math.sin(p.swingAngle) * reach * 0.52

  for (const opponent of remotePlayers) {
    if (opponent.clientId === p.clientId) continue
    if (p.swingHitIds.has(opponent.clientId)) continue
    if (!canDamageOpponent(duel, opponent.clientId, nowMs)) continue

    const oppScale = getDuelPlayerScale(opponent)
    const dist = Math.hypot(opponent.x - arcCenterX, opponent.y - arcCenterY)
    if (dist <= hitRadius + DUEL_PLAYER_RADIUS_PX * (oppScale - 1) * 0.6) {
      p.swingHitIds.add(opponent.clientId)
      const damage = p.foodEffect === 'giant' ? 2 : 1
      emitLocalHit(duel, opponent, damage, nowMs)
    }
  }
}

function canDamageOpponent(duel: DuelSimulation, targetClientId: string, nowMs: number): boolean {
  const localCooldownUntil = duel.hitCooldownByTargetMs.get(targetClientId) ?? 0
  if (nowMs < localCooldownUntil) return false

  const score = duel.scores.find((s) => s.clientId === targetClientId)
  if (score) {
    if (score.hearts <= 0) return false
    if (nowMs < score.invulnUntilMs) return false
  }
  return true
}

function emitLocalHit(
  duel: DuelSimulation,
  opponent: RemotePlayerState,
  damage: number,
  nowMs: number,
  dirXOverride?: number
): void {
  const p = duel.localPlayer
  const rawDx = dirXOverride ?? opponent.x - p.x
  const dirX = Math.abs(rawDx) > 0.001 ? Math.sign(rawDx) : p.facingX
  const mult = damage >= 2 ? 1.28 : 1
  const knockX = dirX * DUEL_KNOCKBACK_SPEED_PX * mult
  const knockY = DUEL_KNOCKBACK_UP_PX * mult

  duel.hitCooldownByTargetMs.set(opponent.clientId, nowMs + DUEL_INVULN_MS)
  duel.shakeIntensity = Math.max(duel.shakeIntensity, damage >= 2 ? 11 : 7.5)
  playSound('enemyHit')
  spawnStars(duel, opponent.x, opponent.y - 34, damage >= 2 ? 12 : 8)
  spawnConfettiBurst(duel, opponent.x, opponent.y - 28, 10)
  spawnFxRing(duel, opponent.x, opponent.y - 24, p.color, 52)
  spawnHitWord(duel, opponent.x, opponent.y - 68)
  duel.callbacks.onLocalHit?.(opponent.clientId, damage, knockX, knockY)
}

function findNearestVulnerableOpponent(
  duel: DuelSimulation,
  remotePlayers: readonly RemotePlayerState[],
  nowMs: number
): RemotePlayerState | null {
  const p = duel.localPlayer
  let best: RemotePlayerState | null = null
  let bestDist = Number.POSITIVE_INFINITY
  for (const opponent of remotePlayers) {
    if (opponent.clientId === p.clientId) continue
    if (!canDamageOpponent(duel, opponent.clientId, nowMs)) continue
    const dist = Math.hypot(opponent.x - p.x, opponent.y - p.y)
    if (dist < bestDist) {
      bestDist = dist
      best = opponent
    }
  }
  return best
}

function pushProjectile(duel: DuelSimulation, proj: DuelProjectile): void {
  duel.projectiles.push(proj)
  if (duel.projectiles.length > DUEL_PROJECTILES_MAX) {
    duel.projectiles.splice(0, duel.projectiles.length - DUEL_PROJECTILES_MAX)
  }
}

function updateProjectiles(
  duel: DuelSimulation,
  remotePlayers: readonly RemotePlayerState[],
  dt: number,
  nowMs: number,
  canFight: boolean
): void {
  const localId = duel.localPlayer.clientId
  for (let i = duel.projectiles.length - 1; i >= 0; i--) {
    const proj = duel.projectiles[i]
    if (!proj) continue
    proj.lifeSec -= dt
    if (proj.lifeSec <= 0 || !Number.isFinite(proj.x) || !Number.isFinite(proj.y)) {
      duel.projectiles.splice(i, 1)
      continue
    }

    proj.x += proj.vx * dt
    proj.y += proj.vy * dt
    proj.spinAngle += proj.spinSpeed * dt

    // Bounce projectiles cleanly off stage walls.
    const wall = clampToDuelArena(proj.x, proj.y, DUEL_PROJECTILE_RADIUS_PX, proj.vx, proj.vy, 0.92)
    proj.x = wall.x
    proj.y = wall.y
    proj.vx = wall.vx
    proj.vy = wall.vy
    if (wall.hitWall) {
      proj.bouncesLeft -= 1
      spawnStars(duel, proj.x, proj.y, 2)
      if (proj.bouncesLeft < 0) {
        duel.projectiles.splice(i, 1)
        continue
      }
    }

    // Only local-owned projectiles emit authoritative hit claims against remote opponents.
    if (canFight && proj.ownerClientId === localId) {
      let consumed = false
      for (const opponent of remotePlayers) {
        if (opponent.clientId === localId) continue
        if (!canDamageOpponent(duel, opponent.clientId, nowMs)) continue
        const hitDist = Math.hypot(opponent.x - proj.x, opponent.y - 24 - proj.y)
        if (hitDist <= DUEL_PLAYER_RADIUS_PX + DUEL_PROJECTILE_RADIUS_PX) {
          const damage = proj.kind === 'fireball' ? 1 : proj.powerCharged ? 2 : 1
          emitLocalHit(duel, opponent, damage, nowMs, proj.vx)
          consumed = true
          break
        }
      }
      if (consumed) {
        duel.projectiles.splice(i, 1)
      }
    }
  }
}

function updatePickups(duel: DuelSimulation, dt: number): void {
  const p = duel.localPlayer
  const grabRadius = DUEL_PICKUP_RADIUS_PX + DUEL_PLAYER_RADIUS_PX * 0.55
  for (const pickup of duel.pickups) {
    if (pickup.opened) continue
    const currentY = duel.pickupVisualY.get(pickup.id) ?? pickup.y
    const nextY = Math.min(DUEL_FLOOR_Y, currentY + DUEL_FOOD_FALL_SPEED_PX * dt)
    duel.pickupVisualY.set(pickup.id, nextY)

    const dist = Math.hypot(pickup.x - p.x, nextY - p.y)
    if (dist > grabRadius) continue

    pickup.opened = true
    duel.callbacks.onLocalPickup?.(pickup.id)

    const foodAsset = resolveDuelFoodAsset(duel.catalog, pickup)
    const effect: FoodEffect =
      foodAsset?.meta.foodEffect ??
      pickup.foodEffect ??
      FOOD_EFFECTS[Math.floor(Math.random() * FOOD_EFFECTS.length)] ??
      'turbo'
    p.foodEffect = effect
    p.foodEffectDurationSec = DUEL_FOOD_EFFECT_DURATION_SEC
    p.foodEffectTimerSec = DUEL_FOOD_EFFECT_DURATION_SEC
    p.fireCooldownSec = 0.25
    playSound(FOOD_EFFECT_SOUNDS[effect])
    duel.eatPopup = {
      effect,
      label: FR.labels.foodEffect[effect],
      remainingSec: 1.25,
      totalSec: 1.25,
      x: p.x,
      y: p.y - 68
    }
    spawnFxRing(duel, p.x, p.y - 24, FOOD_EFFECT_COLORS[effect], 54)
    spawnStars(duel, p.x, p.y - 30, 8)
  }
}

function resetLocalPlayerForRound(duel: DuelSimulation): void {
  const p = duel.localPlayer
  const spawn = getDuelSpawnForSlot(p.slotIndex)
  p.x = spawn.x
  p.y = spawn.y
  p.lastValidX = spawn.x
  p.lastValidY = spawn.y
  p.vx = 0
  p.vy = 0
  p.facingX = spawn.facingX
  p.facingAngle = spawn.facingX === 1 ? 0 : Math.PI
  p.hopHeight = 0
  p.hitFlashSec = 0
  p.invulnSec = 0
  p.swingTimerSec = 0
  p.swingCooldownSec = 0
  p.swingHitIds.clear()
  p.foodEffect = null
  p.foodEffectTimerSec = 0
  p.fireCooldownSec = 0
  duel.projectiles.length = 0
  duel.hitCooldownByTargetMs.clear()
  duel.eatPopup = null
}

function createPracticePickups(catalog: AssetCatalog): DuelPickup[] {
  const foodAsset0 = catalog.foods[0]
  const foodAsset1 = catalog.foods[1] ?? foodAsset0
  return [
    {
      assetId: foodAsset0?.id ?? null,
      foodEffect: foodAsset0?.meta.foodEffect ?? 'turbo',
      id: 'practice-food-left',
      kind: 'food',
      opened: false,
      x: -200,
      y: -240
    },
    {
      assetId: foodAsset1?.id ?? null,
      foodEffect: foodAsset1?.meta.foodEffect ?? 'bouncy',
      id: 'practice-food-right',
      kind: 'food',
      opened: false,
      x: 200,
      y: -180
    }
  ]
}

function spawnHitWord(
  duel: DuelSimulation,
  x: number,
  y: number,
  textOverride?: string,
  colorOverride?: string
): void {
  const idx = Math.floor(Math.random() * COMIC_HIT_WORDS.length)
  duel.hitWords.push({
    color: colorOverride ?? COMIC_HIT_COLORS[idx] ?? '#f5c423',
    lifeSec: 0.72,
    maxLifeSec: 0.72,
    text: textOverride ?? COMIC_HIT_WORDS[idx] ?? 'BONK !',
    x,
    y
  })
  if (duel.hitWords.length > 10) {
    duel.hitWords.splice(0, duel.hitWords.length - 10)
  }
}

function updateHitWords(duel: DuelSimulation, dt: number): void {
  for (let i = duel.hitWords.length - 1; i >= 0; i--) {
    const word = duel.hitWords[i]
    if (!word) continue
    word.lifeSec -= dt
    word.y -= 42 * dt
    if (word.lifeSec <= 0) {
      duel.hitWords.splice(i, 1)
    }
  }
}

function updateFx(duel: DuelSimulation, dt: number): void {
  for (let i = duel.fx.length - 1; i >= 0; i--) {
    const particle = duel.fx[i]
    if (!particle) continue
    particle.lifeSec -= dt
    if (particle.lifeSec <= 0) {
      duel.fx.splice(i, 1)
      continue
    }
    particle.x += particle.vx * dt
    particle.y += particle.vy * dt
    if (particle.shape === 'confetti') {
      particle.vy += 175 * dt
    }
    particle.rotation += particle.rotationSpeed * dt
  }
}

function updateEatPopup(duel: DuelSimulation, dt: number): void {
  if (!duel.eatPopup) return
  duel.eatPopup.remainingSec -= dt
  duel.eatPopup.y -= 28 * dt
  if (duel.eatPopup.remainingSec <= 0) {
    duel.eatPopup = null
  }
}

function pushFx(duel: DuelSimulation, particle: FxParticle): void {
  duel.fx.push(particle)
  if (duel.fx.length > DUEL_FX_MAX) {
    duel.fx.splice(0, duel.fx.length - DUEL_FX_MAX)
  }
}

function spawnConfettiBurst(duel: DuelSimulation, x: number, y: number, count: number): void {
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2
    const speed = 70 + Math.random() * 240
    const lifeSec = 0.8 + Math.random() * 0.75
    pushFx(duel, {
      color: RAINBOW_TRAIL_COLORS[i % RAINBOW_TRAIL_COLORS.length] ?? '#f5c423',
      lifeSec,
      maxLifeSec: lifeSec,
      rotation: Math.random() * Math.PI * 2,
      rotationSpeed: (Math.random() - 0.5) * 10,
      shape: 'confetti',
      size: 10 + Math.random() * 8,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 90,
      x,
      y
    })
  }
}

function spawnStars(duel: DuelSimulation, x: number, y: number, count: number): void {
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / Math.max(1, count) + (Math.random() - 0.5) * 0.4
    const speed = 65 + Math.random() * 140
    const lifeSec = 0.42 + Math.random() * 0.28
    pushFx(duel, {
      color: i % 2 === 0 ? '#ffd43b' : '#fffdf7',
      lifeSec,
      maxLifeSec: lifeSec,
      rotation: Math.random() * Math.PI * 2,
      rotationSpeed: (Math.random() - 0.5) * 8,
      shape: 'star',
      size: 12 + Math.random() * 8,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 35,
      x,
      y
    })
  }
}

function spawnFxRing(
  duel: DuelSimulation,
  x: number,
  y: number,
  color: string,
  size: number
): void {
  pushFx(duel, {
    color,
    lifeSec: 0.34,
    maxLifeSec: 0.34,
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
