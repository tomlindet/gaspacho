// Deterministic seeded PRNG for infinite world chunks and reproducible sandbox events.

export type Prng = () => number

export function hashCoords(seed: number, x: number, y: number): number {
  let h = (seed | 0) ^ 0x9e3779b9
  h = Math.imul(h ^ (x | 0), 0x85ebca6b)
  h = Math.imul(h ^ (y | 0), 0xc2b2ae35)
  h ^= h >>> 16
  return h >>> 0
}

export function createPrng(seed: number): Prng {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
