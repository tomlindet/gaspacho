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

export type DuelPillar = {
  id: string
  x: number
  y: number
  radius: number
  fillColor: string
  bounceMultiplier: number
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
  lastCountdownBeep: number
  roundWinnerId: string | null
  matchWinnerId: string | null
  scores: DuelPlayerScore[]
  pickups: DuelPickup[]
  localPlayer: DuelLocalPlayer
  projectiles: DuelProjectile[]
  fx: FxParticle[]
  chaos: ChaosState
  eatPopup: DuelEatPopup | null
  pillarPulseSec: Record<string, number>
  hitCooldownByTargetMs: Map<string, number>
  callbacks: DuelSimulationCallbacks
  elapsedSec: number
  shakeIntensity: number
  projectileCounter: number
  goFlashSec: number
}

export const DUEL_ARENA_HALF_W = DUEL_ARENA_W / 2
export const DUEL_ARENA_HALF_H = DUEL_ARENA_H / 2
export const DUEL_PLAYER_RADIUS_PX = 26
export const DUEL_PLAYER_SPEED_PX = 285
export const DUEL_INVULN_SEC = 0.6
export const DUEL_INVULN_MS = DUEL_INVULN_SEC * 1000
export const DUEL_SWING_DURATION_SEC = 0.24
export const DUEL_SWING_COOLDOWN_SEC = 0.28
export const DUEL_FOOD_EFFECT_DURATION_SEC = 12
export const DUEL_SHOOT_COOLDOWN_SEC = 0.36
export const DUEL_PROJECTILE_SPEED_PX = 540
export const DUEL_FIREBALL_SPEED_PX = 460
export const DUEL_PROJECTILE_RADIUS_PX = 16
export const DUEL_PROJECTILES_MAX = 40
export const DUEL_FX_MAX = 220
export const DUEL_PICKUP_RADIUS_PX = 44
export const DUEL_KNOCKBACK_SPEED_PX = 440
export const DUEL_DEFAULT_MELEE_REACH_PX = 82
export const DUEL_PILLAR_MIN_BOUNCE_PX = 280
export const DUEL_EASY_SHOOT_RANGE_PX = 380

/** Three symmetrical bouncy paper pillars placed inside the 1100 × 700 Duel Arena. */
export const DUEL_PILLARS: readonly DuelPillar[] = [
  { bounceMultiplier: 1.25, fillColor: '#ffe066', id: 'pillar-nw', radius: 40, x: -230, y: -95 },
  { bounceMultiplier: 1.25, fillColor: '#74c0fc', id: 'pillar-ne', radius: 40, x: 230, y: -95 },
  { bounceMultiplier: 1.3, fillColor: '#8ce99a', id: 'pillar-s', radius: 44, x: 0, y: 130 }
]

const SPAWN_POSITIONS: readonly { x: number; y: number; facingX: -1 | 1 }[] = [
  { facingX: 1, x: -410, y: 0 },
  { facingX: -1, x: 410, y: 0 },
  { facingX: 1, x: -410, y: 175 },
  { facingX: -1, x: 410, y: 175 }
]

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

const MAX_KNOCKBACK_COMPONENT_PX = 720
const ARENA_WALL_BOUNCE = 0.55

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
  return SPAWN_POSITIONS[idx] ?? { facingX: 1, x: -410, y: 0 }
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

/** Clamps a circular body inside the Duel arena bounds and bounces velocity gently off walls. */
export function clampToDuelArena(
  x: number,
  y: number,
  radius: number,
  vx: number,
  vy: number,
  wallBounce = ARENA_WALL_BOUNCE
): { x: number; y: number; vx: number; vy: number; hitWall: boolean } {
  const minX = -DUEL_ARENA_HALF_W + radius
  const maxX = DUEL_ARENA_HALF_W - radius
  const minY = -DUEL_ARENA_HALF_H + radius
  const maxY = DUEL_ARENA_HALF_H - radius

  let nextX = x
  let nextY = y
  let nextVx = vx
  let nextVy = vy
  let hitWall = false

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
    nextVy = Math.abs(nextVy) * wallBounce
    hitWall = true
  } else if (nextY > maxY) {
    nextY = maxY
    nextVy = -Math.abs(nextVy) * wallBounce
    hitWall = true
  }

  return { hitWall, vx: nextVx, vy: nextVy, x: nextX, y: nextY }
}

/** Pushes a circle outside any overlapping bouncy Duel pillar and reflects its velocity. */
export function resolveDuelPillarCollision(
  x: number,
  y: number,
  radius: number,
  vx: number,
  vy: number,
  minBounceSpeed = DUEL_PILLAR_MIN_BOUNCE_PX
): { x: number; y: number; vx: number; vy: number; hitPillarId: string | null } {
  let nextX = x
  let nextY = y
  let nextVx = vx
  let nextVy = vy
  let hitPillarId: string | null = null

  for (const pillar of DUEL_PILLARS) {
    const dx = nextX - pillar.x
    const dy = nextY - pillar.y
    const dist = Math.hypot(dx, dy)
    const minDist = pillar.radius + radius

    if (dist < minDist) {
      const nx = dist > 0.001 ? dx / dist : 1
      const ny = dist > 0.001 ? dy / dist : 0
      nextX = pillar.x + nx * minDist
      nextY = pillar.y + ny * minDist

      const dot = nextVx * nx + nextVy * ny
      const speed = Math.hypot(nextVx, nextVy)
      const reflectX = dot < 0 ? nextVx - 2 * dot * nx : nextVx
      const reflectY = dot < 0 ? nextVy - 2 * dot * ny : nextVy
      const bouncedSpeed = Math.max(minBounceSpeed, speed * pillar.bounceMultiplier)
      const reflectLen = Math.hypot(reflectX, reflectY)

      if (reflectLen > 0.001 && dot < 0) {
        nextVx = (reflectX / reflectLen) * bouncedSpeed
        nextVy = (reflectY / reflectLen) * bouncedSpeed
      } else {
        nextVx = nx * bouncedSpeed
        nextVy = ny * bouncedSpeed
      }
      hitPillarId = pillar.id
    }
  }

  return { hitPillarId, vx: nextVx, vy: nextVy, x: nextX, y: nextY }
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

  const starterWeapon = createStarterWeapon(options.catalog)
  const online = options.online ?? false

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

  const pillarPulseSec: Record<string, number> = {}
  for (const pillar of DUEL_PILLARS) {
    pillarPulseSec[pillar.id] = 0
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
    fx: [],
    goFlashSec: 0,
    hitCooldownByTargetMs: new Map(),
    lastCountdownBeep: -1,
    localPlayer,
    matchWinnerId: null,
    online,
    phase: online ? 'waiting' : 'fighting',
    pickups: createPracticePickups(options.catalog),
    pillarPulseSec,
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
    shakeIntensity: 0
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
  duel.roundWinnerId = snapshot.roundWinnerId
  duel.matchWinnerId = snapshot.matchWinnerId
  duel.scores = snapshot.scores.map((s) => ({ ...s }))
  duel.pickups = snapshot.pickups.map((item) => ({ ...item }))

  const localScore = snapshot.scores.find((s) => s.clientId === p.clientId)
  if (localScore) {
    p.hearts = localScore.hearts
    p.roundsWon = localScore.roundsWon
  }
  p.hasCrown = snapshot.phase === 'match_over' && snapshot.matchWinnerId === p.clientId

  // Reset positions cleanly when a new round countdown begins or rematch starts.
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
    spawnConfettiBurst(duel, 0, -40, 22)
  }

  if (prevPhase !== 'round_over' && snapshot.phase === 'round_over') {
    playSound('powerUp')
    spawnConfettiBurst(duel, 0, -60, 44)
    if (snapshot.roundWinnerId && snapshot.roundWinnerId !== p.clientId) {
      triggerChaos(duel.chaos, p.x, p.y - 24, 'duel-round-ko')
    }
  }

  if (prevPhase !== 'match_over' && snapshot.phase === 'match_over') {
    playSound('sessionEnd')
    spawnConfettiBurst(duel, 0, -80, 68)
    triggerChaos(duel.chaos, 0, -20, 'duel-match-victory')
  }

  if (lastHit?.targetId === p.clientId) {
    const kx = Number.isFinite(lastHit.knockX)
      ? Math.max(-MAX_KNOCKBACK_COMPONENT_PX, Math.min(MAX_KNOCKBACK_COMPONENT_PX, lastHit.knockX))
      : 0
    const ky = Number.isFinite(lastHit.knockY)
      ? Math.max(-MAX_KNOCKBACK_COMPONENT_PX, Math.min(MAX_KNOCKBACK_COMPONENT_PX, lastHit.knockY))
      : 0
    p.vx += kx
    p.vy += ky
    p.hitFlashSec = 0.24
    p.invulnSec = DUEL_INVULN_SEC
    p.hopHeight = Math.max(p.hopHeight, 22)
    duel.shakeIntensity = Math.max(duel.shakeIntensity, 9)
    playSound('gagBonk')
    spawnStars(duel, p.x, p.y - 34, 8)
    spawnFxRing(duel, p.x, p.y - 24, '#df3b2c', 48)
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

  for (const pillar of DUEL_PILLARS) {
    const cur = duel.pillarPulseSec[pillar.id] ?? 0
    if (cur > 0) duel.pillarPulseSec[pillar.id] = Math.max(0, cur - dt)
  }

  // Celebratory confetti on match_over podium.
  if (duel.phase === 'match_over' && Math.random() < dt * 10) {
    spawnConfettiBurst(duel, (Math.random() - 0.5) * 480, -180, 3)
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
    updatePickups(duel)
  }

  updateFx(duel, dt)
  updateChaos(duel.chaos, dt)
  updateEatPopup(duel, dt)

  // Keep offline solo practice lively: respawn practice pickups when all opened.
  if (!duel.online && duel.pickups.every((item) => item.opened)) {
    duel.pickups = createPracticePickups(duel.catalog)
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
  let moveY = 0
  if (canMove) {
    if (input.heldCodes.has('ArrowLeft') || input.heldCodes.has('KeyA')) moveX -= 1
    if (input.heldCodes.has('ArrowRight') || input.heldCodes.has('KeyD')) moveX += 1
    if (input.heldCodes.has('ArrowUp') || input.heldCodes.has('KeyW')) moveY -= 1
    if (input.heldCodes.has('ArrowDown') || input.heldCodes.has('KeyS')) moveY += 1

    const moveLen = Math.hypot(moveX, moveY)
    if (moveLen > 0) {
      moveX /= moveLen
      moveY /= moveLen
      p.facingAngle = Math.atan2(moveY, moveX)
      if (moveX < -0.1) p.facingX = -1
      else if (moveX > 0.1) p.facingX = 1
    } else if (input.touchJoystickActive) {
      const touchLen = Math.hypot(input.touchMoveX, input.touchMoveY)
      if (touchLen > 0.001) {
        moveX = input.touchMoveX
        moveY = input.touchMoveY
        p.facingAngle = Math.atan2(moveY, moveX)
        if (moveX < -0.02) p.facingX = -1
        else if (moveX > 0.02) p.facingX = 1
      }
    } else if (input.pointerActive) {
      const dxRaw = input.pointerLocked ? input.pointerOffsetX : input.pointerOffsetX - p.x
      const dyRaw = input.pointerLocked ? input.pointerOffsetY : input.pointerOffsetY - (p.y - 24)
      const clamped = input.pointerLocked
        ? clampPointerToCircle(dxRaw, dyRaw)
        : { x: dxRaw, y: dyRaw }
      if (input.pointerLocked) {
        input.pointerOffsetX = clamped.x
        input.pointerOffsetY = clamped.y
      }
      const dist = Math.hypot(clamped.x, clamped.y)
      if (dist > POINTER_DEADZONE_RADIUS_PX) {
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
            (dist - POINTER_DEADZONE_RADIUS_PX) /
            (POINTER_FULL_SPEED_RADIUS_PX - POINTER_DEADZONE_RADIUS_PX)
          const throttle = computeEaseThrottle(rawThrottle)
          moveX = (clamped.x / dist) * throttle
          moveY = (clamped.y / dist) * throttle
          p.facingAngle = angle
          if (clamped.x < -4) p.facingX = -1
          else if (clamped.x > 4) p.facingX = 1
        }
      } else {
        input.pointerIdleSec = 0
        input.pointerAnchorAngle = null
      }
    }
  }

  const speedBoost =
    p.foodEffect === 'turbo'
      ? 1.62
      : p.foodEffect === 'tiny'
        ? TINY_SPEED_MULTIPLIER
        : p.foodEffect === 'rainbow'
          ? RAINBOW_SPEED_MULTIPLIER
          : p.foodEffect === 'giant'
            ? 0.9
            : 1
  const maxSpeed = DUEL_PLAYER_SPEED_PX * speedBoost
  const accel = Math.hypot(moveX, moveY) > 0 ? 11 : 7.5
  p.vx += (moveX * maxSpeed - p.vx) * Math.min(1, accel * dt)
  p.vy += (moveY * maxSpeed - p.vy) * Math.min(1, accel * dt)

  p.x += p.vx * dt
  p.y += p.vy * dt

  const scale = getDuelPlayerScale(p)
  const radius = DUEL_PLAYER_RADIUS_PX * Math.min(1.3, scale)

  // Arena bounds clamping with slight rubbery bounce.
  const wallResult = clampToDuelArena(p.x, p.y, radius, p.vx, p.vy)
  p.x = wallResult.x
  p.y = wallResult.y
  p.vx = wallResult.vx
  p.vy = wallResult.vy

  // Three bouncy Rough.js paper pillars deflect players unless phasing as a ghost!
  if (p.foodEffect !== 'ghost') {
    const pillarResult = resolveDuelPillarCollision(p.x, p.y, radius, p.vx, p.vy)
    p.x = pillarResult.x
    p.y = pillarResult.y
    p.vx = pillarResult.vx
    p.vy = pillarResult.vy
    if (pillarResult.hitPillarId) {
      duel.pillarPulseSec[pillarResult.hitPillarId] = 0.28
      p.hopHeight = Math.max(p.hopHeight, 18)
      duel.shakeIntensity = Math.max(duel.shakeIntensity, 3.5)
      playSound('bouncyHop')
      const hitPillar = DUEL_PILLARS.find((item) => item.id === pillarResult.hitPillarId)
      if (hitPillar) {
        spawnFxRing(duel, hitPillar.x, hitPillar.y, hitPillar.fillColor, hitPillar.radius + 14)
      }
    }
  }

  p.lastValidX = p.x
  p.lastValidY = p.y

  // Playful Paper Mario walking hop wobble.
  const speed = Math.hypot(p.vx, p.vy)
  if (speed > 24 && canMove) {
    const hopRate = p.foodEffect === 'turbo' ? 17 : p.foodEffect === 'bouncy' ? 14 : 12
    const prevSin = Math.sin(p.walkPhase)
    p.walkPhase += dt * hopRate
    const nextSin = Math.sin(p.walkPhase)
    const hopPeak = p.foodEffect === 'bouncy' ? 32 : 14
    p.hopHeight = Math.max(p.hopHeight * Math.pow(0.05, dt), Math.abs(nextSin) * hopPeak)
    if (prevSin < 0 && nextSin >= 0) {
      playSound(p.foodEffect === 'bouncy' ? 'bouncyHop' : 'stepHop')
    }
  } else {
    p.hopHeight = Math.max(0, p.hopHeight - dt * 95)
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

  // Easy mode auto-attack against opponent players within range.
  if (duel.easyMode && canFight && p.swingCooldownSec <= 0) {
    const target = findNearestVulnerableOpponent(duel, remotePlayers, nowMs)
    if (target) {
      const reach =
        p.weapon?.kind === 'shooting' ? DUEL_EASY_SHOOT_RANGE_PX : getDuelLocalWeaponReach(p) + 18
      const dist = Math.hypot(target.x - p.x, target.y - p.y)
      if (dist <= reach) {
        p.facingAngle = Math.atan2(target.y - p.y, target.x - p.x)
        p.facingX = target.x < p.x ? -1 : 1
        triggerLocalAttack(duel)
      }
    }
  }

  // Explicit Space / Tap attack button swing or shot.
  if (input.swingQueued) {
    input.swingQueued = false
    if ((canFight || duel.phase === 'waiting') && p.swingCooldownSec <= 0) {
      triggerLocalAttack(duel)
    }
  }

  if (p.swingTimerSec > 0) {
    p.swingTimerSec = Math.max(0, p.swingTimerSec - dt)
    if (canFight && (p.weapon === null || p.weapon.kind === 'blunt')) {
      checkLocalMeleeHits(duel, remotePlayers, nowMs)
    }
  }
}

function triggerLocalAttack(duel: DuelSimulation): void {
  const p = duel.localPlayer
  if (p.weapon?.kind === 'shooting') {
    p.swingTimerSec = 0.16
    p.swingCooldownSec = DUEL_SHOOT_COOLDOWN_SEC
    p.swingAngle = p.facingAngle
    const speed = DUEL_PROJECTILE_SPEED_PX
    const vx = Math.cos(p.facingAngle) * speed
    const vy = Math.sin(p.facingAngle) * speed
    const spawnX = p.x + Math.cos(p.facingAngle) * 30
    const spawnY = p.y - 24 + Math.sin(p.facingAngle) * 20
    const assetId = p.weapon.ammoAssetId ?? p.weapon.assetId
    pushProjectile(duel, {
      assetId,
      bouncesLeft: 2,
      id: `proj-l-${String(++duel.projectileCounter)}`,
      kind: 'weapon',
      lifeSec: 2.2,
      ownerClientId: p.clientId,
      powerCharged: p.foodEffect === 'giant' || p.foodEffect === 'rainbow',
      spinAngle: 0,
      spinSpeed: 13,
      variantIndex: duel.projectileCounter % 3,
      vx,
      vy,
      x: spawnX,
      y: spawnY
    })
    duel.callbacks.onLocalProjectile?.(spawnX, spawnY, vx, vy, 'weapon', assetId)
    playSound('shootPop')
    return
  }

  p.swingTimerSec = DUEL_SWING_DURATION_SEC
  p.swingCooldownSec = DUEL_SWING_COOLDOWN_SEC
  p.swingAngle = p.facingAngle
  p.swingHitIds.clear()
  playSound('weaponSwing')
}

function fireDuelFireball(duel: DuelSimulation): void {
  const p = duel.localPlayer
  const vx = Math.cos(p.facingAngle) * DUEL_FIREBALL_SPEED_PX
  const vy = Math.sin(p.facingAngle) * DUEL_FIREBALL_SPEED_PX
  const spawnX = p.x + Math.cos(p.facingAngle) * 28
  const spawnY = p.y - 26 + Math.sin(p.facingAngle) * 18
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
  dirXOverride?: number,
  dirYOverride?: number
): void {
  const p = duel.localPlayer
  const rawDx = dirXOverride ?? opponent.x - p.x
  const rawDy = dirYOverride ?? opponent.y - p.y
  const len = Math.hypot(rawDx, rawDy)
  const nx = len > 0.001 ? rawDx / len : p.facingX
  const ny = len > 0.001 ? rawDy / len : 0
  const knockMag = damage >= 2 ? DUEL_KNOCKBACK_SPEED_PX * 1.25 : DUEL_KNOCKBACK_SPEED_PX
  const knockX = nx * knockMag
  const knockY = ny * knockMag

  duel.hitCooldownByTargetMs.set(opponent.clientId, nowMs + DUEL_INVULN_MS)
  duel.shakeIntensity = Math.max(duel.shakeIntensity, damage >= 2 ? 10 : 6.5)
  playSound('enemyHit')
  spawnStars(duel, opponent.x, opponent.y - 32, damage >= 2 ? 10 : 7)
  spawnFxRing(duel, opponent.x, opponent.y - 24, p.color, 44)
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

    // Bounce projectiles cleanly off arena walls.
    const wall = clampToDuelArena(proj.x, proj.y, DUEL_PROJECTILE_RADIUS_PX, proj.vx, proj.vy, 0.96)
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

    // Bounce projectiles cleanly off the 3 bouncy paper pillars!
    const pillar = resolveDuelPillarCollision(
      proj.x,
      proj.y,
      DUEL_PROJECTILE_RADIUS_PX,
      proj.vx,
      proj.vy,
      Math.hypot(proj.vx, proj.vy)
    )
    proj.x = pillar.x
    proj.y = pillar.y
    proj.vx = pillar.vx
    proj.vy = pillar.vy
    if (pillar.hitPillarId) {
      duel.pillarPulseSec[pillar.hitPillarId] = 0.22
      proj.bouncesLeft -= 1
      playSound('bouncyHop')
      spawnStars(duel, proj.x, proj.y, 3)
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
          emitLocalHit(duel, opponent, damage, nowMs, proj.vx, proj.vy)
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

function updatePickups(duel: DuelSimulation): void {
  const p = duel.localPlayer
  const grabRadius = DUEL_PICKUP_RADIUS_PX + DUEL_PLAYER_RADIUS_PX * 0.5
  for (const pickup of duel.pickups) {
    if (pickup.opened) continue
    const dist = Math.hypot(pickup.x - p.x, pickup.y - p.y)
    if (dist > grabRadius) continue

    pickup.opened = true
    duel.callbacks.onLocalPickup?.(pickup.id)

    if (pickup.kind === 'chest') {
      const nextWeapon = pickRandomWeapon(duel.catalog, p.weapon?.assetId ?? null)
      p.weapon = nextWeapon
      playSound('powerUp')
      spawnConfettiBurst(duel, pickup.x, pickup.y - 24, 18)
      spawnStars(duel, pickup.x, pickup.y - 28, 6)
    } else {
      const effect: FoodEffect =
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

function createStarterWeapon(catalog: AssetCatalog): EquippedWeapon {
  const weaponAsset = catalog.weapons[0]
  if (weaponAsset) {
    const isShooting = weaponAsset.meta.weaponKind === 'shooting'
    return {
      ammoAssetId: weaponAsset.meta.ammoAssetId ?? null,
      assetId: weaponAsset.id,
      kind: isShooting ? 'shooting' : 'blunt',
      reachPx: weaponAsset.meta.weaponReachPx ?? (isShooting ? 70 : DUEL_DEFAULT_MELEE_REACH_PX),
      variantIndex: 0
    }
  }
  return {
    ammoAssetId: null,
    assetId: null,
    kind: 'blunt',
    reachPx: DUEL_DEFAULT_MELEE_REACH_PX,
    variantIndex: 0
  }
}

function pickRandomWeapon(catalog: AssetCatalog, currentAssetId: string | null): EquippedWeapon {
  const pool = catalog.weapons
  if (pool.length === 0) {
    const isShooting = Math.random() < 0.35
    return {
      ammoAssetId: null,
      assetId: null,
      kind: isShooting ? 'shooting' : 'blunt',
      reachPx: isShooting ? 70 : DUEL_DEFAULT_MELEE_REACH_PX + 10,
      variantIndex: Math.floor(Math.random() * 3)
    }
  }
  const filtered = pool.filter((a) => a.id !== currentAssetId)
  const chosenPool = filtered.length > 0 ? filtered : pool
  const asset = chosenPool[Math.floor(Math.random() * chosenPool.length)] ?? pool[0]
  if (!asset) return createStarterWeapon(catalog)
  const isShooting = asset.meta.weaponKind === 'shooting'
  return {
    ammoAssetId: asset.meta.ammoAssetId ?? null,
    assetId: asset.id,
    kind: isShooting ? 'shooting' : 'blunt',
    reachPx: asset.meta.weaponReachPx ?? (isShooting ? 70 : DUEL_DEFAULT_MELEE_REACH_PX + 10),
    variantIndex: pool.indexOf(asset)
  }
}

function createPracticePickups(catalog: AssetCatalog): DuelPickup[] {
  const chestAssetId = catalog.stories.find((a) => a.meta.storyRole === 'chest')?.id ?? null
  const foodAssetId = catalog.foods[0]?.id ?? null
  const foodEffect: FoodEffect = catalog.foods[0]?.meta.foodEffect ?? 'turbo'
  return [
    {
      assetId: chestAssetId,
      foodEffect: null,
      id: 'practice-chest-center',
      kind: 'chest',
      opened: false,
      x: 0,
      y: -15
    },
    {
      assetId: foodAssetId,
      foodEffect,
      id: 'practice-food-left',
      kind: 'food',
      opened: false,
      x: -230,
      y: 155
    },
    {
      assetId: catalog.foods[1]?.id ?? foodAssetId,
      foodEffect: catalog.foods[1]?.meta.foodEffect ?? 'bouncy',
      id: 'practice-food-right',
      kind: 'food',
      opened: false,
      x: 230,
      y: 155
    }
  ]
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
