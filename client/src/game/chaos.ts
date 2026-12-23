// Central Chaos Handler (Track F): catches runtime simulation glitches and turns them into
// poop / rainbow / explosion particle bursts + goofy sounds without crashing the 60fps loop.
import { playSound } from './audio.ts'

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
  const r = size * 0.48

  ctx.beginPath()
  ctx.arc(0, 0, r * 1.12, 0, Math.PI * 2)
  ctx.fillStyle = '#fffdf7'
  ctx.fill()
  ctx.lineWidth = 3
  ctx.strokeStyle = '#221f1a'
  ctx.stroke()

  RAINBOW_COLORS.forEach((color, idx) => {
    ctx.beginPath()
    ctx.arc(0, r * 0.15, r * (0.9 - idx * 0.13), Math.PI, 0)
    ctx.strokeStyle = color
    ctx.lineWidth = 5
    ctx.stroke()
  })

  drawCutePoop(ctx, size * 0.65)
  ctx.restore()
}

function drawCutePoop(ctx: CanvasRenderingContext2D, size: number): void {
  const s = size * 0.5
  ctx.fillStyle = '#7c4a26'
  ctx.strokeStyle = '#2b1b12'
  ctx.lineWidth = 2

  ctx.beginPath()
  ctx.ellipse(0, s * 0.45, s * 0.85, s * 0.42, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  ctx.beginPath()
  ctx.ellipse(0, 0, s * 0.65, s * 0.36, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  ctx.beginPath()
  ctx.moveTo(-s * 0.38, -s * 0.25)
  ctx.quadraticCurveTo(0, -s * 1.05, s * 0.38, -s * 0.25)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()

  // Tiny goofy eyes.
  ctx.fillStyle = '#fffdf7'
  ctx.beginPath()
  ctx.arc(-s * 0.22, -s * 0.02, s * 0.16, 0, Math.PI * 2)
  ctx.arc(s * 0.22, -s * 0.02, s * 0.16, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#221f1a'
  ctx.beginPath()
  ctx.arc(-s * 0.2, -s * 0.02, s * 0.07, 0, Math.PI * 2)
  ctx.arc(s * 0.24, -s * 0.02, s * 0.07, 0, Math.PI * 2)
  ctx.fill()
}

function drawRainbowStar(ctx: CanvasRenderingContext2D, size: number, color: string): void {
  const spikes = 5
  const outer = size * 0.58
  const inner = size * 0.26
  ctx.beginPath()
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 === 0 ? outer : inner
    const angle = (i * Math.PI) / spikes - Math.PI / 2
    const px = Math.cos(angle) * r
    const py = Math.sin(angle) * r
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
  ctx.fillStyle = color
  ctx.strokeStyle = '#221f1a'
  ctx.lineWidth = 2
  ctx.fill()
  ctx.stroke()
}

function drawComicBurst(ctx: CanvasRenderingContext2D, size: number, color: string): void {
  const spikes = 7
  const outer = size * 0.65
  const inner = size * 0.34
  ctx.beginPath()
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 === 0 ? outer : inner
    const angle = (i * Math.PI) / spikes
    const px = Math.cos(angle) * r
    const py = Math.sin(angle) * r
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
  ctx.fillStyle = color
  ctx.strokeStyle = '#221f1a'
  ctx.lineWidth = 2
  ctx.fill()
  ctx.stroke()
}
