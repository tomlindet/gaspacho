// Central Chaos Handler (Track F): catches runtime simulation glitches and turns them into
// poop / rainbow / explosion particle bursts + goofy sounds without crashing the 60fps loop.

export type ChaosKind = 'explosion' | 'poop' | 'rainbow'

export type ChaosParticle = {
  x: number
  y: number
  vx: number
  vy: number
  lifeSec: number
  maxLifeSec: number
  kind: ChaosKind
}

export type ChaosState = {
  particles: ChaosParticle[]
}

export function createChaosState(): ChaosState {
  return { particles: [] }
}

export function triggerChaos(state: ChaosState, x: number, y: number, reason: string): void {
  console.warn('[gaspacho:chaos]', reason, { x, y })
  const safeX = Number.isFinite(x) ? x : 0
  const safeY = Number.isFinite(y) ? y : 0
  const kinds: readonly ChaosKind[] = ['poop', 'rainbow', 'explosion']
  const kind = kinds[Math.floor(Math.random() * kinds.length)] ?? 'rainbow'

  for (let i = 0; i < 10; i++) {
    const angle = (Math.PI * 2 * i) / 10
    const speed = 80 + Math.random() * 140
    state.particles.push({
      kind,
      lifeSec: 0.9,
      maxLifeSec: 0.9,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      x: safeX,
      y: safeY
    })
  }
}
