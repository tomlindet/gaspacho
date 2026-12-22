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

export const STICKER_BORDER_COLOR_DEFAULT: RgbColor = { b: 232, g: 245, r: 250 } // #faf5e8
export const TOLERANCE_MIN = 0
export const TOLERANCE_MAX = 150
export const TOLERANCE_DEFAULT = 52
export const STICKER_BORDER_PX_DEFAULT = 4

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
  const diskOffsets: [number, number][] = []
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx === 0 && dy === 0) {
        continue
      }
      if (dx * dx + dy * dy <= radiusSq) {
        diskOffsets.push([dx, dy])
      }
    }
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4
      if ((rgba[offset + 3] ?? 0) > ALPHA_OPAQUE_THRESHOLD) {
        continue
      }

      let hasOpaqueNeighbor = false
      for (const [dx, dy] of diskOffsets) {
        const nx = x + dx
        const ny = y + dy
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
          continue
        }
        if ((rgba[(ny * width + nx) * 4 + 3] ?? 0) > ALPHA_OPAQUE_THRESHOLD) {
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
  let result = removePaperBackground(rgba, width, height, options.tolerance)
  for (const point of erasePoints) {
    result = eraseConnectedRegion(result, width, height, point.x, point.y, point.tolerance)
  }
  if (options.stickerBorderPx > 0) {
    result = applyStickerBorder(result, width, height, options.stickerBorderPx)
  }
  return result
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
