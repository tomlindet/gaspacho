// Unit tests for responsive world zoom, ghost joystick steering math, and cave touch D-pad.
import { partitionAssetCatalog } from '@gaspacho/shared'
import { describe, expect, it } from 'vitest'

import {
  computeWorldZoom,
  WORLD_ZOOM_MAX_VIEW_PX,
  WORLD_ZOOM_MIN,
  WORLD_ZOOM_MIN_VIEW_PX
} from '../src/game/renderer.ts'
import {
  createGameSimulation,
  createInputState,
  POINTER_AUTO_STOP_SEC,
  stepSimulation
} from '../src/game/simulation.ts'
import {
  computeJoystickVector,
  computeTouchControlsLayout,
  createCaveDpadState,
  DPAD_MIN_PULSE_SEC,
  hitTestCircle,
  hitTestDpad,
  JOYSTICK_DEADZONE_RADIUS_PX,
  JOYSTICK_OUTER_RADIUS_PX,
  pressDpadPointer,
  releaseDpadPointer,
  STEER_EASE_EXPONENT,
  STEER_SPEED_SCALE_MAX,
  stepCaveDpad
} from '../src/game/touch-controls.ts'

function createSim() {
  const sim = createGameSimulation({
    assets: [],
    catalog: partitionAssetCatalog([]),
    heroAssetId: null,
    heroFallbackKey: 'patate',
    worldSeed: 456
  })
  sim.cameraX = sim.player.x
  sim.cameraY = sim.player.y
  return sim
}

describe('computeWorldZoom', () => {
  it('returns the minimum zoom on narrow phone viewports in portrait or landscape', () => {
    expect(computeWorldZoom(375, 812)).toBe(WORLD_ZOOM_MIN)
    expect(computeWorldZoom(812, 375)).toBe(WORLD_ZOOM_MIN)
    expect(computeWorldZoom(WORLD_ZOOM_MIN_VIEW_PX, 900)).toBe(WORLD_ZOOM_MIN)
  })

  it('interpolates linearly for tablet-sized viewports', () => {
    const midDim = (WORLD_ZOOM_MIN_VIEW_PX + WORLD_ZOOM_MAX_VIEW_PX) / 2
    const expectedMid = (WORLD_ZOOM_MIN + 1) / 2
    expect(computeWorldZoom(midDim, 1024)).toBeCloseTo(expectedMid, 4)
    expect(computeWorldZoom(600, 960)).toBeGreaterThan(WORLD_ZOOM_MIN)
    expect(computeWorldZoom(600, 960)).toBeLessThan(1)
  })

  it('keeps desktop viewports crisp at 1:1 zoom', () => {
    expect(computeWorldZoom(1280, WORLD_ZOOM_MAX_VIEW_PX)).toBe(1)
    expect(computeWorldZoom(1440, 900)).toBe(1)
  })
})

describe('ghost joystick steering', () => {
  it('returns zero movement inside the deadzone', () => {
    const vec = computeJoystickVector(100, 200, 100 + JOYSTICK_DEADZONE_RADIUS_PX, 200)
    expect(vec.inDeadzone).toBe(true)
    expect(vec.moveX).toBe(0)
    expect(vec.moveY).toBe(0)
    expect(vec.throttle).toBe(0)
  })

  it('applies the shared ease-in curve and clamps travel to the outer ring', () => {
    const midDist = (JOYSTICK_DEADZONE_RADIUS_PX + JOYSTICK_OUTER_RADIUS_PX) / 2
    const mid = computeJoystickVector(100, 100, 100 + midDist, 100)
    const expectedMidThrottle = Math.pow(0.5, STEER_EASE_EXPONENT) * STEER_SPEED_SCALE_MAX
    expect(mid.inDeadzone).toBe(false)
    expect(mid.throttle).toBeCloseTo(expectedMidThrottle, 4)
    expect(mid.moveX).toBeCloseTo(expectedMidThrottle, 4)
    expect(mid.moveY).toBeCloseTo(0, 4)

    const far = computeJoystickVector(100, 100, 100 + 300, 100 + 400)
    expect(far.throttle).toBeCloseTo(STEER_SPEED_SCALE_MAX, 4)
    expect(Math.hypot(far.clampedDx, far.clampedDy)).toBeCloseTo(JOYSTICK_OUTER_RADIUS_PX, 4)
  })

  it('steers continuously without a 4-second auto-stop and clears immediately on release', () => {
    const sim = createSim()
    const input = createInputState()
    const vec = computeJoystickVector(0, 0, JOYSTICK_OUTER_RADIUS_PX, 0)
    input.touchJoystickActive = true
    input.touchMoveX = vec.moveX
    input.touchMoveY = vec.moveY

    const steps = Math.ceil((POINTER_AUTO_STOP_SEC + 0.5) / 0.05)
    for (let i = 0; i < steps; i++) {
      stepSimulation(sim, input, 0.05)
    }

    expect(sim.player.vx).toBeGreaterThan(80)
    expect(sim.player.facingX).toBe(1)

    // Releasing the finger stops target velocity immediately and decelerates to rest.
    input.touchJoystickActive = false
    input.touchMoveX = 0
    input.touchMoveY = 0
    for (let i = 0; i < 30; i++) {
      stepSimulation(sim, input, 0.05)
    }
    expect(Math.abs(sim.player.vx)).toBeLessThan(2)
  })

  it('ignores the overworld ghost joystick inside the crystal cave', () => {
    const sim = createSim()
    sim.story.location = 'cave'
    sim.player.x = 0
    sim.player.y = 0
    const input = createInputState()
    input.touchJoystickActive = true
    input.touchMoveX = STEER_SPEED_SCALE_MAX
    input.touchMoveY = 0

    for (let i = 0; i < 10; i++) {
      stepSimulation(sim, input, 0.016)
    }

    expect(sim.player.x).toBeCloseTo(0, 4)
  })
})

describe('cave D-pad and touch hitboxes', () => {
  it('keeps quick taps pulsing for at least 120ms and stops cleanly afterward', () => {
    const dpad = createCaveDpadState()
    expect(pressDpadPointer(dpad, 1, 'ArrowUp')).toBe('ArrowUp')
    expect(releaseDpadPointer(dpad, 1)).toBe('ArrowUp')

    expect(stepCaveDpad(dpad, DPAD_MIN_PULSE_SEC * 0.5)).toBe('ArrowUp')
    expect(stepCaveDpad(dpad, DPAD_MIN_PULSE_SEC * 0.6)).toBeNull()
  })

  it('tracks multi-touch pointers and moves the hero along the pressed axis in the cave', () => {
    const dpad = createCaveDpadState()
    pressDpadPointer(dpad, 1, 'ArrowLeft')
    pressDpadPointer(dpad, 2, 'ArrowUp')
    expect(releaseDpadPointer(dpad, 2)).toBe('ArrowLeft')
    expect(stepCaveDpad(dpad, 0.25)).toBe('ArrowLeft')

    const sim = createSim()
    sim.story.location = 'cave'
    sim.player.x = 0
    sim.player.y = 0
    const input = createInputState()
    input.touchDpadDir = dpad.activeDir
    for (let i = 0; i < 8; i++) {
      stepSimulation(sim, input, 0.016)
    }
    expect(sim.player.x).toBeLessThan(-5)
    expect(Math.abs(sim.player.y)).toBeLessThan(0.5)
  })

  it('places attack, mount, and cave D-pad hitboxes accurately inside phone bounds', () => {
    const layout = computeTouchControlsLayout(375, 667, { bottom: 20, left: 0, right: 0, top: 0 })
    expect(hitTestCircle(layout.attack.cx, layout.attack.cy, layout.attack)).toBe(true)
    expect(hitTestCircle(layout.mount.cx, layout.mount.cy, layout.mount)).toBe(true)
    expect(layout.mount.cx).toBeLessThan(layout.attack.cx)

    for (const btn of layout.dpad) {
      expect(hitTestDpad(btn.x + btn.size / 2, btn.y + btn.size / 2, layout.dpad)).toBe(btn.dir)
    }

    const narrowCave = computeTouchControlsLayout(
      320,
      568,
      { bottom: 0, left: 0, right: 0, top: 0 },
      true
    )
    expect(narrowCave.attack.cy).toBeLessThan(layout.attack.cy)

    const landscapeCave = computeTouchControlsLayout(
      844,
      390,
      { bottom: 0, left: 0, right: 0, top: 0 },
      true
    )
    expect(landscapeCave.dpadCard.x).toBeGreaterThan(844 / 2)
  })
})
