// Pure 2D AABB geometry and frame-delta clamping helpers shared across simulation and tests.
import { CHUNK_SIZE_PX, DT_SECONDS_MAX } from './constants.ts'

export type Rect = {
  x: number
  y: number
  w: number
  h: number
}

export type Vec2 = {
  x: number
  y: number
}

export function clampDt(dtSeconds: number): number {
  if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) {
    return 0
  }
  return Math.min(dtSeconds, DT_SECONDS_MAX)
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}

// Returns the minimum translation vector to push `mover` out of `obstacle`, or null if disjoint.
export function resolveAabbOverlap(mover: Rect, obstacle: Rect): Vec2 | null {
  if (!rectsOverlap(mover, obstacle)) {
    return null
  }
  const overlapLeft = obstacle.x + obstacle.w - mover.x
  const overlapRight = mover.x + mover.w - obstacle.x
  const overlapTop = obstacle.y + obstacle.h - mover.y
  const overlapBottom = mover.y + mover.h - obstacle.y

  const pushX = overlapLeft < overlapRight ? overlapLeft : -overlapRight
  const pushY = overlapTop < overlapBottom ? overlapTop : -overlapBottom

  if (Math.abs(pushX) < Math.abs(pushY)) {
    return { x: pushX, y: 0 }
  }
  return { x: 0, y: pushY }
}

// Computes an axis-aligned weapon swing box projected from the origin along the facing vector.
export function computeSwingHitbox(
  originX: number,
  originY: number,
  facingX: number,
  facingY: number,
  reachPx: number,
  widthPx: number
): Rect {
  const safeOriginX = Number.isFinite(originX) ? originX : 0
  const safeOriginY = Number.isFinite(originY) ? originY : 0
  const safeReachPx = Number.isFinite(reachPx) && reachPx > 0 ? reachPx : 0
  const safeWidthPx = Number.isFinite(widthPx) && widthPx > 0 ? widthPx : 0

  const length =
    Number.isFinite(facingX) && Number.isFinite(facingY) ? Math.hypot(facingX, facingY) : 0
  const dirX = length > 0 ? facingX / length : 1
  const dirY = length > 0 ? facingY / length : 0

  const centerX = safeOriginX + (dirX * safeReachPx) / 2
  const centerY = safeOriginY + (dirY * safeReachPx) / 2
  const w = Math.abs(dirX) * safeReachPx + Math.abs(dirY) * safeWidthPx
  const h = Math.abs(dirY) * safeReachPx + Math.abs(dirX) * safeWidthPx

  return {
    x: centerX - w / 2,
    y: centerY - h / 2,
    w,
    h
  }
}

// Applies frame-rate-independent exponential damping with clamped dt and guaranteed finite output.
export function applyKnockbackAndDamping(
  vx: number,
  vy: number,
  dampingPerSec: number,
  dtSeconds: number
): Vec2 {
  const safeVx = Number.isFinite(vx) ? vx : 0
  const safeVy = Number.isFinite(vy) ? vy : 0
  const safeDamping = Number.isFinite(dampingPerSec) && dampingPerSec > 0 ? dampingPerSec : 0
  const dt = clampDt(dtSeconds)
  const factor = Math.exp(-safeDamping * dt)
  const nextX = safeVx * factor
  const nextY = safeVy * factor
  return {
    x: nextX === 0 ? 0 : nextX,
    y: nextY === 0 ? 0 : nextY
  }
}

// Converts world pixel coordinates to integer chunk coordinates, handling negative values cleanly.
export function worldToChunkCoords(
  worldX: number,
  worldY: number
): { chunkX: number; chunkY: number } {
  const safeX = Number.isFinite(worldX) ? worldX : 0
  const safeY = Number.isFinite(worldY) ? worldY : 0
  const chunkX = Math.floor(safeX / CHUNK_SIZE_PX)
  const chunkY = Math.floor(safeY / CHUNK_SIZE_PX)
  return {
    chunkX: chunkX === 0 ? 0 : chunkX,
    chunkY: chunkY === 0 ? 0 : chunkY
  }
}
