// Pure browser-side paper cutout algorithms (Track D): corner paper estimation, border flood-fill,
// tap-to-erase, optional sticker border, and transparent bounding-box auto-trim.

export type CutoutOptions = {
  tolerance: number
  stickerBorderPx: number
}

export type TrimBounds = {
  x: number
  y: number
  w: number
  h: number
}

// Placeholder contract implemented by Track D with focused unit tests.
export function computeTrimBounds(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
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

  return { h: maxY - minY + 1, w: maxX - minX + 1, x: minX, y: minY }
}
