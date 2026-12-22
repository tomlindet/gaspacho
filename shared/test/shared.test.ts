// Unit tests for shared deterministic math, chunk generation, and zod boundary schemas.
import { describe, expect, it } from 'vitest'

import {
  clampDt,
  createPlayerInputSchema,
  createPrng,
  DT_SECONDS_MAX,
  generateChunk,
  grantCoinsInputSchema,
  hashCoords,
  partitionAssetCatalog,
  rectsOverlap,
  resolveAabbOverlap
} from '../src/index.ts'

describe('prng & world-gen determinism', () => {
  it('produces identical chunks for the same worldSeed and coordinates', () => {
    const emptyCatalog = partitionAssetCatalog([])
    const first = generateChunk(42, 3, -2, emptyCatalog)
    const second = generateChunk(42, 3, -2, emptyCatalog)
    expect(first).toEqual(second)
  })

  it('produces distinct streams for distinct coordinates', () => {
    const a = createPrng(hashCoords(99, 0, 0))()
    const b = createPrng(hashCoords(99, 1, 0))()
    expect(a).not.toBe(b)
  })
})

describe('AABB geometry & dt clamping', () => {
  it('clamps huge, negative, and non-finite dt values safely', () => {
    expect(clampDt(0.016)).toBeCloseTo(0.016)
    expect(clampDt(5)).toBe(DT_SECONDS_MAX)
    expect(clampDt(-1)).toBe(0)
    expect(clampDt(Number.NaN)).toBe(0)
  })

  it('detects overlapping rectangles and returns minimum push vector', () => {
    const mover = { h: 20, w: 20, x: 15, y: 10 }
    const wall = { h: 20, w: 20, x: 30, y: 10 }
    expect(rectsOverlap(mover, wall)).toBe(true)
    expect(resolveAabbOverlap(mover, wall)).toEqual({ x: -5, y: 0 })
  })

  it('returns null when rectangles do not overlap', () => {
    const mover = { h: 20, w: 20, x: 0, y: 0 }
    const wall = { h: 20, w: 20, x: 25, y: 0 }
    expect(rectsOverlap(mover, wall)).toBe(false)
    expect(resolveAabbOverlap(mover, wall)).toBeNull()
  })
})

describe('zod boundary schemas', () => {
  it('applies safe defaults for player creation', () => {
    const parsed = createPlayerInputSchema.safeParse({ name: 'Leo' })
    expect(parsed.success).toBe(true)
    if (parsed.success) {
      expect(parsed.data.coins).toBe(0)
      expect(parsed.data.sessionMinutes).toBe(12)
    }
  })

  it('rejects out-of-range session durations and zero coin deltas', () => {
    expect(createPlayerInputSchema.safeParse({ name: 'Leo', sessionMinutes: 99 }).success).toBe(
      false
    )
    expect(grantCoinsInputSchema.safeParse({ delta: 0 }).success).toBe(false)
  })
})
