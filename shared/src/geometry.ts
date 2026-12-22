// Pure 2D AABB geometry and frame-delta clamping helpers shared across simulation and tests.
import { DT_SECONDS_MAX } from './constants.ts'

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
