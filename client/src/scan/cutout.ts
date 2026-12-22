// Pure browser-side paper cutout algorithms (Track D): corner paper estimation, bilinear shadow
// compensation, border-seeded flood-fill, tap-to-erase, hand-cut sticker border, and auto-trim.
// Kept strictly DOM-free so unit tests run directly in Node.

export type RgbColor = {
  r: number
  g: number
  b: number
}

export type CornerPaperSamples = {
  topLeft: RgbColor
  topRight: RgbColor
  bottomLeft: RgbColor
  bottomRight: RgbColor
}

export type CutoutOptions = {
  tolerance: number
  stickerBorderPx: number
}

export type ErasePoint = {
  x: number
  y: number
  tolerance: number
}

export type TrimBounds = {
  x: number
  y: number
  w: number
  h: number
}

export type ScaledDimensions = {
  w: number
  h: number
}

export type RotationDirection = 'ccw' | 'cw'

export type NormalizedCropRect = {
  x: number
  y: number
  w: number
  h: number
}

export const STICKER_BORDER_COLOR_DEFAULT: RgbColor = { b: 232, g: 245, r: 250 } // #faf5e8
export const TOLERANCE_MIN = 0
export const TOLERANCE_MAX = 150
export const TOLERANCE_DEFAULT = 52
export const STICKER_BORDER_PX_DEFAULT = 7

const CORNER_PATCH_FRACTION = 0.08
const CORNER_PATCH_MIN_PX = 2
const CORNER_PATCH_MAX_PX = 24
const ALPHA_OPAQUE_THRESHOLD = 10

/**
 * Samples expected paper color in each of the four image corners.
 * Uses the brighter half of each patch so a stray dark mark or desk edge
 * touching a corner does not skew the estimated paper tone.
 */
export function sampleCornerPaperColors(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  patchSizePx?: number
): CornerPaperSamples {
  const autoPatch = Math.round(Math.min(width, height) * CORNER_PATCH_FRACTION)
  const rawSize = patchSizePx ?? autoPatch
  const size = Math.max(
    1,
    Math.min(Math.max(CORNER_PATCH_MIN_PX, Math.min(CORNER_PATCH_MAX_PX, rawSize)), width, height)
  )

  return {
    bottomLeft: sampleCornerPatch(rgba, width, 0, height - size, size, size),
    bottomRight: sampleCornerPatch(rgba, width, width - size, height - size, size, size),
    topLeft: sampleCornerPatch(rgba, width, 0, 0, size, size),
    topRight: sampleCornerPatch(rgba, width, width - size, 0, size, size)
  }
}

/**
 * Bilinearly interpolates the expected paper RGB at pixel (x, y) from corner samples
 * to compensate for warm or shadowed phone lighting gradients across the page.
 */
export function interpolatePaperColor(
  corners: CornerPaperSamples,
  x: number,
  y: number,
  width: number,
  height: number
): RgbColor {
  const u = width > 1 ? clamp01(x / (width - 1)) : 0
  const v = height > 1 ? clamp01(y / (height - 1)) : 0

  const topR = lerp(corners.topLeft.r, corners.topRight.r, u)
  const topG = lerp(corners.topLeft.g, corners.topRight.g, u)
  const topB = lerp(corners.topLeft.b, corners.topRight.b, u)

  const bottomR = lerp(corners.bottomLeft.r, corners.bottomRight.r, u)
  const bottomG = lerp(corners.bottomLeft.g, corners.bottomRight.g, u)
  const bottomB = lerp(corners.bottomLeft.b, corners.bottomRight.b, u)

  return {
    b: lerp(topB, bottomB, v),
    g: lerp(topG, bottomG, v),
    r: lerp(topR, bottomR, v)
  }
}

/**
 * Removes exterior paper pixels connected to the image border using a 4-connected BFS.
 * Keeps interior light/white regions (eyes, clouds, ghosts) intact behind closed outlines.
 */
export function removePaperBackground(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  tolerance: number
): Uint8ClampedArray {
  const output = new Uint8ClampedArray(rgba)
  if (width <= 0 || height <= 0) {
    return output
  }

  const clampedTolerance = Math.max(TOLERANCE_MIN, Math.min(TOLERANCE_MAX, tolerance))
  const toleranceSq = clampedTolerance * clampedTolerance
  const corners = sampleCornerPaperColors(output, width, height)
  const totalPixels = width * height
  const visited = new Uint8Array(totalPixels)
  const queue = new Int32Array(totalPixels)
  let head = 0
  let tail = 0

  const trySeed = (x: number, y: number): void => {
    const pixelIndex = y * width + x
    if (visited[pixelIndex] === 1) {
      return
    }
    visited[pixelIndex] = 1
    if (matchesLocalPaper(output, pixelIndex, x, y, width, height, corners, toleranceSq)) {
      queue[tail] = pixelIndex
      tail += 1
    }
  }

  for (let x = 0; x < width; x++) {
    trySeed(x, 0)
    if (height > 1) {
      trySeed(x, height - 1)
    }
  }
  for (let y = 1; y < height - 1; y++) {
    trySeed(0, y)
    if (width > 1) {
      trySeed(width - 1, y)
    }
  }

  while (head < tail) {
    const currentIndex = queue[head] ?? 0
    head += 1
    output[currentIndex * 4 + 3] = 0

    const x = currentIndex % width
    const y = (currentIndex - x) / width

    if (x > 0) {
      const neighbor = currentIndex - 1
      if (
        visited[neighbor] === 0 &&
        matchesLocalPaper(output, neighbor, x - 1, y, width, height, corners, toleranceSq)
      ) {
        visited[neighbor] = 1
        queue[tail] = neighbor
        tail += 1
      }
    }
    if (x < width - 1) {
      const neighbor = currentIndex + 1
      if (
        visited[neighbor] === 0 &&
        matchesLocalPaper(output, neighbor, x + 1, y, width, height, corners, toleranceSq)
      ) {
        visited[neighbor] = 1
        queue[tail] = neighbor
        tail += 1
      }
    }
    if (y > 0) {
      const neighbor = currentIndex - width
      if (
        visited[neighbor] === 0 &&
        matchesLocalPaper(output, neighbor, x, y - 1, width, height, corners, toleranceSq)
      ) {
        visited[neighbor] = 1
        queue[tail] = neighbor
        tail += 1
      }
    }
    if (y < height - 1) {
      const neighbor = currentIndex + width
      if (
        visited[neighbor] === 0 &&
        matchesLocalPaper(output, neighbor, x, y + 1, width, height, corners, toleranceSq)
      ) {
        visited[neighbor] = 1
        queue[tail] = neighbor
        tail += 1
      }
    }
  }

  return output
}

/**
 * Flood-fills a connected region starting at (startX, startY) to transparent,
 * matching pixels within tolerance of the tapped pixel's RGB color.
 */
export function eraseConnectedRegion(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  startX: number,
  startY: number,
  tolerance: number
): Uint8ClampedArray {
  const output = new Uint8ClampedArray(rgba)
  const sx = Math.floor(startX)
  const sy = Math.floor(startY)
  if (sx < 0 || sy < 0 || sx >= width || sy >= height) {
    return output
  }

  const startIndex = sy * width + sx
  const startOffset = startIndex * 4
  if ((output[startOffset + 3] ?? 0) === 0) {
    return output
  }

  const seedR = output[startOffset] ?? 0
  const seedG = output[startOffset + 1] ?? 0
  const seedB = output[startOffset + 2] ?? 0
  const clampedTolerance = Math.max(TOLERANCE_MIN, Math.min(TOLERANCE_MAX, tolerance))
  const toleranceSq = clampedTolerance * clampedTolerance

  const totalPixels = width * height
  const visited = new Uint8Array(totalPixels)
  const queue = new Int32Array(totalPixels)
  let head = 0
  let tail = 0

  visited[startIndex] = 1
  queue[tail] = startIndex
  tail += 1

  while (head < tail) {
    const currentIndex = queue[head] ?? 0
    head += 1
    output[currentIndex * 4 + 3] = 0

    const x = currentIndex % width
    const y = (currentIndex - x) / width

    if (x > 0) {
      const neighbor = currentIndex - 1
      if (
        visited[neighbor] === 0 &&
        matchesColor(output, neighbor, seedR, seedG, seedB, toleranceSq)
      ) {
        visited[neighbor] = 1
        queue[tail] = neighbor
        tail += 1
      }
    }
    if (x < width - 1) {
      const neighbor = currentIndex + 1
      if (
        visited[neighbor] === 0 &&
        matchesColor(output, neighbor, seedR, seedG, seedB, toleranceSq)
      ) {
        visited[neighbor] = 1
        queue[tail] = neighbor
        tail += 1
      }
    }
    if (y > 0) {
      const neighbor = currentIndex - width
      if (
        visited[neighbor] === 0 &&
        matchesColor(output, neighbor, seedR, seedG, seedB, toleranceSq)
      ) {
        visited[neighbor] = 1
        queue[tail] = neighbor
        tail += 1
      }
    }
    if (y < height - 1) {
      const neighbor = currentIndex + width
      if (
        visited[neighbor] === 0 &&
        matchesColor(output, neighbor, seedR, seedG, seedB, toleranceSq)
      ) {
        visited[neighbor] = 1
        queue[tail] = neighbor
        tail += 1
      }
    }
  }

  return output
}

/**
 * Dilates the opaque alpha mask by borderPx using a circular disk kernel and fills
 * newly added pixels with warm paper off-white (#faf5e8) for a hand-cut sticker look.
 */
export function applyStickerBorder(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  borderPx: number,
  color: RgbColor = STICKER_BORDER_COLOR_DEFAULT
): Uint8ClampedArray {
  const output = new Uint8ClampedArray(rgba)
  const radius = Math.floor(borderPx)
  if (radius <= 0 || width <= 0 || height <= 0) {
    return output
  }

  const radiusSq = radius * radius
  const inf = radius + 1
  const horizDist = new Uint16Array(width * height)

  // Precompute horizontal distance to nearest opaque pixel per row so vertical checks stay O(r).
  for (let y = 0; y < height; y++) {
    const rowStart = y * width
    let dist = inf
    for (let x = 0; x < width; x++) {
      if ((rgba[(rowStart + x) * 4 + 3] ?? 0) > ALPHA_OPAQUE_THRESHOLD) {
        dist = 0
      } else if (dist < inf) {
        dist += 1
      }
      horizDist[rowStart + x] = dist
    }
    dist = inf
    for (let x = width - 1; x >= 0; x--) {
      const idx = rowStart + x
      const cur = horizDist[idx] ?? inf
      if (cur === 0) {
        dist = 0
      } else {
        if (dist < inf) dist += 1
        if (dist < cur) horizDist[idx] = dist
      }
    }
  }

  for (let y = 0; y < height; y++) {
    const minNy = Math.max(0, y - radius)
    const maxNy = Math.min(height - 1, y + radius)
    const rowStart = y * width
    for (let x = 0; x < width; x++) {
      const offset = (rowStart + x) * 4
      if ((rgba[offset + 3] ?? 0) > ALPHA_OPAQUE_THRESHOLD) {
        continue
      }

      let hasOpaqueNeighbor = false
      for (let ny = minNy; ny <= maxNy; ny++) {
        const dx = horizDist[ny * width + x] ?? inf
        if (dx > radius) continue
        const dy = ny - y
        if (dx * dx + dy * dy <= radiusSq) {
          hasOpaqueNeighbor = true
          break
        }
      }

      if (hasOpaqueNeighbor) {
        output[offset] = color.r
        output[offset + 1] = color.g
        output[offset + 2] = color.b
        output[offset + 3] = 255
      }
    }
  }

  return output
}

export type StrokePoint = {
  x: number
  y: number
}

export type CutoutEdit =
  | {
      kind: 'magic-erase'
      x: number
      y: number
      tolerance: number
    }
  | {
      kind: 'paint-out'
      points: StrokePoint[]
      radiusPx: number
    }
  | {
      kind: 'paint-in'
      points: StrokePoint[]
      radiusPx: number
    }
  | {
      kind: 'color-pen'
      points: StrokePoint[]
      radiusPx: number
      color: RgbColor
    }

/**
 * Applies a single circular brush stroke (paint-out, paint-in from source photo, or solid color pen)
 * in place on `target` along the connected polyline `points`.
 */
export function applyBrushStrokeInPlace(
  target: Uint8ClampedArray,
  source: Uint8ClampedArray,
  width: number,
  height: number,
  edit: Extract<CutoutEdit, { points: StrokePoint[] }>
): void {
  if (edit.points.length === 0 || width <= 0 || height <= 0) {
    return
  }
  const radius = Math.max(1, Math.round(edit.radiusPx))
  const radiusSq = radius * radius

  const stampDisk = (cx: number, cy: number): void => {
    const ix = Math.round(cx)
    const iy = Math.round(cy)
    const minX = Math.max(0, ix - radius)
    const maxX = Math.min(width - 1, ix + radius)
    const minY = Math.max(0, iy - radius)
    const maxY = Math.min(height - 1, iy + radius)

    for (let y = minY; y <= maxY; y++) {
      const dy = y - iy
      const dySq = dy * dy
      for (let x = minX; x <= maxX; x++) {
        const dx = x - ix
        if (dx * dx + dySq > radiusSq) {
          continue
        }
        const offset = (y * width + x) * 4
        switch (edit.kind) {
          case 'paint-out':
            target[offset + 3] = 0
            break
          case 'paint-in':
            target[offset] = source[offset] ?? 255
            target[offset + 1] = source[offset + 1] ?? 255
            target[offset + 2] = source[offset + 2] ?? 255
            target[offset + 3] = 255
            break
          case 'color-pen':
            target[offset] = edit.color.r
            target[offset + 1] = edit.color.g
            target[offset + 2] = edit.color.b
            target[offset + 3] = 255
            break
        }
      }
    }
  }

  const first = edit.points[0]
  if (!first) return
  stampDisk(first.x, first.y)

  // Interpolate smoothly between consecutive touch points so fast finger drags leave solid lines.
  const stepPx = Math.max(1, radius * 0.4)
  for (let i = 1; i < edit.points.length; i++) {
    const prev = edit.points[i - 1]
    const next = edit.points[i]
    if (!prev || !next) continue
    const dist = Math.hypot(next.x - prev.x, next.y - prev.y)
    const steps = Math.max(1, Math.ceil(dist / stepPx))
    for (let s = 1; s <= steps; s++) {
      const t = s / steps
      stampDisk(prev.x + (next.x - prev.x) * t, prev.y + (next.y - prev.y) * t)
    }
  }
}

/**
 * Applies ordered finger edits (magic-erase, paint-out, paint-in, color-pen) on top of a
 * precomputed base cutout buffer so interactive painting avoids rerunning border flood-fill.
 */
export function applyCutoutEdits(
  baseCutout: Uint8ClampedArray,
  sourceRgba: Uint8ClampedArray,
  width: number,
  height: number,
  edits: readonly CutoutEdit[]
): Uint8ClampedArray {
  let result: Uint8ClampedArray = new Uint8ClampedArray(baseCutout)
  for (const edit of edits) {
    if (edit.kind === 'magic-erase') {
      result = eraseConnectedRegion(result, width, height, edit.x, edit.y, edit.tolerance)
    } else {
      applyBrushStrokeInPlace(result, sourceRgba, width, height, edit)
    }
  }
  return result
}

/**
 * Runs the full pure cutout pipeline with ordered finger edits: border background removal,
 * user edits (magic-erase, paint-out, paint-in from original, color-pen), and optional sticker rim.
 */
export function runCutoutPipelineWithEdits(
  sourceRgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: CutoutOptions,
  edits: readonly CutoutEdit[] = []
): Uint8ClampedArray {
  const base = removePaperBackground(sourceRgba, width, height, options.tolerance)
  const edited = applyCutoutEdits(base, sourceRgba, width, height, edits)
  if (options.stickerBorderPx > 0) {
    return applyStickerBorder(edited, width, height, options.stickerBorderPx)
  }
  return edited
}

/**
 * Runs the full pure cutout pipeline: border background removal, optional tap-to-erase
 * punch-outs, and optional hand-cut sticker border applied after interior erases so
 * inner gaps receive the paper rim too.
 */
export function runCutoutPipeline(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: CutoutOptions,
  erasePoints: readonly ErasePoint[] = []
): Uint8ClampedArray {
  return runCutoutPipelineWithEdits(
    rgba,
    width,
    height,
    options,
    erasePoints.map((point) => ({
      kind: 'magic-erase' as const,
      tolerance: point.tolerance,
      x: point.x,
      y: point.y
    }))
  )
}

/**
 * Computes the tight bounding box around opaque pixels, optionally expanded by paddingPx
 * and clamped to image dimensions. Returns full bounds when the buffer is completely empty.
 */
export function computeTrimBounds(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  paddingPx = 0
): TrimBounds {
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = rgba[(y * width + x) * 4 + 3] ?? 0
      if (alpha > 0) {
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return { h: height, w: width, x: 0, y: 0 }
  }

  const pad = Math.max(0, Math.floor(paddingPx))
  const x = Math.max(0, minX - pad)
  const y = Math.max(0, minY - pad)
  const right = Math.min(width - 1, maxX + pad)
  const bottom = Math.min(height - 1, maxY + pad)

  return { h: bottom - y + 1, w: right - x + 1, x, y }
}

/**
 * Returns true when at least one pixel in the RGBA buffer is visibly opaque.
 */
export function hasOpaquePixels(rgba: Uint8ClampedArray): boolean {
  for (let offset = 3; offset < rgba.length; offset += 4) {
    if ((rgba[offset] ?? 0) > ALPHA_OPAQUE_THRESHOLD) {
      return true
    }
  }
  return false
}

/**
 * Downscales dimensions preserving aspect ratio so neither side exceeds maxDimPx.
 * Images already within bounds are returned unchanged.
 */
export function computeScaledDimensions(
  width: number,
  height: number,
  maxDimPx: number
): ScaledDimensions {
  const safeW = Math.max(1, Math.round(width))
  const safeH = Math.max(1, Math.round(height))
  const longest = Math.max(safeW, safeH)
  if (longest <= maxDimPx) {
    return { h: safeH, w: safeW }
  }
  const scale = maxDimPx / longest
  return {
    h: Math.max(1, Math.round(safeH * scale)),
    w: Math.max(1, Math.round(safeW * scale))
  }
}

/**
 * Rotates a normalized [0, 1] crop rectangle by 90 degrees clockwise or counter-clockwise.
 */
export function rotateNormalizedCrop(
  crop: NormalizedCropRect,
  direction: RotationDirection
): NormalizedCropRect {
  if (direction === 'cw') {
    return {
      h: crop.w,
      w: crop.h,
      x: clamp01(1 - (crop.y + crop.h)),
      y: clamp01(crop.x)
    }
  }
  return {
    h: crop.w,
    w: crop.h,
    x: clamp01(crop.y),
    y: clamp01(1 - (crop.x + crop.w))
  }
}

/**
 * Transforms recorded pixel-space cutout edits when rotating a width x height buffer by 90 degrees.
 */
export function rotateCutoutEdits(
  edits: readonly CutoutEdit[],
  width: number,
  height: number,
  direction: RotationDirection
): CutoutEdit[] {
  const mapPoint = (pt: StrokePoint): StrokePoint =>
    direction === 'cw' ? { x: height - pt.y, y: pt.x } : { x: pt.y, y: width - pt.x }

  return edits.map((edit) => {
    if (edit.kind === 'magic-erase') {
      const next = mapPoint({ x: edit.x, y: edit.y })
      return {
        kind: 'magic-erase',
        tolerance: edit.tolerance,
        x: next.x,
        y: next.y
      }
    }
    if (edit.kind === 'color-pen') {
      return {
        color: edit.color,
        kind: 'color-pen',
        points: edit.points.map(mapPoint),
        radiusPx: edit.radiusPx
      }
    }
    return {
      kind: edit.kind,
      points: edit.points.map(mapPoint),
      radiusPx: edit.radiusPx
    }
  })
}

function sampleCornerPatch(
  rgba: Uint8ClampedArray,
  imageWidth: number,
  startX: number,
  startY: number,
  patchW: number,
  patchH: number
): RgbColor {
  const samples: { luma: number; r: number; g: number; b: number }[] = []

  for (let dy = 0; dy < patchH; dy++) {
    for (let dx = 0; dx < patchW; dx++) {
      const offset = ((startY + dy) * imageWidth + (startX + dx)) * 4
      const alpha = rgba[offset + 3] ?? 0
      if (alpha === 0) {
        continue
      }
      const r = rgba[offset] ?? 0
      const g = rgba[offset + 1] ?? 0
      const b = rgba[offset + 2] ?? 0
      samples.push({ b, g, luma: r * 0.299 + g * 0.587 + b * 0.114, r })
    }
  }

  if (samples.length === 0) {
    return { b: 255, g: 255, r: 255 }
  }

  samples.sort((a, b) => b.luma - a.luma)
  const keepCount = Math.max(1, Math.ceil(samples.length * 0.5))

  let sumR = 0
  let sumG = 0
  let sumB = 0
  for (let i = 0; i < keepCount; i++) {
    const sample = samples[i]
    if (!sample) {
      continue
    }
    sumR += sample.r
    sumG += sample.g
    sumB += sample.b
  }

  return {
    b: sumB / keepCount,
    g: sumG / keepCount,
    r: sumR / keepCount
  }
}

function matchesLocalPaper(
  rgba: Uint8ClampedArray,
  pixelIndex: number,
  x: number,
  y: number,
  width: number,
  height: number,
  corners: CornerPaperSamples,
  toleranceSq: number
): boolean {
  const offset = pixelIndex * 4
  if ((rgba[offset + 3] ?? 0) === 0) {
    return false
  }
  const paper = interpolatePaperColor(corners, x, y, width, height)
  const dr = (rgba[offset] ?? 0) - paper.r
  const dg = (rgba[offset + 1] ?? 0) - paper.g
  const db = (rgba[offset + 2] ?? 0) - paper.b
  return dr * dr + dg * dg + db * db <= toleranceSq
}

function matchesColor(
  rgba: Uint8ClampedArray,
  pixelIndex: number,
  targetR: number,
  targetG: number,
  targetB: number,
  toleranceSq: number
): boolean {
  const offset = pixelIndex * 4
  if ((rgba[offset + 3] ?? 0) === 0) {
    return false
  }
  const dr = (rgba[offset] ?? 0) - targetR
  const dg = (rgba[offset + 1] ?? 0) - targetG
  const db = (rgba[offset + 2] ?? 0) - targetB
  return dr * dr + dg * dg + db * db <= toleranceSq
}

function lerp(start: number, end: number, t: number): number {
  return start + (end - start) * t
}

function clamp01(value: number): number {
  if (value <= 0) return 0
  if (value >= 1) return 1
  return value
}
