// Unit tests for deterministic orthogonal geode cave platform & purple goo boundary checks.
import { describe, expect, it } from 'vitest'

import {
  buildCavePath,
  CAVE_CRYSTAL_X,
  CAVE_CRYSTAL_Y,
  CAVE_EXIT_X,
  CAVE_EXIT_Y,
  CAVE_RESPAWN_Y,
  getGeodeWallPoint,
  isPointOnCavePlatform
} from '../src/game/simulation.ts'

describe('geode cave platform generation & goo detection', () => {
  it('generates a deterministic strictly orthogonal (90° turns only) path with a straight start runway', () => {
    const pathA = buildCavePath(12345)
    const pathB = buildCavePath(12345)
    const pathC = buildCavePath(99999)

    expect(pathA).toEqual(pathB)
    expect(pathA).not.toEqual(pathC)
    expect(pathA.length).toBeGreaterThanOrEqual(6)

    // Every segment must be strictly horizontal or vertical (90° keyboard-friendly turns only).
    for (let i = 0; i < pathA.length - 1; i++) {
      const a = pathA[i]
      const b = pathA[i + 1]
      expect(a && b && (a.x === b.x || a.y === b.y)).toBe(true)
    }

    // First segment is always a straight vertical runway up from the entry/exit pad.
    expect(pathA[0]?.x).toBe(CAVE_EXIT_X)
    expect(pathA[1]?.x).toBe(CAVE_EXIT_X)
    expect((pathA[1]?.y ?? 0) < CAVE_RESPAWN_Y).toBe(true)

    // Every waypoint stays comfortably inside the horizontal potato geode walls.
    for (const pt of pathA) {
      const angle = Math.atan2(pt.y, pt.x)
      const wall = getGeodeWallPoint(angle, 0.92)
      expect(Math.hypot(pt.x, pt.y)).toBeLessThan(Math.hypot(wall.x, wall.y))
    }
  })

  it('keeps respawn safely away from exit, prevents straight-line bypasses, and detects goo', () => {
    for (const seed of [1, 42, 777, 12345]) {
      const path = buildCavePath(seed)

      // Respawn point is safely on the straight runway AND well outside the 42px exit trigger.
      expect(Math.hypot(0, CAVE_RESPAWN_Y - CAVE_EXIT_Y)).toBeGreaterThan(60)
      expect(isPointOnCavePlatform(CAVE_EXIT_X, CAVE_RESPAWN_Y, path)).toBe(true)
      expect(isPointOnCavePlatform(CAVE_EXIT_X, CAVE_RESPAWN_Y - 36, path)).toBe(true)
      expect(isPointOnCavePlatform(CAVE_CRYSTAL_X, CAVE_CRYSTAL_Y, path)).toBe(true)

      // Walking straight up x=0 from start to crystal must cross open purple goo (no full bypass!).
      let sawGooOnCenterline = false
      for (let y = CAVE_RESPAWN_Y; y >= CAVE_CRYSTAL_Y; y -= 8) {
        if (!isPointOnCavePlatform(0, y, path)) {
          sawGooOnCenterline = true
          break
        }
      }
      expect(sawGooOnCenterline).toBe(true)

      // Stepping clearly out into the purple goo triggers a fall.
      expect(isPointOnCavePlatform(220, 210, path)).toBe(false)
      expect(isPointOnCavePlatform(-220, 210, path)).toBe(false)
    }
  })
})
