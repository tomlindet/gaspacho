// Unit tests for client-side pure cutout utilities.
import { describe, expect, it } from 'vitest'

import { computeTrimBounds } from '../src/scan/cutout.ts'

describe('computeTrimBounds', () => {
  it('tightly trims transparent margins around opaque pixels', () => {
    const w = 4
    const h = 4
    const rgba = new Uint8ClampedArray(w * h * 4)
    // Mark (1, 1) and (2, 2) opaque.
    rgba[(1 * w + 1) * 4 + 3] = 255
    rgba[(2 * w + 2) * 4 + 3] = 255

    expect(computeTrimBounds(rgba, w, h)).toEqual({ h: 2, w: 2, x: 1, y: 1 })
  })

  it('returns full bounds when image is completely transparent', () => {
    const rgba = new Uint8ClampedArray(3 * 3 * 4)
    expect(computeTrimBounds(rgba, 3, 3)).toEqual({ h: 3, w: 3, x: 0, y: 0 })
  })
})
