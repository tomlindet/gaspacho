// 2D paper-cutout canvas renderer with paper grain, Y-sorting, wobble hops, sunset tint, and HUD.
import { type FoodEffect, FR } from '@gaspacho/shared'

import {
  drawChaosParticles,
  drawFallbackChaosSticker,
  runChaosGuarded,
  triggerChaos
} from './chaos.ts'
import {
  type CritterEntity,
  type DecorEntity,
  type EnemyEntity,
  type FallingDrop,
  type FxParticle,
  type GameSimulation,
  getPlayerScale,
  type GroundFood,
  type GroundWeapon,
  type SandboxEventKind
} from './simulation.ts'
import { getAssetSprite, getHeroSprite, type SpriteCache } from './sprites.ts'

export type GameRenderer = {
  resize: () => void
  render: (sim: GameSimulation, sunsetAlpha: number, showHud: boolean) => void
}

type DrawableEntry = {
  sortY: number
  x: number
  y: number
  reason: string
  draw: () => void
}

const PAPER_TILE_SIZE = 180
const BASE_ENTITY_PX = 82
const RAINBOW_AURA_COLORS = ['#ff595e', '#ffca3a', '#8ac926', '#1982c4', '#9b5de5'] as const

export function createGameRenderer(canvas: HTMLCanvasElement, sprites: SpriteCache): GameRenderer {
  const ctx = canvas.getContext('2d')
  const paperPattern = ctx ? createPaperGrainPattern(ctx) : null
  const flashCanvas = document.createElement('canvas')
  flashCanvas.width = 160
  flashCanvas.height = 160
  const flashCtx = flashCanvas.getContext('2d')

  let viewW = 800
  let viewH = 600

  function resize(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    viewW = Math.max(320, window.innerWidth)
    viewH = Math.max(240, window.innerHeight)
    canvas.width = Math.round(viewW * dpr)
    canvas.height = Math.round(viewH * dpr)
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
  }

  resize()

  function drawSpriteTinted(
    targetCtx: CanvasRenderingContext2D,
    sprite: HTMLCanvasElement | HTMLImageElement,
    w: number,
    h: number,
    whiteFlash: boolean
  ): void {
    targetCtx.drawImage(sprite, -w / 2, -h, w, h)
    if (!whiteFlash || !flashCtx) return
    const fw = flashCanvas.width
    const fh = flashCanvas.height
    flashCtx.clearRect(0, 0, fw, fh)
    flashCtx.globalCompositeOperation = 'source-over'
    flashCtx.drawImage(sprite, 0, 0, fw, fh)
    flashCtx.globalCompositeOperation = 'source-in'
    flashCtx.fillStyle = 'rgba(255, 253, 245, 0.85)'
    flashCtx.fillRect(0, 0, fw, fh)
    flashCtx.globalCompositeOperation = 'source-over'
    targetCtx.drawImage(flashCanvas, -w / 2, -h, w, h)
  }

  function render(sim: GameSimulation, sunsetAlpha: number, showHud: boolean): void {
    if (!ctx) return

    const shakeX = sim.shakeIntensity > 0.2 ? (Math.random() - 0.5) * sim.shakeIntensity * 2 : 0
    const shakeY = sim.shakeIntensity > 0.2 ? (Math.random() - 0.5) * sim.shakeIntensity * 2 : 0
    const camLeft = sim.cameraX - viewW / 2 + shakeX
    const camTop = sim.cameraY - viewH / 2 + shakeY

    // Base warm paper background.
    ctx.fillStyle = '#f5eedc'
    ctx.fillRect(0, 0, viewW, viewH)

    ctx.save()
    ctx.translate(-camLeft, -camTop)

    // Subtle scrolling paper grain texture.
    if (paperPattern) {
      ctx.fillStyle = paperPattern
      const pad = PAPER_TILE_SIZE
      ctx.fillRect(
        Math.floor(camLeft / pad) * pad - pad,
        Math.floor(camTop / pad) * pad - pad,
        viewW + pad * 2,
        viewH + pad * 2
      )
    }

    // Ground patches from streamed chunks.
    drawGroundPatches(ctx, sim, sprites)

    // Subtle world grid stitch lines (very faint, like craft graph paper).
    drawGraphPaperGrid(ctx, camLeft, camTop, viewW, viewH)

    // Collect Y-sorted drawables so the hero walks naturally behind & in front of scenery.
    const drawables: DrawableEntry[] = []

    for (const decor of sim.decors) {
      drawables.push({
        draw: () => {
          drawDecor(ctx, sprites, decor, sim.elapsedSec)
        },
        reason: 'draw-decor',
        sortY: decor.y,
        x: decor.x,
        y: decor.y
      })
    }

    for (const food of sim.foods) {
      drawables.push({
        draw: () => {
          drawFood(ctx, sprites, food)
        },
        reason: 'draw-food',
        sortY: food.y,
        x: food.x,
        y: food.y
      })
    }

    for (const weapon of sim.weapons) {
      drawables.push({
        draw: () => {
          drawGroundWeapon(ctx, sprites, weapon)
        },
        reason: 'draw-weapon',
        sortY: weapon.y,
        x: weapon.x,
        y: weapon.y
      })
    }

    for (const enemy of sim.enemies) {
      drawables.push({
        draw: () => {
          drawEnemy(ctx, sprites, enemy, drawSpriteTinted)
        },
        reason: 'draw-enemy',
        sortY: enemy.y,
        x: enemy.x,
        y: enemy.y
      })
    }

    for (const critter of sim.critters) {
      drawables.push({
        draw: () => {
          drawCritter(ctx, sprites, critter)
        },
        reason: 'draw-critter',
        sortY: critter.y,
        x: critter.x,
        y: critter.y
      })
    }

    for (const drop of sim.fallingDrops) {
      drawables.push({
        draw: () => {
          drawFallingDrop(ctx, sprites, drop)
        },
        reason: 'draw-drop',
        sortY: drop.y,
        x: drop.x,
        y: drop.y
      })
    }

    drawables.push({
      draw: () => {
        drawPlayer(ctx, sprites, sim, drawSpriteTinted)
      },
      reason: 'draw-player',
      sortY: sim.player.y,
      x: sim.player.x,
      y: sim.player.y
    })

    drawables.sort((a, b) => a.sortY - b.sortY)

    for (const entry of drawables) {
      if (!Number.isFinite(entry.x) || !Number.isFinite(entry.y)) {
        triggerChaos(sim.chaos, sim.player.x, sim.player.y, `${entry.reason}-nan`)
        continue
      }
      const ok = runChaosGuarded(sim.chaos, entry.x, entry.y, entry.reason, entry.draw)
      if (!ok) {
        drawFallbackChaosSticker(ctx, entry.x, entry.y - 24, 68)
      }
    }

    // Regular FX & Chaos particles.
    drawFxParticles(ctx, sim.fx)
    drawChaosParticles(ctx, sim.chaos)

    ctx.restore()

    // Warm sunset wash during the final 60 seconds and finale.
    if (sunsetAlpha > 0.005) {
      const grad = ctx.createLinearGradient(0, 0, 0, viewH)
      grad.addColorStop(0, `rgba(255, 112, 67, ${(sunsetAlpha * 1.15).toFixed(3)})`)
      grad.addColorStop(0.55, `rgba(255, 183, 77, ${(sunsetAlpha * 0.72).toFixed(3)})`)
      grad.addColorStop(1, `rgba(186, 62, 108, ${(sunsetAlpha * 0.85).toFixed(3)})`)
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, viewW, viewH)
    }

    if (showHud) {
      drawScreenHud(ctx, sim, sprites, viewW, viewH)
    }
  }

  return { render, resize }
}

function drawGroundPatches(
  ctx: CanvasRenderingContext2D,
  sim: GameSimulation,
  sprites: SpriteCache
): void {
  for (const chunk of sim.loadedChunks.values()) {
    for (let i = 0; i < chunk.groundPatches.length; i++) {
      const patch = chunk.groundPatches[i]
      if (!patch) continue
      if (patch.assetId) {
        const sprite = getAssetSprite(sprites, patch.assetId, 'ground', i)
        ctx.save()
        ctx.globalAlpha = 0.65
        ctx.drawImage(sprite, patch.x, patch.y, patch.w, patch.h)
        ctx.restore()
      } else {
        ctx.save()
        ctx.fillStyle = patch.tint
        ctx.beginPath()
        ctx.roundRect(patch.x, patch.y, patch.w, patch.h, 36)
        ctx.fill()
        ctx.strokeStyle = 'rgba(130, 120, 96, 0.16)'
        ctx.lineWidth = 2
        ctx.stroke()
        ctx.restore()
      }
    }
  }
}

function drawGraphPaperGrid(
  ctx: CanvasRenderingContext2D,
  camLeft: number,
  camTop: number,
  viewW: number,
  viewH: number
): void {
  const step = 128
  ctx.save()
  ctx.strokeStyle = 'rgba(116, 104, 82, 0.08)'
  ctx.lineWidth = 1
  const startX = Math.floor(camLeft / step) * step
  const startY = Math.floor(camTop / step) * step
  ctx.beginPath()
  for (let x = startX; x <= camLeft + viewW + step; x += step) {
    ctx.moveTo(x, camTop - step)
    ctx.lineTo(x, camTop + viewH + step)
  }
  for (let y = startY; y <= camTop + viewH + step; y += step) {
    ctx.moveTo(camLeft - step, y)
    ctx.lineTo(camLeft + viewW + step, y)
  }
  ctx.stroke()
  ctx.restore()
}

function drawShadow(ctx: CanvasRenderingContext2D, x: number, y: number, radiusX: number): void {
  ctx.save()
  ctx.fillStyle = 'rgba(42, 34, 24, 0.18)'
  ctx.beginPath()
  ctx.ellipse(x, y, Math.max(8, radiusX), Math.max(4, radiusX * 0.34), 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function drawDecor(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteCache,
  decor: DecorEntity,
  elapsedSec: number
): void {
  const sprite = getAssetSprite(sprites, decor.assetId, 'decor', decor.variantIndex)
  const size = BASE_ENTITY_PX * 1.18 * decor.scale
  const rustle =
    decor.rustleTimerSec > 0 ? Math.sin(elapsedSec * 36) * 0.14 * (decor.rustleTimerSec / 0.4) : 0
  drawShadow(ctx, decor.x, decor.y, size * 0.34)
  ctx.save()
  ctx.translate(decor.x, decor.y)
  ctx.rotate(rustle)
  ctx.drawImage(sprite, -size / 2, -size * 0.92, size, size)
  ctx.restore()
}

function drawFood(ctx: CanvasRenderingContext2D, sprites: SpriteCache, food: GroundFood): void {
  const sprite = getAssetSprite(sprites, food.assetId, 'food', food.variantIndex)
  const bob = Math.sin(food.bobPhase) * 6
  const size = 56 * food.scale
  drawShadow(ctx, food.x, food.y, size * 0.32)
  ctx.save()
  ctx.translate(food.x, food.y - 6 + bob)
  ctx.rotate(Math.sin(food.bobPhase * 0.7) * 0.08)
  ctx.drawImage(sprite, -size / 2, -size, size, size)
  ctx.restore()
}

function drawGroundWeapon(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteCache,
  weapon: GroundWeapon
): void {
  const sprite = getAssetSprite(sprites, weapon.assetId, 'weapon', weapon.variantIndex)
  const bob = Math.sin(weapon.bobPhase) * 7
  const size = 62 * weapon.scale
  drawShadow(ctx, weapon.x, weapon.y, size * 0.3)

  if (weapon.isNearby) {
    ctx.save()
    ctx.strokeStyle = '#f5b700'
    ctx.lineWidth = 4
    ctx.setLineDash([7, 6])
    ctx.beginPath()
    ctx.ellipse(weapon.x, weapon.y, 34, 15, 0, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
  }

  ctx.save()
  ctx.translate(weapon.x, weapon.y - 10 + bob)
  ctx.rotate(Math.sin(weapon.bobPhase * 0.8) * 0.12)
  ctx.drawImage(sprite, -size / 2, -size, size, size)
  ctx.restore()
}

function drawEnemy(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteCache,
  enemy: EnemyEntity,
  drawTinted: (
    targetCtx: CanvasRenderingContext2D,
    sprite: HTMLCanvasElement | HTMLImageElement,
    w: number,
    h: number,
    flash: boolean
  ) => void
): void {
  const sprite = getAssetSprite(sprites, enemy.assetId, 'enemy', enemy.variantIndex)
  const size = BASE_ENTITY_PX * enemy.scale
  const hop = Math.abs(Math.sin(enemy.wobblePhase)) * (enemy.isMega ? 12 : 8)
  const tilt = Math.sin(enemy.wobblePhase) * 0.09
  drawShadow(ctx, enemy.x, enemy.y, size * 0.35 * (1 - hop / 120))

  ctx.save()
  ctx.translate(enemy.x, enemy.y - hop)
  ctx.rotate(tilt)
  ctx.scale(enemy.facingX, 1)
  drawTinted(ctx, sprite, size, size, enemy.hitFlashSec > 0)
  ctx.restore()

  // Tiny visual HP pips (no numbers!) when damaged or mega monster.
  if (enemy.hp < enemy.maxHp || enemy.isMega) {
    const pipSpacing = enemy.isMega ? 14 : 11
    const startX = enemy.x - ((enemy.maxHp - 1) * pipSpacing) / 2
    const pipY = enemy.y - size - hop - 10
    for (let i = 0; i < enemy.maxHp; i++) {
      ctx.save()
      ctx.fillStyle = i < enemy.hp ? '#ff6b6b' : 'rgba(255,255,255,0.6)'
      ctx.strokeStyle = '#221f1a'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.arc(startX + i * pipSpacing, pipY, enemy.isMega ? 5.5 : 4, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.restore()
    }
  }
}

function drawCritter(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteCache,
  critter: CritterEntity
): void {
  const sprite = getAssetSprite(sprites, critter.assetId, 'enemy', critter.variantIndex)
  const hop = Math.abs(Math.sin(critter.hopPhase)) * 11
  const size = 40
  drawShadow(ctx, critter.x, critter.y, 13)
  ctx.save()
  ctx.translate(critter.x, critter.y - hop)
  ctx.scale(critter.vx >= 0 ? 1 : -1, 1)
  ctx.drawImage(sprite, -size / 2, -size, size, size)
  ctx.restore()
}

function drawFallingDrop(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteCache,
  drop: FallingDrop
): void {
  const sprite = getAssetSprite(sprites, drop.assetId, drop.kind, drop.variantIndex)
  const shadowScale = Math.max(0.25, 1 - drop.altitudePx / 420)
  drawShadow(ctx, drop.x, drop.y, 20 * shadowScale)

  const py = drop.y - drop.altitudePx
  ctx.save()
  ctx.translate(drop.x, py)
  ctx.rotate(Math.sin(drop.swayPhase) * 0.22)

  // Cute paper parachute canopy!
  ctx.strokeStyle = '#221f1a'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(-18, -56)
  ctx.lineTo(-4, -30)
  ctx.moveTo(18, -56)
  ctx.lineTo(4, -30)
  ctx.stroke()

  ctx.fillStyle = drop.kind === 'food' ? '#ff85b3' : '#ffd43b'
  ctx.beginPath()
  ctx.arc(0, -56, 22, Math.PI, 0)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()

  const size = 54
  ctx.drawImage(sprite, -size / 2, -size * 0.78, size, size)
  ctx.restore()
}

function drawPlayer(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteCache,
  sim: GameSimulation,
  drawTinted: (
    targetCtx: CanvasRenderingContext2D,
    sprite: HTMLCanvasElement | HTMLImageElement,
    w: number,
    h: number,
    flash: boolean
  ) => void
): void {
  const p = sim.player
  const scale = getPlayerScale(p)
  const size = BASE_ENTITY_PX * scale
  const heroSprite = getHeroSprite(sprites, p.heroAssetId, p.heroFallbackKey)

  drawShadow(ctx, p.x, p.y, size * 0.36 * Math.max(0.55, 1 - p.hopHeight / 100))

  // Rainbow aura ring when powered up!
  if (p.foodEffect === 'rainbow') {
    const color =
      RAINBOW_AURA_COLORS[Math.floor(sim.elapsedSec * 10) % RAINBOW_AURA_COLORS.length] ?? '#ffca3a'
    ctx.save()
    ctx.strokeStyle = color
    ctx.lineWidth = 5
    ctx.beginPath()
    ctx.ellipse(p.x, p.y, size * 0.45, size * 0.18, 0, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
  }

  const speed = Math.hypot(p.vx, p.vy)
  const walkTilt = speed > 25 ? Math.sin(p.walkPhase) * 0.1 : Math.sin(sim.elapsedSec * 2.5) * 0.025
  const waveTilt = sim.finaleMode ? Math.sin(p.finaleWavePhase) * 0.18 : 0
  const squashX = p.hopHeight > 14 ? 0.94 : p.hopHeight > 3 ? 1.04 : 1
  const squashY = p.hopHeight > 14 ? 1.08 : p.hopHeight > 3 ? 0.96 : 1

  ctx.save()
  ctx.translate(p.x, p.y - p.hopHeight)
  ctx.rotate(walkTilt + waveTilt)
  ctx.scale(p.facingX * squashX, squashY)
  drawTinted(ctx, heroSprite, size, size, p.hitFlashSec > 0)
  ctx.restore()

  // Draw equipped weapon floating beside the hero & swinging in a chunky cartoon arc!
  if (p.weapon) {
    const weaponSprite = getAssetSprite(sprites, p.weapon.assetId, 'weapon', p.weapon.variantIndex)
    const wSize = 58 * scale
    if (p.swingTimerSec > 0) {
      const progress = 1 - p.swingTimerSec / 0.24
      const sweepOffset = -1.25 + progress * 2.5
      const drawAngle = p.swingAngle + sweepOffset
      const dist = 34 * scale

      // Cartoon swoosh arc!
      ctx.save()
      ctx.translate(p.x, p.y - 26 * scale - p.hopHeight)
      ctx.strokeStyle = 'rgba(255, 253, 240, 0.85)'
      ctx.lineWidth = 14 * (1 - progress * 0.5)
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.arc(
        0,
        0,
        p.weapon.reachPx * 0.82 * (p.foodEffect === 'giant' ? 1.2 : 1),
        p.swingAngle - 1.1,
        drawAngle
      )
      ctx.stroke()
      ctx.restore()

      ctx.save()
      ctx.translate(
        p.x + Math.cos(drawAngle) * dist,
        p.y - 26 * scale - p.hopHeight + Math.sin(drawAngle) * dist
      )
      ctx.rotate(drawAngle + Math.PI / 4)
      ctx.drawImage(weaponSprite, -wSize / 2, -wSize * 0.8, wSize, wSize)
      ctx.restore()
    } else {
      ctx.save()
      ctx.translate(
        p.x + p.facingX * size * 0.44,
        p.y - p.hopHeight - size * 0.28 + Math.sin(sim.elapsedSec * 4) * 3
      )
      ctx.scale(p.facingX, 1)
      ctx.rotate(0.22 + walkTilt * 0.8)
      ctx.drawImage(weaponSprite, -wSize / 2, -wSize * 0.72, wSize, wSize)
      ctx.restore()
    }
  }

  // Spinning cartoon stars after harmless monster bounce!
  if (p.starBounceSec > 0) {
    for (let i = 0; i < 3; i++) {
      const a = sim.elapsedSec * 8 + (i * Math.PI * 2) / 3
      const sx = p.x + Math.cos(a) * 28 * scale
      const sy = p.y - size - p.hopHeight - 6 + Math.sin(a) * 8
      drawStarShape(ctx, sx, sy, 8, '#ffd43b')
    }
  }

  // Silly speech-burst musical note during honk emote!
  if (p.honkTimerSec > 0) {
    ctx.save()
    ctx.translate(p.x + p.facingX * 36, p.y - size - 16 - (0.45 - p.honkTimerSec) * 40)
    ctx.fillStyle = '#fffdf7'
    ctx.strokeStyle = '#221f1a'
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.arc(0, 0, 14, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#ff6b6b'
    ctx.font = 'bold 16px system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('♪', 0, 1)
    ctx.restore()
  }
}

function drawFxParticles(ctx: CanvasRenderingContext2D, fx: readonly FxParticle[]): void {
  for (const p of fx) {
    const alpha = Math.max(0, Math.min(1, p.lifeSec / p.maxLifeSec))
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.translate(p.x, p.y)
    ctx.rotate(p.rotation)

    if (p.shape === 'confetti') {
      ctx.fillStyle = p.color
      ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66)
    } else if (p.shape === 'circle') {
      ctx.fillStyle = p.color
      ctx.beginPath()
      ctx.arc(0, 0, p.size * (1.2 - alpha * 0.3), 0, Math.PI * 2)
      ctx.fill()
    } else if (p.shape === 'ring') {
      const expand = 1 + (1 - alpha) * 1.4
      ctx.strokeStyle = p.color
      ctx.lineWidth = 4 * alpha
      ctx.beginPath()
      ctx.arc(0, 0, p.size * expand, 0, Math.PI * 2)
      ctx.stroke()
    } else {
      drawStarShape(ctx, 0, 0, p.size, p.color)
    }

    ctx.restore()
  }
}

function drawStarShape(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string
): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.beginPath()
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? size : size * 0.45
    const angle = (i * Math.PI) / 5 - Math.PI / 2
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
  ctx.restore()
}

function drawScreenHud(
  ctx: CanvasRenderingContext2D,
  sim: GameSimulation,
  sprites: SpriteCache,
  viewW: number,
  viewH: number
): void {
  const p = sim.player

  // Active food power badge (top-left, icon + draining ring).
  if (p.foodEffect) {
    const ratio = Math.max(0, p.foodEffectTimerSec / p.foodEffectDurationSec)
    drawPowerBadge(ctx, 44, 44, p.foodEffect, ratio)
  }

  // Equipped weapon mini-sticker (bottom-left).
  if (p.weapon) {
    const wSprite = getAssetSprite(sprites, p.weapon.assetId, 'weapon', p.weapon.variantIndex)
    ctx.save()
    ctx.fillStyle = 'rgba(255, 253, 247, 0.92)'
    ctx.strokeStyle = '#221f1a'
    ctx.lineWidth = 3.5
    ctx.beginPath()
    ctx.roundRect(16, viewH - 80, 64, 64, 16)
    ctx.fill()
    ctx.stroke()
    ctx.drawImage(wSprite, 22, viewH - 74, 52, 52)
    ctx.restore()
  }

  // Compact visual keycap hints (bottom-right, icon-first).
  drawKeyHints(ctx, viewW, viewH)

  // Playful sandbox event banner (top-center under timer bar).
  if (sim.activeEvent) {
    drawEventBanner(
      ctx,
      viewW,
      sim.activeEvent.kind,
      sim.activeEvent.label,
      sim.activeEvent.remainingSec
    )
  }
}

function drawPowerBadge(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  effect: FoodEffect,
  ratio: number
): void {
  const colors: Record<FoodEffect, string> = {
    bouncy: '#69db7c',
    giant: '#ff8787',
    rainbow: '#da77f2',
    tiny: '#74c0fc',
    turbo: '#ffd43b'
  }
  const icons: Record<FoodEffect, string> = {
    bouncy: '⤒',
    giant: '⬆',
    rainbow: '✦',
    tiny: '⬇',
    turbo: '⚡'
  }

  ctx.save()
  ctx.fillStyle = '#fffdf7'
  ctx.strokeStyle = '#221f1a'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.arc(cx, cy, 28, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  ctx.strokeStyle = colors[effect]
  ctx.lineWidth = 6
  ctx.beginPath()
  ctx.arc(cx, cy, 22, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio)
  ctx.stroke()

  ctx.fillStyle = '#221f1a'
  ctx.font = 'bold 20px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(icons[effect], cx, cy + 1)
  ctx.restore()
}

function drawEventBanner(
  ctx: CanvasRenderingContext2D,
  viewW: number,
  kind: SandboxEventKind,
  label: string,
  remainingSec: number
): void {
  const icon =
    kind === 'foodRain' ? '🍩' : kind === 'megaMonster' ? '👾' : kind === 'weaponPile' ? '🎁' : '🐾'
  const fade = Math.min(1, remainingSec / 0.6)
  ctx.save()
  ctx.globalAlpha = fade
  ctx.font = '800 20px system-ui, sans-serif'
  const textW = ctx.measureText(label).width
  const pillW = textW + 72
  const x = (viewW - pillW) / 2
  const y = 74

  ctx.fillStyle = '#fffdf7'
  ctx.strokeStyle = '#221f1a'
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.roundRect(x, y, pillW, 46, 23)
  ctx.fill()
  ctx.stroke()

  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#221f1a'
  ctx.fillText(`${icon}  ${label}`, x + 20, y + 24)
  ctx.restore()
}

function drawKeyHints(ctx: CanvasRenderingContext2D, viewW: number, viewH: number): void {
  if (viewW < 520) return
  const pills: readonly { key: string; label: string }[] = [
    { key: 'Espace', label: FR.arcade.swingKeyHint },
    { key: 'E', label: FR.arcade.swapKeyHint },
    { key: 'F', label: FR.arcade.honkKeyHint },
    { key: 'C', label: FR.arcade.chaosKeyHint }
  ]
  ctx.save()
  ctx.font = '700 12px system-ui, sans-serif'
  let rightX = viewW - 16
  for (let i = pills.length - 1; i >= 0; i--) {
    const pill = pills[i]
    if (!pill) continue
    const keyW = ctx.measureText(pill.key).width + 12
    const labelW = ctx.measureText(pill.label).width + 8
    const totalW = keyW + labelW + 10
    const leftX = rightX - totalW
    const topY = viewH - 42

    ctx.fillStyle = 'rgba(255, 253, 247, 0.85)'
    ctx.strokeStyle = '#221f1a'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.roundRect(leftX, topY, totalW, 28, 10)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = '#f5e8c8'
    ctx.beginPath()
    ctx.roundRect(leftX + 4, topY + 4, keyW, 20, 6)
    ctx.fill()

    ctx.fillStyle = '#221f1a'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(pill.key, leftX + 4 + keyW / 2, topY + 14)
    ctx.textAlign = 'left'
    ctx.fillText(pill.label, leftX + 8 + keyW, topY + 14)

    rightX = leftX - 8
  }
  ctx.restore()
}

function createPaperGrainPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  const tile = document.createElement('canvas')
  tile.width = PAPER_TILE_SIZE
  tile.height = PAPER_TILE_SIZE
  const tctx = tile.getContext('2d')
  if (!tctx) return null

  tctx.clearRect(0, 0, PAPER_TILE_SIZE, PAPER_TILE_SIZE)
  for (let i = 0; i < 420; i++) {
    const x = Math.random() * PAPER_TILE_SIZE
    const y = Math.random() * PAPER_TILE_SIZE
    const alpha = (0.02 + Math.random() * 0.035).toFixed(3)
    tctx.fillStyle =
      Math.random() < 0.5 ? `rgba(120,100,72,${alpha})` : `rgba(255,255,255,${alpha})`
    tctx.fillRect(x, y, 2, 2)
  }
  return ctx.createPattern(tile, 'repeat')
}
