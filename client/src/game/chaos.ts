// Central Chaos Handler (Track F): catches runtime simulation glitches and turns them into
// poop / rainbow / explosion particle bursts + goofy sounds without crashing the 60fps loop.
import { playSound } from './audio.ts'
import { drawRoughCached, roughOpts } from './rough-style.ts'

export type ChaosKind = 'explosion' | 'poop' | 'rainbow'

export type ChaosParticle = {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  rotation: number
  rotationSpeed: number
  lifeSec: number
  maxLifeSec: number
  kind: ChaosKind
  color: string
}

export type ChaosState = {
  particles: ChaosParticle[]
  lastSoundMs: number
  shakeRequested: number
  totalTriggered: number
}

const CHAOS_PARTICLES_MAX = 240
const CHAOS_SOUND_COOLDOWN_MS = 220
const RAINBOW_COLORS = [
  '#df3b2c',
  '#f28c1b',
  '#f5c423',
  '#4fa444',
  '#29a3d6',
  '#7e3b8c',
  '#ec88b2'
] as const
const EXPLOSION_COLORS = ['#e85b38', '#f28c1b', '#f5c423', '#df3b2c'] as const

export function createChaosState(): ChaosState {
  return {
    lastSoundMs: 0,
    particles: [],
    shakeRequested: 0,
    totalTriggered: 0
  }
}

export function triggerChaos(state: ChaosState, x: number, y: number, reason: string): void {
  state.totalTriggered += 1
  console.warn('[gaspacho:chaos]', reason, { x, y })
  const safeX = Number.isFinite(x) ? x : 0
  const safeY = Number.isFinite(y) ? y : 0
  const kinds: readonly ChaosKind[] = ['poop', 'rainbow', 'explosion']
  const kind = kinds[Math.floor(Math.random() * kinds.length)] ?? 'rainbow'

  const nowMs = performance.now()
  if (nowMs - state.lastSoundMs >= CHAOS_SOUND_COOLDOWN_MS) {
    state.lastSoundMs = nowMs
    playSound('chaosBurst')
  }
  state.shakeRequested = Math.max(state.shakeRequested, 10)

  const count = 14
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.35
    const speed = 90 + Math.random() * 190
    const lifeSec = 0.75 + Math.random() * 0.55
    const color =
      kind === 'rainbow'
        ? (RAINBOW_COLORS[i % RAINBOW_COLORS.length] ?? '#ffca3a')
        : kind === 'explosion'
          ? (EXPLOSION_COLORS[i % EXPLOSION_COLORS.length] ?? '#ff6b35')
          : '#7a4b2a'

    state.particles.push({
      color,
      kind,
      lifeSec,
      maxLifeSec: lifeSec,
      rotation: Math.random() * Math.PI * 2,
      rotationSpeed: (Math.random() - 0.5) * 9,
      size: 12 + Math.random() * 14,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 40,
      x: safeX,
      y: safeY
    })
  }

  if (state.particles.length > CHAOS_PARTICLES_MAX) {
    state.particles.splice(0, state.particles.length - CHAOS_PARTICLES_MAX)
  }
}

export function updateChaos(state: ChaosState, dt: number): void {
  for (let i = state.particles.length - 1; i >= 0; i--) {
    const p = state.particles[i]
    if (!p) continue
    p.lifeSec -= dt
    if (p.lifeSec <= 0 || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
      state.particles.splice(i, 1)
      continue
    }
    p.vy += 260 * dt
    p.vx *= Math.pow(0.28, dt)
    p.x += p.vx * dt
    p.y += p.vy * dt
    p.rotation += p.rotationSpeed * dt
  }
}

export function drawChaosParticles(ctx: CanvasRenderingContext2D, state: ChaosState): void {
  for (const p of state.particles) {
    const alpha = Math.max(0, Math.min(1, p.lifeSec / p.maxLifeSec))
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.translate(p.x, p.y)
    ctx.rotate(p.rotation)
    const scale = 0.65 + (1 - alpha) * 0.45
    ctx.scale(scale, scale)

    if (p.kind === 'poop') {
      drawCutePoop(ctx, p.size)
    } else if (p.kind === 'rainbow') {
      drawRainbowStar(ctx, p.size, p.color)
    } else {
      drawComicBurst(ctx, p.size, p.color)
    }

    ctx.restore()
  }
}

// Wraps entity update or draw callbacks so thrown errors become playful chaos instead of crashes.
export function runChaosGuarded(
  state: ChaosState,
  x: number,
  y: number,
  reason: string,
  fn: () => void
): boolean {
  try {
    fn()
    return true
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    triggerChaos(state, x, y, `${reason}: ${detail}`)
    return false
  }
}

// Goofy rainbow-backed poop sticker drawn whenever a sprite fails to render or load.
export function drawFallbackChaosSticker(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number
): void {
  ctx.save()
  ctx.translate(x, y)
  const scale = size / 64
  ctx.save()
  ctx.scale(scale, scale)
  drawRoughCached(ctx, 'chaos:sticker-bg', (gen) =>
    gen.circle(0, 0, 68, roughOpts('#fffdf7', { strokeWidth: 3 }))
  )

  RAINBOW_COLORS.forEach((color, idx) => {
    const d = (28 - idx * 4) * 2
    drawRoughCached(ctx, `chaos:rainbow-arc:${color}`, (gen) =>
      gen.arc(
        0,
        4.5,
        d,
        d,
        Math.PI,
        0,
        false,
        roughOpts(undefined, { roughness: 1.05, stroke: color, strokeWidth: 4.6 })
      )
    )
  })
  ctx.restore()

  drawCutePoop(ctx, size * 0.65)
  ctx.restore()
}

function drawCutePoop(ctx: CanvasRenderingContext2D, size: number): void {
  const scale = size / 64
  ctx.save()
  ctx.scale(scale, scale)
  const poopOpts = roughOpts('#7c4a26', { stroke: '#2b1b12', strokeWidth: 2.2 })
  drawRoughCached(ctx, 'chaos:poop-base', (gen) => gen.ellipse(0, 14, 54, 26, poopOpts))
  drawRoughCached(ctx, 'chaos:poop-mid', (gen) => gen.ellipse(0, 0, 42, 22, poopOpts))
  drawRoughCached(ctx, 'chaos:poop-top', (gen) =>
    gen.polygon(
      [
        [-12, -8],
        [0, -32],
        [12, -8]
      ],
      poopOpts
    )
  )

  // Tiny goofy eyes.
  ctx.fillStyle = '#fffdf7'
  ctx.beginPath()
  ctx.arc(-7, -1, 5, 0, Math.PI * 2)
  ctx.arc(7, -1, 5, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#221f1a'
  ctx.beginPath()
  ctx.arc(-6.5, -1, 2.3, 0, Math.PI * 2)
  ctx.arc(7.5, -1, 2.3, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function drawRainbowStar(ctx: CanvasRenderingContext2D, size: number, color: string): void {
  const scale = size / 64
  ctx.save()
  ctx.scale(scale, scale)
  drawRoughCached(ctx, `chaos:star:${color}`, (gen) => {
    const spikes = 5
    const pts: [number, number][] = []
    for (let i = 0; i < spikes * 2; i++) {
      const r = i % 2 === 0 ? 37 : 16.5
      const angle = (i * Math.PI) / spikes - Math.PI / 2
      pts.push([Math.cos(angle) * r, Math.sin(angle) * r])
    }
    return gen.polygon(pts, roughOpts(color, { strokeWidth: 2.2 }))
  })
  ctx.restore()
}

function drawComicBurst(ctx: CanvasRenderingContext2D, size: number, color: string): void {
  const scale = size / 64
  ctx.save()
  ctx.scale(scale, scale)
  drawRoughCached(ctx, `chaos:burst:${color}`, (gen) => {
    const spikes = 7
    const pts: [number, number][] = []
    for (let i = 0; i < spikes * 2; i++) {
      const r = i % 2 === 0 ? 41 : 21.5
      const angle = (i * Math.PI) / spikes
      pts.push([Math.cos(angle) * r, Math.sin(angle) * r])
    }
    return gen.polygon(pts, roughOpts(color, { strokeWidth: 2.2 }))
  })
  ctx.restore()
}
