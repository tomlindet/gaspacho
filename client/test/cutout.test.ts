// Unit tests for pure client-side paper cutout utilities (Track D).
import { describe, expect, it } from 'vitest'

import {
  applyStickerBorder,
  computeScaledDimensions,
  computeTrimBounds,
  eraseConnectedRegion,
  interpolatePaperColor,
  removePaperBackground,
  rotateCutoutEdits,
  rotateNormalizedCrop,
  runCutoutPipeline,
  runCutoutPipelineWithEdits,
  sampleCornerPaperColors,
  STICKER_BORDER_COLOR_DEFAULT,
  STICKER_BORDER_PX_DEFAULT
} from '../src/scan/cutout.ts'

function createBuffer(w: number, h: number, r: number, g: number, b: number, a = 255) {
  const rgba = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h; i++) {
    const offset = i * 4
    rgba[offset] = r
    rgba[offset + 1] = g
    rgba[offset + 2] = b
    rgba[offset + 3] = a
  }
  return rgba
}

function setPixel(
  rgba: Uint8ClampedArray,
  w: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  a = 255
): void {
  const offset = (y * w + x) * 4
  rgba[offset] = r
  rgba[offset + 1] = g
  rgba[offset + 2] = b
  rgba[offset + 3] = a
}

function getPixel(rgba: Uint8ClampedArray, w: number, x: number, y: number) {
  const offset = (y * w + x) * 4
  return {
    a: rgba[offset + 3] ?? 0,
    b: rgba[offset + 2] ?? 0,
    g: rgba[offset + 1] ?? 0,
    r: rgba[offset] ?? 0
  }
}

describe('corner paper sampling and interpolation', () => {
  it('interpolates a smooth shadow gradient across the four corners', () => {
    const w = 10
    const h = 10
    const rgba = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // Bright top-left (250) sloping to shadowed bottom-right (170).
        const shade = Math.round(250 - (x / (w - 1)) * 40 - (y / (h - 1)) * 40)
        setPixel(rgba, w, x, y, shade, shade - 2, shade - 6)
      }
    }

    const corners = sampleCornerPaperColors(rgba, w, h, 2)
    const center = interpolatePaperColor(corners, 4.5, 4.5, w, h)
    expect(center.r).toBeGreaterThan(205)
    expect(center.r).toBeLessThan(215)
    expect(center.g).toBeLessThan(center.r)
    expect(center.b).toBeLessThan(center.g)
  })
})

describe('removePaperBackground', () => {
  it('removes shadowed exterior paper while keeping an enclosed white interior intact', () => {
    const w = 20
    const h = 20
    const rgba = new Uint8ClampedArray(w * h * 4)

    // Strong lighting gradient: bright (250) at top-left to shaded (170) at bottom-right.
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const shade = Math.round(250 - (x / (w - 1)) * 45 - (y / (h - 1)) * 35)
        setPixel(rgba, w, x, y, shade, shade, shade)
      }
    }

    // Draw a closed black rectangular outline from (5,5) to (14,14).
    for (let x = 5; x <= 14; x++) {
      setPixel(rgba, w, x, 5, 20, 20, 20)
      setPixel(rgba, w, x, 14, 20, 20, 20)
    }
    for (let y = 5; y <= 14; y++) {
      setPixel(rgba, w, 5, y, 20, 20, 20)
      setPixel(rgba, w, 14, y, 20, 20, 20)
    }

    // Fill enclosed interior with pure white (e.g. ghost body or eyeball).
    for (let y = 6; y <= 13; y++) {
      for (let x = 6; x <= 13; x++) {
        setPixel(rgba, w, x, y, 255, 255, 255)
      }
    }

    const result = removePaperBackground(rgba, w, h, 35)

    // Exterior corners (both bright and shadowed) are transparent.
    expect(getPixel(result, w, 0, 0).a).toBe(0)
    expect(getPixel(result, w, 19, 19).a).toBe(0)
    expect(getPixel(result, w, 2, 17).a).toBe(0)
    expect(getPixel(result, w, 17, 2).a).toBe(0)

    // Outline and enclosed white center remain fully opaque.
    expect(getPixel(result, w, 5, 5).a).toBe(255)
    expect(getPixel(result, w, 14, 14).a).toBe(255)
    expect(getPixel(result, w, 9, 9).a).toBe(255)
    expect(getPixel(result, w, 10, 10).a).toBe(255)
  })
})

describe('eraseConnectedRegion', () => {
  it('punches out a trapped white gap without crossing a dark outline', () => {
    const w = 12
    const h = 12
    const rgba = createBuffer(w, h, 250, 250, 250)

    // Closed dark box from (3,3) to (8,8).
    for (let i = 3; i <= 8; i++) {
      setPixel(rgba, w, i, 3, 15, 15, 15)
      setPixel(rgba, w, i, 8, 15, 15, 15)
      setPixel(rgba, w, 3, i, 15, 15, 15)
      setPixel(rgba, w, 8, i, 15, 15, 15)
    }

    const result = eraseConnectedRegion(rgba, w, h, 5, 5, 30)

    // Inner trapped gap is now transparent.
    expect(getPixel(result, w, 4, 4).a).toBe(0)
    expect(getPixel(result, w, 5, 5).a).toBe(0)
    expect(getPixel(result, w, 7, 7).a).toBe(0)

    // Dark outline and exterior remain untouched.
    expect(getPixel(result, w, 3, 5).a).toBe(255)
    expect(getPixel(result, w, 1, 1).a).toBe(255)
  })

  it('safely ignores out-of-bounds or already-transparent start coordinates', () => {
    const rgba = createBuffer(4, 4, 255, 255, 255)
    setPixel(rgba, 4, 1, 1, 255, 255, 255, 0)

    expect(eraseConnectedRegion(rgba, 4, 4, -1, 0, 30)).toEqual(rgba)
    expect(eraseConnectedRegion(rgba, 4, 4, 1, 1, 30)).toEqual(rgba)
  })
})

describe('applyStickerBorder', () => {
  it('expands opaque pixels with a rounded off-white halo of the requested radius', () => {
    const w = 11
    const h = 11
    const rgba = createBuffer(w, h, 0, 0, 0, 0)
    setPixel(rgba, w, 5, 5, 200, 40, 30, 255)

    const result = applyStickerBorder(rgba, w, h, 3)

    // Original center pixel keeps its color.
    expect(getPixel(result, w, 5, 5)).toEqual({ a: 255, b: 30, g: 40, r: 200 })

    // Axial pixel at distance 3 receives the off-white sticker rim.
    expect(getPixel(result, w, 8, 5)).toEqual({
      a: 255,
      b: STICKER_BORDER_COLOR_DEFAULT.b,
      g: STICKER_BORDER_COLOR_DEFAULT.g,
      r: STICKER_BORDER_COLOR_DEFAULT.r
    })

    // Diagonal corner (8, 8) has distance sqrt(18) > 3 so stays transparent.
    expect(getPixel(result, w, 8, 8).a).toBe(0)
  })

  it('returns an unchanged copy when borderPx is 0', () => {
    const rgba = createBuffer(5, 5, 0, 0, 0, 0)
    setPixel(rgba, 5, 2, 2, 10, 20, 30, 255)
    expect(applyStickerBorder(rgba, 5, 5, 0)).toEqual(rgba)
  })

  it('uses a wider default paper sticker rim around opaque silhouettes', () => {
    expect(STICKER_BORDER_PX_DEFAULT).toBeGreaterThanOrEqual(6)
    const size = 21
    const center = 10
    const rgba = createBuffer(size, size, 0, 0, 0, 0)
    setPixel(rgba, size, center, center, 200, 40, 30, 255)

    const result = applyStickerBorder(rgba, size, size, STICKER_BORDER_PX_DEFAULT)
    expect(getPixel(result, size, center + STICKER_BORDER_PX_DEFAULT, center).a).toBe(255)
    expect(getPixel(result, size, center + STICKER_BORDER_PX_DEFAULT + 1, center).a).toBe(0)
  })
})

describe('runCutoutPipeline', () => {
  it('removes background, applies inner tap-to-erase, then adds sticker rim', () => {
    const w = 16
    const h = 16
    const rgba = createBuffer(w, h, 248, 248, 248)

    for (let i = 4; i <= 11; i++) {
      setPixel(rgba, w, i, 4, 20, 20, 20)
      setPixel(rgba, w, i, 11, 20, 20, 20)
      setPixel(rgba, w, 4, i, 20, 20, 20)
      setPixel(rgba, w, 11, i, 20, 20, 20)
    }

    const result = runCutoutPipeline(rgba, w, h, { stickerBorderPx: 1, tolerance: 30 }, [
      { tolerance: 30, x: 7, y: 7 }
    ])

    // Deep exterior and deep interior remain transparent.
    expect(getPixel(result, w, 0, 0).a).toBe(0)
    expect(getPixel(result, w, 7, 7).a).toBe(0)

    // Both outer border (3, 7) and inner gap border (5, 7) get the sticker rim.
    expect(getPixel(result, w, 3, 7).a).toBe(255)
    expect(getPixel(result, w, 5, 7).a).toBe(255)
    expect(getPixel(result, w, 3, 7).r).toBe(STICKER_BORDER_COLOR_DEFAULT.r)
  })

  it('supports paint-in (restoring emptied belly), paint-out, and color-pen finger edits', () => {
    const w = 16
    const h = 16
    // White paper with an UNCLOSED character outline (gap on right side), so flood-fill empties
    // the white belly inside (7, 7).
    const source = createBuffer(w, h, 248, 248, 248)
    for (let i = 4; i <= 11; i++) {
      setPixel(source, w, i, 4, 20, 20, 20)
      setPixel(source, w, i, 11, 20, 20, 20)
      setPixel(source, w, 4, i, 20, 20, 20)
      if (i !== 7 && i !== 8) {
        setPixel(source, w, 11, i, 20, 20, 20)
      }
    }

    // Without paint-in, the unclosed stomach is emptied by border flood-fill.
    const rawCut = removePaperBackground(source, w, h, 30)
    expect(getPixel(rawCut, w, 7, 7).a).toBe(0)

    // With paint-in over the belly, paint-out on a corner, and a red color-pen dot,
    // the stomach is restored from original RGB, erased pixels stay transparent, and pen paints RGB.
    const edited = runCutoutPipelineWithEdits(source, w, h, { stickerBorderPx: 0, tolerance: 30 }, [
      { kind: 'paint-in', points: [{ x: 7, y: 7 }], radiusPx: 2 },
      { kind: 'paint-out', points: [{ x: 4, y: 4 }], radiusPx: 1 },
      {
        color: { b: 40, g: 50, r: 220 },
        kind: 'color-pen',
        points: [
          { x: 11, y: 7 },
          { x: 11, y: 8 }
        ],
        radiusPx: 1
      }
    ])

    // Restored belly keeps original paper white from source.
    expect(getPixel(edited, w, 7, 7)).toEqual({ a: 255, b: 248, g: 248, r: 248 })
    // Painted-out top-left outline pixel is now transparent.
    expect(getPixel(edited, w, 4, 4).a).toBe(0)
    // Red pen closed the gap on the right side.
    expect(getPixel(edited, w, 11, 7)).toEqual({ a: 255, b: 40, g: 50, r: 220 })
    expect(getPixel(edited, w, 11, 8)).toEqual({ a: 255, b: 40, g: 50, r: 220 })
  })
})

describe('computeTrimBounds', () => {
  it('tightly trims transparent margins around opaque pixels', () => {
    const w = 4
    const h = 4
    const rgba = new Uint8ClampedArray(w * h * 4)
    rgba[(1 * w + 1) * 4 + 3] = 255
    rgba[(2 * w + 2) * 4 + 3] = 255

    expect(computeTrimBounds(rgba, w, h)).toEqual({ h: 2, w: 2, x: 1, y: 1 })
  })

  it('expands bounds by paddingPx clamped to image dimensions', () => {
    const w = 6
    const h = 6
    const rgba = new Uint8ClampedArray(w * h * 4)
    setPixel(rgba, w, 1, 2, 10, 10, 10, 255)
    setPixel(rgba, w, 4, 3, 10, 10, 10, 255)

    expect(computeTrimBounds(rgba, w, h, 2)).toEqual({ h: 6, w: 6, x: 0, y: 0 })
    expect(computeTrimBounds(rgba, w, h, 1)).toEqual({ h: 4, w: 6, x: 0, y: 1 })
  })

  it('returns full bounds when image is completely transparent', () => {
    const rgba = new Uint8ClampedArray(3 * 3 * 4)
    expect(computeTrimBounds(rgba, 3, 3)).toEqual({ h: 3, w: 3, x: 0, y: 0 })
  })
})

describe('computeScaledDimensions', () => {
  it('downscales wide and tall images preserving aspect ratio', () => {
    expect(computeScaledDimensions(1024, 512, 512)).toEqual({ h: 256, w: 512 })
    expect(computeScaledDimensions(400, 1000, 512)).toEqual({ h: 512, w: 205 })
  })

  it('leaves images already within maxDimPx unchanged', () => {
    expect(computeScaledDimensions(240, 180, 512)).toEqual({ h: 180, w: 240 })
  })
})

describe('rotation geometry helpers', () => {
  it('rotates normalized crop rectangles 90° CW and CCW and returns to origin after opposite turns', () => {
    const start = { h: 0.3, w: 0.2, x: 0.1, y: 0.2 }
    const cw = rotateNormalizedCrop(start, 'cw')
    expect(cw.x).toBeCloseTo(0.5)
    expect(cw.y).toBeCloseTo(0.1)
    expect(cw.w).toBeCloseTo(0.3)
    expect(cw.h).toBeCloseTo(0.2)

    const back = rotateNormalizedCrop(cw, 'ccw')
    expect(back.x).toBeCloseTo(start.x)
    expect(back.y).toBeCloseTo(start.y)
    expect(back.w).toBeCloseTo(start.w)
    expect(back.h).toBeCloseTo(start.h)
  })

  it('transforms magic-erase and brush stroke coordinates cleanly across 90° rotations', () => {
    const edits = [
      { kind: 'magic-erase' as const, tolerance: 30, x: 10, y: 20 },
      {
        color: { b: 10, g: 20, r: 30 },
        kind: 'color-pen' as const,
        points: [{ x: 10, y: 20 }],
        radiusPx: 8
      }
    ]
    const cw = rotateCutoutEdits(edits, 100, 200, 'cw')
    expect(cw[0]).toEqual({ kind: 'magic-erase', tolerance: 30, x: 180, y: 10 })
    expect(cw[1]).toEqual({
      color: { b: 10, g: 20, r: 30 },
      kind: 'color-pen',
      points: [{ x: 180, y: 10 }],
      radiusPx: 8
    })

    // Rotating back CCW on the swapped (200x100) dimensions restores original coordinates.
    const back = rotateCutoutEdits(cw, 200, 100, 'ccw')
    expect(back).toEqual(edits)
  })
})
