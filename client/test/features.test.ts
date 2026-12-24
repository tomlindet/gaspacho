// Focused unit tests for Giga-Boss arena/invincibility, tall mobs, mounts, animal follow, and chests.
import { type Asset, partitionAssetCatalog } from '@gaspacho/shared'
import { describe, expect, it } from 'vitest'

import {
  ANIMAL_FOLLOW_RADIUS_PX,
  BOSS_SPAWN_INVULN_SEC,
  BOSS_SPLASH_DURATION_SEC,
  createGameSimulation,
  createInputState,
  getBossArenaBounds,
  MOUNT_SIZE_MULTIPLIER,
  stepSimulation
} from '../src/game/simulation.ts'

function makeAsset(id: string, category: Asset['category'], meta: Asset['meta'] = {}): Asset {
  return {
    category,
    createdAt: 1,
    deletedAt: null,
    heightPx: 64,
    id,
    meta,
    name: id,
    spriteUrl: `/media/sprites/${id}.webp`,
    widthPx: 64
  }
}

describe('Giga-Boss splash, Magician-boon HP, spawn invincibility, and arena lock', () => {
  it('scales Giga-Boss HP to 20 with Magician boon, freezes during splash, and protects with invincibility', () => {
    const assets = [makeAsset('slime', 'enemy', { enemyHp: 2 })]
    const sim = createGameSimulation({
      assets,
      catalog: partitionAssetCatalog(assets),
      heroAssetId: null,
      heroFallbackKey: 'patate',
      viewH: 720,
      viewW: 1280,
      worldSeed: 123
    })

    sim.player.hasCrystal = true
    sim.player.hasMagicianBoon = true
    sim.player.x = sim.story.pedestal.x
    sim.player.y = sim.story.pedestal.y
    sim.player.weapon = {
      ammoAssetId: null,
      assetId: null,
      kind: 'blunt',
      reachPx: 120,
      variantIndex: 0
    }

    const input = createInputState()
    stepSimulation(sim, input, 0.016)

    expect(sim.story.pedestal.bossActive).toBe(true)
    expect(sim.story.pedestal.bossSplashTimerSec).toBeCloseTo(BOSS_SPLASH_DURATION_SEC, 2)
    const boss = sim.enemies.find((e) => e.isGigaBoss)
    expect(boss).toBeDefined()
    expect(boss?.hp).toBe(20)
    expect(boss?.maxHp).toBe(20)
    expect(boss?.spawnInvulnSec).toBeCloseTo(BOSS_SPAWN_INVULN_SEC, 2)

    // During splash, player movement and boss invincibility countdown stay frozen.
    const startPlayerX = sim.player.x
    input.heldCodes.add('ArrowRight')
    stepSimulation(sim, input, 0.05)
    expect(sim.player.x).toBe(startPlayerX)
    expect(boss?.spawnInvulnSec).toBeCloseTo(BOSS_SPAWN_INVULN_SEC, 2)
    expect(sim.story.pedestal.bossSplashTimerSec).toBeLessThan(BOSS_SPLASH_DURATION_SEC)

    // Advance past the splash screen.
    for (let i = 0; i < 60 && sim.story.pedestal.bossSplashTimerSec > 0; i++) {
      stepSimulation(sim, createInputState(), 0.05)
    }
    expect(sim.story.pedestal.bossSplashTimerSec).toBe(0)

    // Hit the boss right after splash while spawn invincibility is active -> 0 damage.
    if (boss) {
      boss.x = sim.player.x + 48
      boss.y = sim.player.y
    }
    sim.player.facingX = 1
    sim.player.facingAngle = 0
    const swingInput = createInputState()
    swingInput.swingQueued = true
    stepSimulation(sim, swingInput, 0.016)
    expect(boss?.hp).toBe(20)
    expect((boss?.spawnInvulnSec ?? 0) > 0).toBe(true)

    // Advance past spawn invincibility and confirm boss takes damage normally.
    for (let i = 0; i < 70 && (boss?.spawnInvulnSec ?? 0) > 0; i++) {
      stepSimulation(sim, createInputState(), 0.05)
    }
    expect(boss?.spawnInvulnSec).toBe(0)
    if (boss) {
      boss.x = sim.player.x + 48
      boss.y = sim.player.y
    }
    sim.player.swingTimerSec = 0
    sim.player.swingCooldownSec = 0
    sim.player.swingHitIds.clear()
    const swingInput2 = createInputState()
    swingInput2.swingQueued = true
    stepSimulation(sim, swingInput2, 0.016)
    expect(boss?.hp).toBeLessThan(20)
  })

  it('clamps player and bounces Giga-Boss inside the locked arena bounds', () => {
    const assets = [makeAsset('slime', 'enemy', { enemyHp: 2 })]
    const sim = createGameSimulation({
      assets,
      catalog: partitionAssetCatalog(assets),
      heroAssetId: null,
      heroFallbackKey: 'patate',
      viewH: 720,
      viewW: 1024,
      worldSeed: 77
    })

    sim.player.hasCrystal = true
    sim.player.x = sim.story.pedestal.x
    sim.player.y = sim.story.pedestal.y
    stepSimulation(sim, createInputState(), 0.016)
    sim.story.pedestal.bossSplashTimerSec = 0

    const bounds = getBossArenaBounds(sim)
    const boss = sim.enemies.find((e) => e.isGigaBoss)
    expect(boss).toBeDefined()
    if (boss) {
      boss.x = bounds.maxX + 200
      boss.vx = 400
    }
    sim.player.x = bounds.minX - 200
    sim.player.vx = -200

    stepSimulation(sim, createInputState(), 0.016)

    expect(sim.player.x).toBe(bounds.minX)
    expect(boss?.x).toBeLessThanOrEqual(bounds.maxX)
    expect(boss?.vx ?? 0).toBeLessThan(0)
    expect(sim.cameraX).toBe(sim.story.pedestal.x)
  })
})

describe('tall enemies, larger mounts, animal families, and chests', () => {
  it('hydrates mounts at 1.2x larger scale and hits tall enemies cleanly', () => {
    const assets = [
      makeAsset('pony', 'mount'),
      makeAsset('giraffe-mob', 'enemy', { enemyHp: 2, enemyTall: true })
    ]
    const sim = createGameSimulation({
      assets,
      catalog: partitionAssetCatalog(assets),
      heroAssetId: null,
      heroFallbackKey: 'patate',
      worldSeed: 55
    })

    expect(sim.mounts.length).toBeGreaterThan(0)
    for (const mount of sim.mounts) {
      expect(mount.scale).toBeGreaterThanOrEqual(1.25 * MOUNT_SIZE_MULTIPLIER)
    }

    const tallEnemy = sim.enemies.find((e) => e.isTall)
    expect(tallEnemy).toBeDefined()
    if (tallEnemy) {
      // Aim swing near the upper torso of the tall mob.
      tallEnemy.x = sim.player.x + 52
      tallEnemy.y = sim.player.y + 62
      tallEnemy.scale = 1
      tallEnemy.hp = 2
      sim.enemies = [tallEnemy]
      sim.player.facingAngle = 0
      sim.player.facingX = 1
      sim.player.weapon = {
        ammoAssetId: null,
        assetId: null,
        kind: 'blunt',
        reachPx: 80,
        variantIndex: 0
      }
      const input = createInputState()
      input.swingQueued = true
      stepSimulation(sim, input, 0.016)
      expect(tallEnemy.hp).toBe(1)
    }
  })

  it('steers mini animals gently toward their parent when beyond follow radius', () => {
    const assets = [makeAsset('duck', 'animal', { animalCluster: true })]
    const sim = createGameSimulation({
      assets,
      catalog: partitionAssetCatalog(assets),
      heroAssetId: null,
      heroFallbackKey: 'patate',
      worldSeed: 12
    })

    const px = sim.player.x + 200
    const py = sim.player.y
    sim.animals = [
      {
        assetId: 'duck',
        facingX: 1,
        happyTimerSec: 0,
        parentSpawnId: null,
        scale: 1,
        spawnId: 'parent:1',
        variantIndex: 0,
        vx: 0,
        vy: 0,
        wanderAngle: 0,
        wanderTimerSec: 5,
        wobblePhase: 0,
        x: px,
        y: py
      },
      {
        assetId: 'duck',
        facingX: 1,
        happyTimerSec: 0,
        parentSpawnId: 'parent:1',
        scale: 0.56,
        spawnId: 'parent:1:b0',
        variantIndex: 0,
        vx: 0,
        vy: 0,
        wanderAngle: Math.PI,
        wanderTimerSec: 5,
        wobblePhase: 0,
        x: px - (ANIMAL_FOLLOW_RADIUS_PX + 120),
        y: py
      }
    ]

    const parent = sim.animals[0]
    const mini = sim.animals[1]
    const startDist = parent && mini ? parent.x - mini.x : 0
    for (let i = 0; i < 15; i++) {
      stepSimulation(sim, createInputState(), 0.05)
    }
    const endDist = parent && mini ? Math.hypot(parent.x - mini.x, parent.y - mini.y) : 0
    expect(endDist).toBeLessThan(startDist)
  })

  it('opens chests on walk-into and weapon hit, dropping a random weapon each time', () => {
    const assets = [
      makeAsset('sword', 'weapon', { weaponKind: 'blunt', weaponReachPx: 72 }),
      makeAsset('wooden-chest', 'story', { storyRole: 'chest' })
    ]
    const sim = createGameSimulation({
      assets,
      catalog: partitionAssetCatalog(assets),
      heroAssetId: null,
      heroFallbackKey: 'patate',
      worldSeed: 88
    })

    // 1. Walk-into opening
    sim.chests = [
      {
        assetId: 'wooden-chest',
        bobPhase: 0,
        scale: 1,
        spawnId: 'test:chest:walk',
        variantIndex: 0,
        x: sim.player.x + 10,
        y: sim.player.y
      }
    ]
    sim.weapons = []
    stepSimulation(sim, createInputState(), 0.016)
    expect(sim.chests).toHaveLength(0)
    expect(sim.clearedSpawnIds.has('test:chest:walk')).toBe(true)
    expect(sim.weapons).toHaveLength(1)

    // 2. Melee hit opening from outside proximity radius
    sim.chests = [
      {
        assetId: 'wooden-chest',
        bobPhase: 0,
        scale: 1,
        spawnId: 'test:chest:hit',
        variantIndex: 0,
        x: sim.player.x + 88,
        y: sim.player.y
      }
    ]
    sim.weapons = []
    sim.player.facingX = 1
    sim.player.facingAngle = 0
    sim.player.weapon = {
      ammoAssetId: null,
      assetId: 'sword',
      kind: 'blunt',
      reachPx: 90,
      variantIndex: 0
    }
    const swing = createInputState()
    swing.swingQueued = true
    stepSimulation(sim, swing, 0.016)
    expect(sim.chests).toHaveLength(0)
    expect(sim.clearedSpawnIds.has('test:chest:hit')).toBe(true)
    expect(sim.weapons).toHaveLength(1)
  })
})
