// Unit tests guaranteeing a reachable chest inside the Giga-Boss arena.
import { type Asset, partitionAssetCatalog } from '@gaspacho/shared'
import { describe, expect, it } from 'vitest'

import {
  BOSS_CHEST_ARENA_MARGIN_PX,
  BOSS_CHEST_SPAWN_ID,
  createGameSimulation,
  createInputState,
  getBossArenaBounds,
  pickBossArenaChestPosition,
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

function createTestSim(assets: readonly Asset[]) {
  return createGameSimulation({
    assets,
    catalog: partitionAssetCatalog(assets),
    heroAssetId: null,
    heroFallbackKey: 'patate',
    worldSeed: 123
  })
}

function summonBoss(sim: ReturnType<typeof createTestSim>): void {
  sim.player.hasCrystal = true
  sim.player.weapon = null
  sim.player.x = sim.story.pedestal.x + 12
  sim.player.y = sim.story.pedestal.y
  stepSimulation(sim, createInputState(), 0.016)
}

describe('Giga-Boss arena chest guarantee', () => {
  it('spawns a reachable chest inside the playable arena when entering with no weapon or chest', () => {
    const chestAsset = makeAsset('chest-1', 'story', { storyRole: 'chest' })
    const weaponAsset = makeAsset('sword-1', 'weapon', { weaponKind: 'blunt', weaponReachPx: 80 })
    const sim = createTestSim([chestAsset, weaponAsset])
    sim.chests = []

    summonBoss(sim)

    expect(sim.story.pedestal.bossActive).toBe(true)
    const bounds = getBossArenaBounds(sim)
    const bossChest = sim.chests.find((c) => c.spawnId === BOSS_CHEST_SPAWN_ID)
    expect(bossChest).toBeDefined()
    if (!bossChest) return

    expect(bossChest.assetId).toBe(chestAsset.id)
    expect(bossChest.x).toBeGreaterThanOrEqual(bounds.minX + BOSS_CHEST_ARENA_MARGIN_PX)
    expect(bossChest.x).toBeLessThanOrEqual(bounds.maxX - BOSS_CHEST_ARENA_MARGIN_PX)
    expect(bossChest.y).toBeGreaterThanOrEqual(bounds.minY + BOSS_CHEST_ARENA_MARGIN_PX)
    expect(bossChest.y).toBeLessThanOrEqual(bounds.maxY - BOSS_CHEST_ARENA_MARGIN_PX)
    // Placed opposite the player (who stood slightly right of the pedestal).
    expect(bossChest.x).toBeLessThan(sim.story.pedestal.x)

    // Walking onto the chest after the splash screen opens it and drops a weapon.
    sim.story.pedestal.bossSplashTimerSec = 0
    sim.player.x = bossChest.x
    sim.player.y = bossChest.y
    sim.weapons = []
    stepSimulation(sim, createInputState(), 0.016)
    expect(sim.chests.some((c) => c.spawnId === BOSS_CHEST_SPAWN_ID)).toBe(false)
    expect(sim.weapons.length).toBeGreaterThanOrEqual(1)
  })

  it('does not spawn a duplicate chest when one is already safely inside the arena', () => {
    const sim = createTestSim([makeAsset('sword-1', 'weapon', { weaponKind: 'blunt' })])
    sim.chests = [
      {
        assetId: null,
        bobPhase: 0,
        scale: 1,
        spawnId: 'existing:arena-chest',
        variantIndex: 0,
        x: sim.story.pedestal.x - 60,
        y: sim.story.pedestal.y + 40
      }
    ]

    summonBoss(sim)

    expect(sim.chests).toHaveLength(1)
    expect(sim.chests[0]?.spawnId).toBe('existing:arena-chest')
  })

  it('still spawns a chest inside the arena when existing chests are outside the safe bounds', () => {
    const sim = createTestSim([makeAsset('sword-1', 'weapon', { weaponKind: 'blunt' })])
    const bounds = getBossArenaBounds(sim)
    sim.chests = [
      {
        assetId: null,
        bobPhase: 0,
        scale: 1,
        spawnId: 'outside:chest',
        variantIndex: 0,
        x: bounds.maxX + 10,
        y: sim.story.pedestal.y
      }
    ]

    summonBoss(sim)

    expect(sim.chests.some((c) => c.spawnId === BOSS_CHEST_SPAWN_ID)).toBe(true)
  })

  it('clamps position in narrow arenas and avoids solid decors', () => {
    const bounds = { maxX: 140, maxY: 90, minX: -140, minY: -100 }
    const pos = pickBossArenaChestPosition({
      bossX: 0,
      bossY: -60,
      bounds,
      decors: [{ scale: 1, solid: true, wide: false, x: -100, y: 50 }],
      pedestalX: 0,
      pedestalY: 40,
      playerX: 20
    })

    expect(pos.x).toBeGreaterThanOrEqual(bounds.minX + BOSS_CHEST_ARENA_MARGIN_PX)
    expect(pos.x).toBeLessThanOrEqual(bounds.maxX - BOSS_CHEST_ARENA_MARGIN_PX)
    expect(pos.y).toBeGreaterThanOrEqual(bounds.minY + BOSS_CHEST_ARENA_MARGIN_PX)
    expect(pos.y).toBeLessThanOrEqual(bounds.maxY - BOSS_CHEST_ARENA_MARGIN_PX)
    expect(Math.hypot(pos.x - -100, pos.y - 50)).toBeGreaterThanOrEqual(46)
  })
})
