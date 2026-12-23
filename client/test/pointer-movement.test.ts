// Unit tests for mouse/trackpad deadzone steering and keyboard override.
import { partitionAssetCatalog } from '@gaspacho/shared'
import { describe, expect, it } from 'vitest'

import {
  createGameSimulation,
  createInputState,
  POINTER_DEADZONE_RADIUS_PX,
  POINTER_FULL_SPEED_RADIUS_PX,
  stepSimulation
} from '../src/game/simulation.ts'

function createSim() {
  const sim = createGameSimulation({
    assets: [],
    catalog: partitionAssetCatalog([]),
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
})
