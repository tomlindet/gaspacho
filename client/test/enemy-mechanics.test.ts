// Unit tests for blob splitting and contact-exploding enemy mechanics.
import { type Asset, partitionAssetCatalog } from '@gaspacho/shared'
import { describe, expect, it } from 'vitest'

import { createGameSimulation, createInputState, stepSimulation } from '../src/game/simulation.ts'

function makeEnemyAsset(
  id: string,
  meta: { enemyHp?: number; enemyBlob?: boolean; enemyExplodes?: boolean }
): Asset {
  return {
    category: 'enemy',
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

describe('enemy mechanics: blob split & contact explosion', () => {
  it('splits a killed blob enemy into 2-3 mini 1-hp versions that do not split again', () => {
    const blobAsset = makeEnemyAsset('slime', { enemyBlob: true, enemyHp: 1 })
    const assets = [blobAsset]
    const sim = createGameSimulation({
      assets,
      catalog: partitionAssetCatalog(assets),
      heroAssetId: null,
      heroFallbackKey: 'patate',
      worldSeed: 42
    })

    // Place a single blob enemy right in front of the player with a blunt weapon equipped.
    sim.enemies = [
      {
        assetId: blobAsset.id,
        chilledSec: 0,
        confusedSec: 0,
        facingX: -1,
        frozenSec: 0,
        hitFlashSec: 0,
        hp: 1,
        isBlob: true,
        isExplosive: false,
        isGigaBoss: false,
        isMega: false,
        isMiniBlob: false,
        isTall: false,
        maxHp: 1,
        scale: 1,
        spawnId: 'test:blob',
        spawnInvulnSec: 0,
        stompCooldownSec: 0,
        variantIndex: 0,
        vx: 0,
        vy: 0,
        wanderAngle: 0,
        wanderTimerSec: 2,
        wobblePhase: 0,
        x: sim.player.x + 48,
        y: sim.player.y
      }
    ]
    sim.player.facingX = 1
    sim.player.facingAngle = 0
    sim.player.weapon = {
      ammoAssetId: null,
      assetId: null,
      kind: 'blunt',
      reachPx: 90,
      variantIndex: 0
    }

    const input = createInputState()
    input.swingQueued = true
    stepSimulation(sim, input, 0.016)

    // Original blob was defeated and replaced by 2 or 3 mini 1-hp blobs.
    expect(sim.stats.enemiesKilled).toBe(1)
    expect(sim.enemies.length).toBeGreaterThanOrEqual(2)
    expect(sim.enemies.length).toBeLessThanOrEqual(3)
    for (const mini of sim.enemies) {
      expect(mini.assetId).toBe(blobAsset.id)
      expect(mini.hp).toBe(1)
      expect(mini.maxHp).toBe(1)
      expect(mini.isMiniBlob).toBe(true)
      expect(mini.isBlob).toBe(false)
      expect(mini.scale).toBeLessThan(1)
    }

    // Isolate a single mini blob in front of the player and verify killing it does NOT split again.
    const target = sim.enemies[0]
    expect(target).toBeDefined()
    if (target) {
      target.x = sim.player.x + 42
      target.y = sim.player.y
      sim.enemies = [target]
    }
    sim.player.swingTimerSec = 0
    sim.player.swingCooldownSec = 0
    sim.player.swingHitIds.clear()

    const input2 = createInputState()
    input2.swingQueued = true
    stepSimulation(sim, input2, 0.016)

    expect(sim.enemies).toHaveLength(0)
    expect(sim.stats.enemiesKilled).toBe(2)
  })

  it('detonates an explosive enemy on contact with the player and launches the player back', () => {
    const bombAsset = makeEnemyAsset('bobomb', { enemyExplodes: true, enemyHp: 2 })
    const assets = [bombAsset]
    const sim = createGameSimulation({
      assets,
      catalog: partitionAssetCatalog(assets),
      heroAssetId: null,
      heroFallbackKey: 'patate',
      worldSeed: 99
    })

    sim.enemies = [
      {
        assetId: bombAsset.id,
        chilledSec: 0,
        confusedSec: 0,
        facingX: -1,
        frozenSec: 0,
        hitFlashSec: 0,
        hp: 2,
        isBlob: false,
        isExplosive: true,
        isGigaBoss: false,
        isMega: false,
        isMiniBlob: false,
        isTall: false,
        maxHp: 2,
        scale: 1,
        spawnId: 'test:bomb',
        spawnInvulnSec: 0,
        stompCooldownSec: 0,
        variantIndex: 0,
        vx: 0,
        vy: 0,
        wanderAngle: 0,
        wanderTimerSec: 2,
        wobblePhase: 0,
        x: sim.player.x + 12,
        y: sim.player.y
      }
    ]
    sim.player.invulnSec = 0

    const input = createInputState()
    stepSimulation(sim, input, 0.016)

    // Explosive enemy self-destructed on contact and knocked the player away strongly.
    expect(sim.enemies).toHaveLength(0)
    expect(Math.hypot(sim.player.vx, sim.player.vy)).toBeGreaterThan(450)
    expect(sim.player.invulnSec).toBeGreaterThan(1)
    expect(sim.shakeIntensity).toBeGreaterThanOrEqual(10)
  })
})
