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
  hashCoords,
  rectsOverlap,
  resolveAabbOverlap,
  type WorldSpawn
} from '@gaspacho/shared'

import { playSound } from './audio.ts'
import {
  type ChaosState,
  createChaosState,
  runChaosGuarded,
  triggerChaos,
  updateChaos
} from './chaos.ts'
import { type BuiltinHeroKey, isDecorFallbackSolid } from './sprites.ts'

export type SandboxEventKind = 'critterStampede' | 'foodRain' | 'megaMonster' | 'weaponPile'

export type EquippedWeapon = {
  assetId: string | null
  variantIndex: number
  reachPx: number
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
  swingTimerSec: number
  swingCooldownSec: number
  swingAngle: number
  swingHitIds: Set<string>
  foodEffect: FoodEffect | null
  foodEffectTimerSec: number
  foodEffectDurationSec: number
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
  scale: number
  wobblePhase: number
  wanderAngle: number
  wanderTimerSec: number
  hitFlashSec: number
}

export type GroundWeapon = {
  spawnId: string
  assetId: string | null
  variantIndex: number
  x: number
  y: number
  reachPx: number
  scale: number
  bobPhase: number
  isNearby: boolean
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
  kind: SandboxEventKind
  label: string
  remainingSec: number
  totalSec: number
}

export type InputState = {
  heldCodes: Set<string>
  swingQueued: boolean
  swapQueued: boolean
  honkQueued: boolean
  chaosQueued: boolean
}

export type GameSimulation = {
  worldSeed: number
  catalog: AssetCatalog
  assetsById: Map<string, Asset>
  loadedChunks: Map<string, ChunkData>
  clearedSpawnIds: Set<string>
  player: PlayerEntity
  enemies: EnemyEntity[]
  weapons: GroundWeapon[]
  foods: GroundFood[]
  decors: DecorEntity[]
  critters: CritterEntity[]
  fallingDrops: FallingDrop[]
  fx: FxParticle[]
  chaos: ChaosState
  cameraX: number
  cameraY: number
  shakeIntensity: number
  elapsedSec: number
  eventCountdownSec: number
  eventIndex: number
  activeEvent: ActiveEventBanner | null
  finaleMode: boolean
  finaleElapsedSec: number
  dropCounter: number
}

const PLAYER_SPEED_BASE = 250
const PLAYER_RADIUS_W = 46
const PLAYER_RADIUS_H = 32
const SWING_DURATION_SEC = 0.24
const SWING_COOLDOWN_SEC = 0.28
const FOOD_EFFECT_DURATION_SEC = 12
const ENEMY_AGGRO_RANGE_PX = 310
const ENEMY_DESPAWN_RANGE_PX = CHUNK_SIZE_PX * 2.2
const FX_MAX = 220
const EVENT_INTERVAL_MIN_SEC = 75
const EVENT_INTERVAL_MAX_SEC = 120
const FIRST_EVENT_DELAY_SEC = 58
const RAINBOW_TRAIL_COLORS = ['#ff595e', '#ffca3a', '#8ac926', '#1982c4', '#9b5de5'] as const

export function createInputState(): InputState {
  return {
    chaosQueued: false,
    heldCodes: new Set(),
    honkQueued: false,
    swapQueued: false,
    swingQueued: false
  }
}

export function createGameSimulation(options: {
  worldSeed: number
  catalog: AssetCatalog
  assets: readonly Asset[]
  heroAssetId: string | null
  heroFallbackKey: BuiltinHeroKey
}): GameSimulation {
  const startX = CHUNK_SIZE_PX / 2
  const startY = CHUNK_SIZE_PX / 2
  const assetsById = new Map<string, Asset>()
  for (const asset of options.assets) {
    if (asset.deletedAt === null) assetsById.set(asset.id, asset)
  }

  const sim: GameSimulation = {
    activeEvent: null,
    assetsById,
    cameraX: startX,
    cameraY: startY,
    catalog: options.catalog,
    chaos: createChaosState(),
    clearedSpawnIds: new Set(),
    critters: [],
    decors: [],
    dropCounter: 0,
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
    player: {
      facingAngle: 0,
      facingX: 1,
      finaleWavePhase: 0,
      foodEffect: null,
      foodEffectDurationSec: FOOD_EFFECT_DURATION_SEC,
      foodEffectTimerSec: 0,
      heroAssetId: options.heroAssetId,
      heroFallbackKey: options.heroFallbackKey,
      hitFlashSec: 0,
      honkCooldownSec: 0,
      honkTimerSec: 0,
      hopHeight: 0,
      invulnSec: 0,
      lastValidX: startX,
      lastValidY: startY,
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
    shakeIntensity: 0,
    weapons: [],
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

  updatePlayer(sim, input, dt)
  streamChunksAroundPlayer(sim)
  updateDecors(sim, dt)
  updateWeapons(sim, input, dt)
  updateFoods(sim, dt)
  updateEnemies(sim, dt)
  updateFallingDrops(sim, dt)
  updateCritters(sim, dt)
  updateEvents(sim, dt)
  updateFx(sim, dt)
  updateChaos(sim.chaos, dt)

  // Smooth camera follow with subtle look-ahead.
  const targetCamX = p.x + p.vx * 0.14
  const targetCamY = p.y + p.vy * 0.14
  const camLerp = Math.min(1, dt * 8)
  sim.cameraX += (targetCamX - sim.cameraX) * camLerp
  sim.cameraY += (targetCamY - sim.cameraY) * camLerp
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
      }
    }

    let moveX = 0
    let moveY = 0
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
    }

    const speedBoost = p.foodEffect === 'turbo' ? 1.72 : p.foodEffect === 'giant' ? 0.9 : 1
    const maxSpeed = PLAYER_SPEED_BASE * speedBoost

    const accel = moveLen > 0 ? 12 : 8.5
    p.vx += (moveX * maxSpeed - p.vx) * Math.min(1, accel * dt)
    p.vy += (moveY * maxSpeed - p.vy) * Math.min(1, accel * dt)

    const prevX = p.x
    const prevY = p.y
    p.x += p.vx * dt
    p.y += p.vy * dt

    // Resolve collisions against solid decor.
    const scale = getPlayerScale(p)
    const boxW = PLAYER_RADIUS_W * Math.min(1.25, scale)
    const boxH = PLAYER_RADIUS_H * Math.min(1.25, scale)
    let collidedSolid = false
    for (const decor of sim.decors) {
      if (!decor.solid) continue
      const moverRect = { h: boxH, w: boxW, x: p.x - boxW / 2, y: p.y - boxH }
      const obstacleRect = {
        h: 34 * decor.scale,
        w: 52 * decor.scale,
        x: decor.x - 26 * decor.scale,
        y: decor.y - 34 * decor.scale
      }
      const push = resolveAabbOverlap(moverRect, obstacleRect)
      if (push) {
        p.x += push.x
        p.y += push.y
        collidedSolid = true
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

    // Paper Mario walking hop wobble!
    const currentSpeed = Math.hypot(p.vx, p.vy)
    if (currentSpeed > 25) {
      const hopRate = p.foodEffect === 'turbo' ? 17 : 12
      const prevSin = Math.sin(p.walkPhase)
      p.walkPhase += dt * hopRate
      const nextSin = Math.sin(p.walkPhase)
      const hopPeak = p.foodEffect === 'bouncy' ? 30 : 12
      p.hopHeight = Math.abs(nextSin) * hopPeak

      if (prevSin < 0 && nextSin >= 0) {
        playSound('stepHop')
        if (p.foodEffect === 'turbo') {
          spawnDust(sim, p.x, p.y)
        }
      }
    } else {
      p.hopHeight = Math.max(0, p.hopHeight - dt * 95)
    }

    // Rainbow sparkle trail!
    if (p.foodEffect === 'rainbow') {
      p.rainbowTrailTimerSec -= dt
      if (p.rainbowTrailTimerSec <= 0) {
        p.rainbowTrailTimerSec = 0.055
        const color =
          RAINBOW_TRAIL_COLORS[Math.floor(sim.elapsedSec * 12) % RAINBOW_TRAIL_COLORS.length] ??
          '#ffca3a'
        pushFx(sim, {
          color,
          lifeSec: 0.65,
          maxLifeSec: 0.65,
          rotation: Math.random() * Math.PI * 2,
          rotationSpeed: (Math.random() - 0.5) * 4,
          shape: 'sparkle',
          size: 10 + Math.random() * 8,
          vx: (Math.random() - 0.5) * 35,
          vy: -25 - Math.random() * 35,
          x: p.x + (Math.random() - 0.5) * 20,
          y: p.y - 10 - Math.random() * 20
        })
      }
    }

    // Weapon swing!
    if (input.swingQueued) {
      input.swingQueued = false
      if (p.weapon && p.swingCooldownSec <= 0) {
        p.swingTimerSec = SWING_DURATION_SEC
        p.swingCooldownSec = SWING_COOLDOWN_SEC
        p.swingAngle = p.facingAngle
        p.swingHitIds.clear()
        playSound('weaponSwing')
      } else if (!p.weapon) {
        // Playful hop if pressing Space with empty hands!
        p.hopHeight = Math.max(p.hopHeight, 18)
        playSound('stepHop')
      }
    }

    if (p.swingTimerSec > 0) {
      p.swingTimerSec = Math.max(0, p.swingTimerSec - dt)
      checkWeaponSwingHits(sim)
    }
  })
}

export function getPlayerScale(p: PlayerEntity): number {
  if (p.foodEffect === 'giant') return 1.58
  if (p.foodEffect === 'tiny') return 0.62
  return 1
}

function checkWeaponSwingHits(sim: GameSimulation): void {
  const p = sim.player
  if (!p.weapon) return

  const scale = getPlayerScale(p)
  const reach = p.weapon.reachPx * (p.foodEffect === 'giant' ? 1.45 : 1)
  const hitCenterX = p.x + Math.cos(p.swingAngle) * (reach * 0.62)
  const hitCenterY = p.y - 22 * scale + Math.sin(p.swingAngle) * (reach * 0.5)
  const hitRadius = reach * 0.65

  for (let i = sim.enemies.length - 1; i >= 0; i--) {
    const enemy = sim.enemies[i]
    if (!enemy || p.swingHitIds.has(enemy.spawnId)) continue
    const dist = Math.hypot(enemy.x - hitCenterX, enemy.y - 24 * enemy.scale - hitCenterY)
    if (dist > hitRadius + 30 * enemy.scale) continue

    p.swingHitIds.add(enemy.spawnId)
    const dmg = p.foodEffect === 'giant' ? 2 : 1
    enemy.hp -= dmg
    enemy.hitFlashSec = 0.16
    const knockAngle = Math.atan2(enemy.y - p.y, enemy.x - p.x)
    const knockForce = p.foodEffect === 'giant' ? 520 : 380
    enemy.vx = Math.cos(knockAngle) * knockForce
    enemy.vy = Math.sin(knockAngle) * knockForce
    sim.shakeIntensity = Math.max(sim.shakeIntensity, p.foodEffect === 'giant' ? 9 : 5)

    if (enemy.hp <= 0) {
      defeatEnemy(sim, i)
    } else {
      playSound('enemyHit')
      spawnStars(sim, enemy.x, enemy.y - 34 * enemy.scale, 4)
    }
  }
}

function defeatEnemy(sim: GameSimulation, index: number): void {
  const enemy = sim.enemies[index]
  if (!enemy) return
  sim.enemies.splice(index, 1)
  sim.clearedSpawnIds.add(enemy.spawnId)
  playSound('enemyPop')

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
      if (!enemy.isMega && distToPlayer > ENEMY_DESPAWN_RANGE_PX) {
        sim.enemies.splice(i, 1)
        return
      }

      enemy.hitFlashSec = Math.max(0, enemy.hitFlashSec - dt)
      enemy.wobblePhase += dt * (enemy.isMega ? 4.5 : 7.2)

      const targetSpeed = enemy.isMega ? 54 : 78
      if (distToPlayer < ENEMY_AGGRO_RANGE_PX) {
        const dirAngle = Math.atan2(p.y - enemy.y, p.x - enemy.x)
        enemy.vx += (Math.cos(dirAngle) * targetSpeed - enemy.vx) * Math.min(1, 3.2 * dt)
        enemy.vy += (Math.sin(dirAngle) * targetSpeed - enemy.vy) * Math.min(1, 3.2 * dt)
      } else {
        enemy.wanderTimerSec -= dt
        if (enemy.wanderTimerSec <= 0) {
          enemy.wanderTimerSec = 1.6 + Math.random() * 2.2
          enemy.wanderAngle = Math.random() * Math.PI * 2
        }
        const wanderSpeed = enemy.isMega ? 28 : 42
        enemy.vx += (Math.cos(enemy.wanderAngle) * wanderSpeed - enemy.vx) * Math.min(1, 2.5 * dt)
        enemy.vy += (Math.sin(enemy.wanderAngle) * wanderSpeed - enemy.vy) * Math.min(1, 2.5 * dt)
      }

      if (enemy.vx < -5) enemy.facingX = -1
      else if (enemy.vx > 5) enemy.facingX = 1

      enemy.x += enemy.vx * dt
      enemy.y += enemy.vy * dt

      // Contact with player causes a harmless goofy bounce with cartoon stars!
      const playerScale = getPlayerScale(p)
      const contactDist = 30 * enemy.scale + 24 * playerScale
      if (distToPlayer < contactDist && p.invulnSec <= 0) {
        const bounceAngle = Math.atan2(p.y - enemy.y, p.x - enemy.x)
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
    })

    if (!alive) {
      sim.enemies.splice(i, 1)
    }
  }
}

function updateWeapons(sim: GameSimulation, input: InputState, dt: number): void {
  const p = sim.player
  let closestIdx = -1
  let closestDist = 72

  for (let i = sim.weapons.length - 1; i >= 0; i--) {
    const w = sim.weapons[i]
    if (!w) continue
    w.bobPhase += dt * 3.5
    w.isNearby = false

    const dist = Math.hypot(p.x - w.x, p.y - w.y)
    if (dist > ENEMY_DESPAWN_RANGE_PX) {
      sim.weapons.splice(i, 1)
      continue
    }

    if (dist < 48 && !p.weapon) {
      equipWeapon(sim, i)
      continue
    }

    if (dist < closestDist) {
      closestDist = dist
      closestIdx = i
    }
  }

  if (closestIdx >= 0) {
    const nearby = sim.weapons[closestIdx]
    if (nearby) {
      nearby.isNearby = true
      if (input.swapQueued) {
        input.swapQueued = false
        const previous = p.weapon
        equipWeapon(sim, closestIdx)
        if (previous) {
          sim.weapons.push({
            assetId: previous.assetId,
            bobPhase: 0,
            isNearby: false,
            reachPx: previous.reachPx,
            scale: 1,
            spawnId: `dropped:${String(sim.dropCounter++)}`,
            variantIndex: previous.variantIndex,
            x: p.x - p.facingX * 36,
            y: p.y + 12
          })
        }
      }
    }
  } else {
    input.swapQueued = false
  }
}

function equipWeapon(sim: GameSimulation, index: number): void {
  const ground = sim.weapons[index]
  if (!ground) return
  sim.weapons.splice(index, 1)
  sim.clearedSpawnIds.add(ground.spawnId)
  sim.player.weapon = {
    assetId: ground.assetId,
    reachPx: ground.reachPx,
    variantIndex: ground.variantIndex
  }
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
      p.foodEffect = food.effect
      p.foodEffectDurationSec = FOOD_EFFECT_DURATION_SEC
      p.foodEffectTimerSec = FOOD_EFFECT_DURATION_SEC
      p.hopHeight = Math.max(p.hopHeight, 26)
      playSound('foodCrunch')
      playSound('powerUp')
      spawnConfettiBurst(sim, food.x, food.y - 16, 18)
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
      const dRect = {
        h: 48 * decor.scale,
        w: 64 * decor.scale,
        x: decor.x - 32 * decor.scale,
        y: decor.y - 48 * decor.scale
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
          assetId: drop.assetId,
          bobPhase: 0,
          isNearby: false,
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
  const eventPool: readonly SandboxEventKind[] = [
    'foodRain',
    'megaMonster',
    'weaponPile',
    'critterStampede'
  ]
  const chosen = eventPool[Math.floor(rng() * eventPool.length)] ?? 'foodRain'
  sim.eventIndex += 1
  sim.eventCountdownSec =
    EVENT_INTERVAL_MIN_SEC + rng() * (EVENT_INTERVAL_MAX_SEC - EVENT_INTERVAL_MIN_SEC)

  triggerSandboxEvent(sim, chosen, rng)
}

function triggerSandboxEvent(sim: GameSimulation, kind: SandboxEventKind, rng: () => number): void {
  playSound('eventFanfare')
  sim.activeEvent = {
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
        assetId: foodAsset?.id ?? null,
        effect,
        fallSpeedPxPerSec: 95 + rng() * 35,
        id: `rain:${String(sim.dropCounter++)}`,
        kind: 'food',
        reachPx: 70,
        swayPhase: rng() * Math.PI * 2,
        variantIndex: Math.floor(rng() * 3),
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
      facingX: 1,
      hitFlashSec: 0,
      hp: 5,
      isMega: true,
      maxHp: 5,
      scale: 2.15,
      spawnId: `mega:${String(sim.eventIndex)}`,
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
      sim.fallingDrops.push({
        altitudePx: 210 + i * 35,
        assetId: weaponAsset?.id ?? null,
        effect: 'rainbow',
        fallSpeedPxPerSec: 170,
        id: `gift:${String(sim.dropCounter++)}`,
        kind: 'weapon',
        reachPx: weaponAsset?.meta.weaponReachPx ?? 76,
        swayPhase: rng() * Math.PI * 2,
        variantIndex: i % 3,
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
  for (const e of sim.enemies) activeIds.add(e.spawnId)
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
      const solid = asset ? (asset.meta.solid ?? true) : isDecorFallbackSolid(hash)
      sim.decors.push({
        assetId: spawn.assetId,
        rustleTimerSec: 0,
        scale: spawn.scale,
        solid,
        spawnId: spawn.spawnId,
        variantIndex: hash % 4,
        x: spawn.x,
        y: spawn.y
      })
      break
    }
    case 'enemy': {
      const maxHp = asset?.meta.enemyHp ?? 3
      sim.enemies.push({
        assetId: spawn.assetId,
        facingX: 1,
        hitFlashSec: 0,
        hp: maxHp,
        isMega: false,
        maxHp,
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
      sim.weapons.push({
        assetId: spawn.assetId,
        bobPhase: (hash % 60) / 10,
        isNearby: false,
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
  const asset = sim.catalog.foods[Math.floor(Math.random() * sim.catalog.foods.length)]
  const effect =
    asset?.meta.foodEffect ??
    FOOD_EFFECTS[Math.floor(Math.random() * FOOD_EFFECTS.length)] ??
    'rainbow'
  sim.foods.push({
    assetId: asset?.id ?? null,
    bobPhase: 0,
    effect,
    scale: 1,
    spawnId: `drop-food:${String(sim.dropCounter++)}`,
    variantIndex: Math.floor(Math.random() * 3),
    x,
    y
  })
}

function dropRandomWeapon(sim: GameSimulation, x: number, y: number): void {
  const asset = sim.catalog.weapons[Math.floor(Math.random() * sim.catalog.weapons.length)]
  sim.weapons.push({
    assetId: asset?.id ?? null,
    bobPhase: 0,
    isNearby: false,
    reachPx: asset?.meta.weaponReachPx ?? 74,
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
