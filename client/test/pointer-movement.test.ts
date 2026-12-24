// Unit tests for mouse/trackpad deadzone steering and keyboard override.
import { partitionAssetCatalog } from '@gaspacho/shared'
import { describe, expect, it } from 'vitest'

import {
  clampPointerToCircle,
  createGameSimulation,
  createInputState,
  POINTER_AUTO_STOP_SEC,
  POINTER_CAPTURE_RADIUS_PX,
  POINTER_DEADZONE_RADIUS_PX,
  POINTER_FULL_SPEED_RADIUS_PX,
  stepSimulation
} from '../src/game/simulation.ts'

function createSim(easyMode = false) {
  const sim = createGameSimulation({
    assets: [],
    catalog: partitionAssetCatalog([]),
    easyMode,
    heroAssetId: null,
    heroFallbackKey: 'patate',
    worldSeed: 123
  })
  // Align camera with player so viewport offsets match world offsets cleanly.
  sim.cameraX = sim.player.x
  sim.cameraY = sim.player.y
  return sim
}

describe('mouse & trackpad deadzone movement', () => {
  it('keeps the hero still when the pointer is inside the deadzone', () => {
    const sim = createSim()
    const startX = sim.player.x
    const startY = sim.player.y
    const input = createInputState()
    input.pointerActive = true
    // Visual hero center is at (p.x, p.y - 28). Place pointer well inside deadzone.
    input.pointerOffsetX = POINTER_DEADZONE_RADIUS_PX * 0.5
    input.pointerOffsetY = -28

    for (let i = 0; i < 10; i++) {
      stepSimulation(sim, input, 0.016)
    }

    expect(sim.player.x).toBeCloseTo(startX, 4)
    expect(sim.player.y).toBeCloseTo(startY, 4)
  })

  it('moves the hero toward the pointer when outside the deadzone and scales speed smoothly', () => {
    const gentleSim = createSim()
    const gentleInput = createInputState()
    gentleInput.pointerActive = true
    gentleInput.pointerOffsetX = (POINTER_DEADZONE_RADIUS_PX + POINTER_FULL_SPEED_RADIUS_PX) / 2
    gentleInput.pointerOffsetY = -28

    const fullSim = createSim()
    const fullInput = createInputState()
    fullInput.pointerActive = true
    fullInput.pointerOffsetX = POINTER_FULL_SPEED_RADIUS_PX + 80
    fullInput.pointerOffsetY = -28

    for (let i = 0; i < 10; i++) {
      stepSimulation(gentleSim, gentleInput, 0.016)
      stepSimulation(fullSim, fullInput, 0.016)
    }

    expect(gentleSim.player.vx).toBeGreaterThan(20)
    expect(fullSim.player.vx).toBeGreaterThan(gentleSim.player.vx * 1.4)
    expect(fullSim.player.facingX).toBe(1)
  })

  it('lets keyboard movement override pointer steering cleanly', () => {
    const sim = createSim()
    const input = createInputState()
    input.pointerActive = true
    input.pointerOffsetX = 300
    input.pointerOffsetY = -28
    input.heldCodes.add('ArrowLeft')

    for (let i = 0; i < 5; i++) {
      stepSimulation(sim, input, 0.016)
    }

    expect(sim.player.vx).toBeLessThan(-50)
    expect(sim.player.facingX).toBe(-1)
  })

  it('clamps captured cursor offsets inside the circular zone around the hero', () => {
    const inside = clampPointerToCircle(40, 30)
    expect(inside).toEqual({ x: 40, y: 30 })

    const outside = clampPointerToCircle(400, 300)
    expect(Math.hypot(outside.x, outside.y)).toBeCloseTo(POINTER_CAPTURE_RADIUS_PX, 4)
    expect(outside.x / outside.y).toBeCloseTo(400 / 300, 4)
  })

  it('stops movement and recenters the cursor after drifting within a 5° arc too long', () => {
    const sim = createSim()
    const input = createInputState()
    input.pointerActive = true
    input.pointerLocked = true
    input.pointerOffsetX = 120
    input.pointerOffsetY = 0

    // Simulate slightly past POINTER_AUTO_STOP_SEC with small ±2° jitters (4° total < 5° arc).
    const steps = Math.ceil((POINTER_AUTO_STOP_SEC + 0.2) / 0.05)
    for (let i = 0; i < steps; i++) {
      const jitterRad = ((i % 2 === 0 ? 2 : -2) * Math.PI) / 180
      input.pointerOffsetX = Math.cos(jitterRad) * 120
      input.pointerOffsetY = Math.sin(jitterRad) * 120
      stepSimulation(sim, input, 0.05)
      if (input.pointerOffsetX === 0 && input.pointerOffsetY === 0) break
    }

    expect(input.pointerOffsetX).toBe(0)
    expect(input.pointerOffsetY).toBe(0)
  })

  it('disables pointer movement inside the crystal cave while keeping arrow keys active', () => {
    const sim = createSim()
    sim.story.location = 'cave'
    sim.player.x = 0
    sim.player.y = 0
    const input = createInputState()
    input.pointerActive = true
    input.pointerLocked = true
    input.pointerOffsetX = 140
    input.pointerOffsetY = 0

    for (let i = 0; i < 6; i++) {
      stepSimulation(sim, input, 0.016)
    }

    expect(sim.player.x).toBeCloseTo(0, 4)
    expect(sim.pointerCursor.locked).toBe(false)

    input.heldCodes.add('ArrowRight')
    for (let i = 0; i < 6; i++) {
      stepSimulation(sim, input, 0.016)
    }
    expect(sim.player.x).toBeGreaterThan(5)
  })

  it('auto-swings melee and auto-shoots ranged weapons on enemy proximity in easy mode only', () => {
    const easyMeleeSim = createSim(true)
    easyMeleeSim.player.weapon = {
      ammoAssetId: null,
      assetId: null,
      kind: 'blunt',
      reachPx: 80,
      variantIndex: 0
    }
    const baseEnemy = {
      assetId: null,
      chilledSec: 0,
      confusedSec: 0,
      facingX: -1 as const,
      frozenSec: 0,
      hitFlashSec: 0,
      hp: 2,
      isBlob: false,
      isExplosive: false,
      isGigaBoss: false,
      isMega: false,
      isMiniBlob: false,
      isTall: false,
      maxHp: 2,
      scale: 1,
      spawnId: 'easy:melee-target',
      spawnInvulnSec: 0,
      stompCooldownSec: 0,
      variantIndex: 0,
      vx: 0,
      vy: 0,
      wanderAngle: 0,
      wanderTimerSec: 2,
      wobblePhase: 0,
      x: easyMeleeSim.player.x + 65,
      y: easyMeleeSim.player.y
    }
    easyMeleeSim.enemies = [{ ...baseEnemy }]
    stepSimulation(easyMeleeSim, createInputState(), 0.016)
    expect(easyMeleeSim.player.swingTimerSec).toBeGreaterThan(0)

    const normalSim = createSim(false)
    normalSim.player.weapon = { ...easyMeleeSim.player.weapon }
    normalSim.enemies = [{ ...baseEnemy }]
    stepSimulation(normalSim, createInputState(), 0.016)
    expect(normalSim.player.swingTimerSec).toBe(0)

    const easyShootSim = createSim(true)
    easyShootSim.player.weapon = {
      ammoAssetId: null,
      assetId: null,
      kind: 'shooting',
      reachPx: 80,
      variantIndex: 0
    }
    easyShootSim.enemies = [
      {
        ...baseEnemy,
        spawnId: 'easy:shoot-target',
        x: easyShootSim.player.x + 220,
        y: easyShootSim.player.y
      }
    ]
    stepSimulation(easyShootSim, createInputState(), 0.016)
    expect(easyShootSim.projectiles.length).toBeGreaterThan(0)
  })
})
