// 2D Paper Duel Arena canvas renderer reusing Gaspacho's Rough.js sketchbook craft aesthetic.
import {
  DUEL_ARENA_H,
  DUEL_ARENA_W,
  DUEL_HEARTS_MAX,
  DUEL_ROUNDS_TO_WIN,
  type DuelPickup,
  type DuelPlayerScore,
  type FoodEffect,
  FR,
  type RemotePlayerState
} from '@gaspacho/shared'

import { drawIcon, HAND_FONT } from '../hand-drawn.ts'
import {
  drawChaosParticles,
  drawFallbackChaosSticker,
  runChaosGuarded,
  triggerChaos
} from './chaos.ts'
import {
  computeDuelArenaZoom,
  DUEL_ARENA_HALF_H,
  DUEL_ARENA_HALF_W,
  DUEL_PILLARS,
  type DuelLocalPlayer,
  type DuelPillar,
  type DuelProjectile,
  type DuelSimulation,
  getDuelPlayerScale
} from './duel-simulation.ts'
import { drawRoughCached, roughOpts } from './rough-style.ts'
import { FOOD_EFFECT_COLORS, FREEZE_AURA_RADIUS_PX, type FxParticle } from './simulation.ts'
import {
  getAssetSprite,
  getHeroSprite,
  getStorySprite,
  getThrowableSprite,
  type SpriteCache
} from './sprites.ts'
import {
  computeJoystickVector,
  computeTouchControlsLayout,
  JOYSTICK_DEADZONE_RADIUS_PX,
  JOYSTICK_KNOB_RADIUS_PX,
  JOYSTICK_OUTER_RADIUS_PX,
  readSafeAreaInsets,
  type SafeAreaInsets,
  type TouchOverlayState,
  ZERO_SAFE_AREA_INSETS
} from './touch-controls.ts'

export type DuelRematchButtonRect = {
  x: number
  y: number
  w: number
  h: number
}

export type DuelRenderer = {
  resize: () => void
  render: (
    duel: DuelSimulation,
    remotePlayers: readonly RemotePlayerState[],
    sunsetAlpha: number,
    touchState?: TouchOverlayState,
    rematchHovered?: boolean
  ) => void
  getSafeAreaInsets: () => SafeAreaInsets
  getRematchButtonRect: (duel: DuelSimulation) => DuelRematchButtonRect | null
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
const INK_HEX = '#2b292d'
const RAINBOW_AURA_COLORS = [
  '#df3b2c',
  '#f28c1b',
  '#f5c423',
  '#4fa444',
  '#29a3d6',
  '#7e3b8c',
  '#ec88b2'
] as const

const paperPatternCache = new WeakMap<CanvasRenderingContext2D, CanvasPattern | null>()
const flashCanvasCache: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D | null } | null =
  typeof document === 'undefined' ? null : createFlashBuffer()

function createFlashBuffer(): {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D | null
} {
  const canvas = document.createElement('canvas')
  canvas.width = 160
  canvas.height = 160
  return { canvas, ctx: canvas.getContext('2d') }
}

/** Computes the screen-space hitbox of the `"Revanche !"` button on the match victory podium. */
export function computeDuelRematchButtonRect(viewW: number, viewH: number): DuelRematchButtonRect {
  const w = Math.min(240, Math.max(176, Math.round(viewW * 0.42)))
  const h = viewH < 460 ? 48 : 56
  const centerY = viewH * 0.5 + (viewH < 460 ? 64 : 86)
  return {
    h,
    w,
    x: Math.round(viewW / 2 - w / 2),
    y: Math.round(centerY - h / 2)
  }
}

export function hitTestDuelRematchButton(
  x: number,
  y: number,
  viewW: number,
  viewH: number
): boolean {
  const rect = computeDuelRematchButtonRect(viewW, viewH)
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h
}

export function createDuelRenderer(canvas: HTMLCanvasElement, sprites: SpriteCache): DuelRenderer {
  const ctx = canvas.getContext('2d')
  let viewW = 800
  let viewH = 600
  let safeAreaInsets: SafeAreaInsets = { ...ZERO_SAFE_AREA_INSETS }

  function resize(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    viewW = Math.max(320, window.innerWidth)
    viewH = Math.max(240, window.innerHeight)
    safeAreaInsets = readSafeAreaInsets()
    canvas.width = Math.round(viewW * dpr)
    canvas.height = Math.round(viewH * dpr)
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
  }

  resize()

  function render(
    duel: DuelSimulation,
    remotePlayers: readonly RemotePlayerState[],
    sunsetAlpha: number,
    touchState?: TouchOverlayState,
    rematchHovered = false
  ): void {
    if (!ctx) return
    renderDuelScene(
      ctx,
      duel,
      remotePlayers,
      sprites,
      viewW,
      viewH,
      safeAreaInsets,
      touchState,
      sunsetAlpha,
      rematchHovered
    )
  }

  return {
    getRematchButtonRect: (duel) =>
      duel.phase === 'match_over' ? computeDuelRematchButtonRect(viewW, viewH) : null,
    getSafeAreaInsets: () => safeAreaInsets,
    render,
    resize
  }
}

/** Renders a complete 2D Paper Duel Arena frame (world, pillars, entities, particles, and HUD). */
export function renderDuelScene(
  ctx: CanvasRenderingContext2D,
  duel: DuelSimulation,
  remotePlayers: readonly RemotePlayerState[],
  sprites: SpriteCache,
  viewW: number,
  viewH: number,
  insets: SafeAreaInsets = ZERO_SAFE_AREA_INSETS,
  touchState?: TouchOverlayState,
  sunsetAlpha = 0,
  rematchHovered = false
): void {
  const isCompactLandscape = viewH < 520
  const isCompactPortrait = viewW < 600
  const zoom = computeDuelArenaZoom(viewW, viewH)

  const padTop = isCompactLandscape ? 70 : isCompactPortrait ? 96 : 104
  const padBottom = isCompactLandscape ? 26 : isCompactPortrait ? 64 : 52
  const centerScreenY = padTop + (viewH - padTop - padBottom) / 2

  const shakeX = duel.shakeIntensity > 0.2 ? (Math.random() - 0.5) * duel.shakeIntensity * 2 : 0
  const shakeY = duel.shakeIntensity > 0.2 ? (Math.random() - 0.5) * duel.shakeIntensity * 2 : 0

  // Warm cream sketchbook background.
  ctx.fillStyle = '#faf5e8'
  ctx.fillRect(0, 0, viewW, viewH)

  const paperPattern = getOrCreatePaperPattern(ctx)
  if (paperPattern) {
    ctx.fillStyle = paperPattern
    ctx.fillRect(0, 0, viewW, viewH)
  }

  ctx.save()
  ctx.translate(viewW / 2 + shakeX, centerScreenY + shakeY)
  ctx.scale(zoom, zoom)

  const worldHalfW = viewW / zoom / 2 + 120
  const worldHalfH = viewH / zoom / 2 + 120
  drawGraphPaperGrid(ctx, -worldHalfW, -worldHalfH, worldHalfW * 2, worldHalfH * 2)
  drawArenaFloorAndBorder(ctx)

  const drawables: DrawableEntry[] = []

  for (const pillar of DUEL_PILLARS) {
    drawables.push({
      draw: () => {
        drawDuelPillar(ctx, pillar, duel.pillarPulseSec[pillar.id] ?? 0, duel.elapsedSec)
      },
      reason: `duel-pillar:${pillar.id}`,
      sortY: pillar.y + pillar.radius * 0.65,
      x: pillar.x,
      y: pillar.y
    })
  }

  for (const pickup of duel.pickups) {
    if (pickup.opened) continue
    drawables.push({
      draw: () => {
        drawDuelPickup(ctx, sprites, pickup, duel.elapsedSec)
      },
      reason: `duel-pickup:${pickup.id}`,
      sortY: pickup.y,
      x: pickup.x,
      y: pickup.y
    })
  }

  // Local player.
  drawables.push({
    draw: () => {
      drawLocalDuelPlayer(ctx, sprites, duel.localPlayer, duel.elapsedSec)
    },
    reason: 'duel-local-player',
    sortY: duel.localPlayer.y,
    x: duel.localPlayer.x,
    y: duel.localPlayer.y
  })

  // Remote players (deduplicated against local clientId).
  for (const remote of remotePlayers) {
    if (remote.clientId === duel.localPlayer.clientId) continue
    drawables.push({
      draw: () => {
        drawRemoteDuelPlayer(ctx, sprites, remote, duel.elapsedSec)
      },
      reason: `duel-remote-player:${remote.clientId}`,
      sortY: remote.y,
      x: remote.x,
      y: remote.y
    })
  }

  for (const proj of duel.projectiles) {
    drawables.push({
      draw: () => {
        drawDuelProjectile(ctx, sprites, proj)
      },
      reason: `duel-projectile:${proj.id}`,
      sortY: proj.y + 18,
      x: proj.x,
      y: proj.y
    })
  }

  drawables.sort((a, b) => a.sortY - b.sortY)

  for (const entry of drawables) {
    if (!Number.isFinite(entry.x) || !Number.isFinite(entry.y)) {
      triggerChaos(duel.chaos, 0, 0, `${entry.reason}-nan`)
      continue
    }
    const ok = runChaosGuarded(duel.chaos, entry.x, entry.y, entry.reason, entry.draw)
    if (!ok) {
      drawFallbackChaosSticker(ctx, entry.x, entry.y - 24, 68)
    }
  }

  drawFxParticles(ctx, duel.fx)
  drawChaosParticles(ctx, duel.chaos)

  if (duel.eatPopup) {
    drawEatPopup(ctx, duel.eatPopup)
  }

  ctx.restore()

  // Warm sunset wash if session is nearing completion.
  if (sunsetAlpha > 0.005) {
    const grad = ctx.createLinearGradient(0, 0, 0, viewH)
    grad.addColorStop(0, `rgba(255, 112, 67, ${(sunsetAlpha * 1.15).toFixed(3)})`)
    grad.addColorStop(0.55, `rgba(255, 183, 77, ${(sunsetAlpha * 0.72).toFixed(3)})`)
    grad.addColorStop(1, `rgba(186, 62, 108, ${(sunsetAlpha * 0.85).toFixed(3)})`)
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, viewW, viewH)
  }

  // Crisp 1:1 Screen HUD.
  drawScorecardsHud(ctx, duel, remotePlayers, viewW, insets)
  drawPhaseOverlay(ctx, duel, remotePlayers, viewW, viewH, rematchHovered)

  // Touch ghost joystick & Attack button (mount button intentionally hidden in Duel).
  if (touchState?.active) {
    const layout = computeTouchControlsLayout(viewW, viewH, insets, false)
    if (touchState.joystickActive) {
      drawGhostJoystick(ctx, touchState)
    }
    drawDuelTouchAttackButton(ctx, duel, sprites, layout.attack, touchState.attackPressed)
  }
}

function drawGraphPaperGrid(
  ctx: CanvasRenderingContext2D,
  left: number,
  top: number,
  w: number,
  h: number
): void {
  const step = 64
  ctx.save()
  ctx.strokeStyle = 'rgba(116, 104, 82, 0.085)'
  ctx.lineWidth = 1
  const startX = Math.floor(left / step) * step
  const startY = Math.floor(top / step) * step
  ctx.beginPath()
  for (let x = startX; x <= left + w + step; x += step) {
    ctx.moveTo(x, top - step)
    ctx.lineTo(x, top + h + step)
  }
  for (let y = startY; y <= top + h + step; y += step) {
    ctx.moveTo(left - step, y)
    ctx.lineTo(left + w + step, y)
  }
  ctx.stroke()
  ctx.restore()
}

function drawArenaFloorAndBorder(ctx: CanvasRenderingContext2D): void {
  // Subtle cream-white cutout sheet for the playable arena.
  drawRoughCached(ctx, 'duel:arena-floor', (gen) =>
    gen.rectangle(
      -DUEL_ARENA_HALF_W,
      -DUEL_ARENA_HALF_H,
      DUEL_ARENA_W,
      DUEL_ARENA_H,
      roughOpts('#fffdf7', {
        fillStyle: 'solid',
        roughness: 1.2,
        stroke: 'none'
      })
    )
  )

  // Faint center arena dividing line and ring.
  ctx.save()
  ctx.globalAlpha = 0.25
  drawRoughCached(ctx, 'duel:center-line', (gen) =>
    gen.line(
      0,
      -DUEL_ARENA_HALF_H + 18,
      0,
      DUEL_ARENA_HALF_H - 18,
      roughOpts(undefined, {
        roughness: 1.2,
        stroke: '#746852',
        strokeLineDash: [14, 12],
        strokeWidth: 3
      })
    )
  )
  drawRoughCached(ctx, 'duel:center-ring', (gen) =>
    gen.circle(
      0,
      0,
      196,
      roughOpts(undefined, {
        roughness: 1.2,
        stroke: '#746852',
        strokeLineDash: [12, 10],
        strokeWidth: 3
      })
    )
  )
  ctx.restore()

  // Corner masking-tape strips for sketchbook craft charm!
  const corners: readonly { x: number; y: number; angle: number }[] = [
    { angle: -0.78, x: -DUEL_ARENA_HALF_W + 6, y: -DUEL_ARENA_HALF_H + 6 },
    { angle: 0.78, x: DUEL_ARENA_HALF_W - 6, y: -DUEL_ARENA_HALF_H + 6 },
    { angle: 0.78, x: -DUEL_ARENA_HALF_W + 6, y: DUEL_ARENA_HALF_H - 6 },
    { angle: -0.78, x: DUEL_ARENA_HALF_W - 6, y: DUEL_ARENA_HALF_H - 6 }
  ]
  for (const corner of corners) {
    ctx.save()
    ctx.translate(corner.x, corner.y)
    ctx.rotate(corner.angle)
    ctx.globalAlpha = 0.72
    drawRoughCached(ctx, 'duel:corner-tape', (gen) =>
      gen.rectangle(
        -38,
        -12,
        76,
        24,
        roughOpts('#f5e6b3', {
          fillStyle: 'solid',
          roughness: 1.1,
          stroke: 'rgba(116, 104, 82, 0.35)',
          strokeWidth: 1.8
        })
      )
    )
    ctx.restore()
  }

  // Bold dashed Rough.js ink border around the arena bounds.
  drawRoughCached(ctx, 'duel:arena-border', (gen) =>
    gen.rectangle(
      -DUEL_ARENA_HALF_W,
      -DUEL_ARENA_HALF_H,
      DUEL_ARENA_W,
      DUEL_ARENA_H,
      roughOpts(undefined, {
        bowing: 1.6,
        roughness: 1.35,
        stroke: INK_HEX,
        strokeLineDash: [22, 14],
        strokeWidth: 4.8
      })
    )
  )
}

function drawDuelPillar(
  ctx: CanvasRenderingContext2D,
  pillar: DuelPillar,
  pulseSec: number,
  elapsedSec: number
): void {
  const pulse = pulseSec > 0 ? Math.sin((pulseSec / 0.28) * Math.PI) * 0.18 : 0
  const idle = Math.sin(elapsedSec * 2.4 + pillar.x * 0.02) * 0.015
  const scaleX = 1 + pulse + idle
  const scaleY = 1 - pulse * 0.55 - idle * 0.5

  drawShadow(ctx, pillar.x, pillar.y + 8, pillar.radius * 1.12)

  ctx.save()
  ctx.translate(pillar.x, pillar.y)
  ctx.scale(scaleX, scaleY)

  // Soft outer bouncy ring halo.
  drawRoughCached(ctx, `duel:pillar-ring:${pillar.id}`, (gen) =>
    gen.circle(
      0,
      0,
      (pillar.radius + 7) * 2,
      roughOpts(undefined, {
        roughness: 1.2,
        stroke: pillar.fillColor,
        strokeLineDash: [10, 8],
        strokeWidth: 4
      })
    )
  )

  // Chunky raised paper bumper base.
  drawRoughCached(ctx, `duel:pillar-base:${pillar.id}`, (gen) =>
    gen.circle(
      0,
      0,
      pillar.radius * 2,
      roughOpts(pillar.fillColor, {
        fillWeight: 2.2,
        hachureGap: 4.2,
        roughness: 1.25,
        stroke: INK_HEX,
        strokeWidth: 3.4
      })
    )
  )

  // Inner concentric paper cap giving a pinball-bumper look!
  drawRoughCached(ctx, `duel:pillar-cap:${pillar.id}`, (gen) =>
    gen.circle(
      0,
      -2,
      pillar.radius * 1.18,
      roughOpts('#fffdf7', {
        fillStyle: 'solid',
        roughness: 1.05,
        stroke: INK_HEX,
        strokeWidth: 2.6
      })
    )
  )

  drawIcon(ctx, 'bounce', 0, -2, Math.round(pillar.radius * 0.65), INK_HEX)
  ctx.restore()
}

function drawDuelPickup(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteCache,
  pickup: DuelPickup,
  elapsedSec: number
): void {
  if (pickup.kind === 'chest') {
    const sprite = getStorySprite(sprites, pickup.assetId, 'chest')
    const bob = Math.sin(elapsedSec * 4.2 + pickup.x * 0.03) * 4.5
    const { h, w } = computeSpriteDrawSize(sprite, 74)
    drawShadow(ctx, pickup.x, pickup.y, w * 0.42)

    const pulse = 0.72 + 0.28 * Math.sin(elapsedSec * 4 + pickup.y * 0.02)
    ctx.save()
    ctx.translate(pickup.x, pickup.y)
    ctx.scale(Math.max(36, w * 0.56) / 48, 1)
    ctx.globalAlpha = 0.48 * pulse
    drawRoughCached(ctx, 'glow:chest', (gen) =>
      gen.ellipse(
        0,
        0,
        96,
        32,
        roughOpts('#f5c423', { fillWeight: 1.8, hachureGap: 4.5, stroke: 'none' })
      )
    )
    ctx.restore()

    ctx.save()
    ctx.translate(pickup.x, pickup.y - 4 + bob)
    ctx.rotate(Math.sin(elapsedSec * 3.1) * 0.04)
    ctx.drawImage(sprite, -w / 2, -h, w, h)
    ctx.restore()

    const twinkle = 0.45 + 0.55 * Math.abs(Math.sin(elapsedSec * 3.8 + pickup.x))
    ctx.save()
    ctx.globalAlpha = twinkle
    drawStarShape(ctx, pickup.x + w * 0.34, pickup.y - h * 0.88 + bob, 10, '#f5c423')
    ctx.restore()
    return
  }

  const sprite = getAssetSprite(sprites, pickup.assetId, 'food', 0)
  const bob = Math.sin(elapsedSec * 4.6 + pickup.x * 0.04) * 6
  const { h, w } = computeSpriteDrawSize(sprite, 56)
  const auraColor = pickup.foodEffect ? FOOD_EFFECT_COLORS[pickup.foodEffect] : '#f5c423'

  drawShadow(ctx, pickup.x, pickup.y, w * 0.34)
  ctx.save()
  ctx.translate(pickup.x, pickup.y)
  ctx.globalAlpha = 0.45
  drawRoughCached(ctx, `duel:food-aura:${auraColor}`, (gen) =>
    gen.ellipse(
      0,
      0,
      58,
      22,
      roughOpts(undefined, {
        roughness: 1.1,
        stroke: auraColor,
        strokeLineDash: [8, 6],
        strokeWidth: 3
      })
    )
  )
  ctx.restore()

  ctx.save()
  ctx.translate(pickup.x, pickup.y - 8 + bob)
  ctx.rotate(Math.sin(elapsedSec * 3.5 + pickup.x) * 0.08)
  ctx.drawImage(sprite, -w / 2, -h, w, h)
  ctx.restore()
}

function drawLocalDuelPlayer(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteCache,
  player: DuelLocalPlayer,
  elapsedSec: number
): void {
  const scale = getDuelPlayerScale(player)
  const sprite = getHeroSprite(sprites, player.heroAssetId, player.heroFallbackKey)
  const dims = computeSpriteDrawSize(sprite, BASE_ENTITY_PX * scale)

  drawPlayerSlotRing(ctx, player.x, player.y, player.color, dims.w * 0.48)
  drawShadow(ctx, player.x, player.y, dims.w * 0.38 * Math.max(0.55, 1 - player.hopHeight / 100))
  drawFoodAuras(
    ctx,
    player.x,
    player.y,
    player.hopHeight,
    player.vx,
    player.vy,
    player.foodEffect,
    dims.w,
    dims.h,
    elapsedSec
  )

  const speed = Math.hypot(player.vx, player.vy)
  const walkTilt =
    speed > 25 ? Math.sin(player.walkPhase) * 0.1 : Math.sin(elapsedSec * 2.5) * 0.025
  const isBouncy = player.foodEffect === 'bouncy'
  const squashX = player.hopHeight > 14 ? (isBouncy ? 0.88 : 0.94) : player.hopHeight > 3 ? 1.04 : 1
  const squashY = player.hopHeight > 14 ? (isBouncy ? 1.16 : 1.08) : player.hopHeight > 3 ? 0.96 : 1
  const ghostBob = player.foodEffect === 'ghost' ? 8 + Math.sin(elapsedSec * 4.5) * 6 : 0
  const invulnBlink = player.invulnSec > 0 && Math.floor(elapsedSec * 18) % 2 === 0 ? 0.55 : 1
  const alpha = (player.foodEffect === 'ghost' ? 0.55 : 1) * invulnBlink

  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(player.x, player.y - player.hopHeight - ghostBob)
  ctx.rotate(walkTilt)
  ctx.scale(player.facingX * squashX, squashY)
  drawSpriteTinted(ctx, sprite, dims.w, dims.h, player.hitFlashSec > 0)
  ctx.restore()

  if (player.hasCrown) {
    drawGoldenCrown(ctx, player.x, player.y - player.hopHeight - ghostBob - dims.h - 4, 18 * scale)
  }

  // Draw equipped weapon + swing swoosh arc.
  if (player.weapon) {
    const weaponSprite = getAssetSprite(
      sprites,
      player.weapon.assetId,
      'weapon',
      player.weapon.variantIndex
    )
    const wDims = computeSpriteDrawSize(weaponSprite, 58 * scale)
    if (player.swingTimerSec > 0 && player.weapon.kind === 'blunt') {
      const progress = Math.min(1, Math.max(0, 1 - player.swingTimerSec / 0.24))
      drawWeaponSwing(
        ctx,
        weaponSprite,
        player.x,
        player.y - player.hopHeight,
        player.swingAngle,
        progress,
        player.weapon.reachPx * (player.foodEffect === 'giant' ? 1.25 : 1),
        wDims,
        scale,
        player.color
      )
    } else {
      const recoil = player.swingTimerSec > 0 && player.weapon.kind === 'shooting' ? -10 * scale : 0
      ctx.save()
      ctx.translate(
        player.x + player.facingX * (dims.w * 0.44 + recoil),
        player.y - player.hopHeight - dims.h * 0.28 + Math.sin(elapsedSec * 4) * 3
      )
      ctx.scale(player.facingX, 1)
      ctx.rotate((player.weapon.kind === 'shooting' ? -0.06 : 0.22) + walkTilt * 0.8)
      ctx.drawImage(weaponSprite, -wDims.w / 2, -wDims.h * 0.72, wDims.w, wDims.h)
      ctx.restore()
    }
  }

  if (player.honkTimerSec > 0) {
    ctx.save()
    ctx.translate(
      player.x + player.facingX * 36,
      player.y - BASE_ENTITY_PX * scale - 16 - (0.45 - player.honkTimerSec) * 40
    )
    drawRoughCached(ctx, 'fx:honk-bubble', (gen) =>
      gen.circle(0, 0, 28, roughOpts('#fffdf7', { fillStyle: 'solid', strokeWidth: 2.8 }))
    )
    drawIcon(ctx, 'note', 0, 0, 18, INK_HEX)
    ctx.restore()
  }

  drawPlayerNameTag(
    ctx,
    player.x,
    player.y - dims.h - player.hopHeight - ghostBob - (player.hasCrown ? 28 : 10),
    player.playerName,
    player.color
  )
}

function drawRemoteDuelPlayer(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteCache,
  remote: RemotePlayerState,
  elapsedSec: number
): void {
  const scale = getDuelPlayerScale(remote)
  const sprite = remote.heroAssetId
    ? getAssetSprite(sprites, remote.heroAssetId, 'character', remote.slotIndex)
    : getHeroSprite(
        sprites,
        null,
        remote.slotIndex % 3 === 1 ? 'chaton' : remote.slotIndex % 3 === 2 ? 'robot' : 'patate'
      )
  const dims = computeSpriteDrawSize(sprite, BASE_ENTITY_PX * scale)

  drawPlayerSlotRing(ctx, remote.x, remote.y, remote.color, dims.w * 0.48)
  drawShadow(ctx, remote.x, remote.y, dims.w * 0.38 * Math.max(0.55, 1 - remote.hopHeight / 100))
  drawFoodAuras(
    ctx,
    remote.x,
    remote.y,
    remote.hopHeight,
    remote.vx,
    remote.vy,
    remote.foodEffect,
    dims.w,
    dims.h,
    elapsedSec
  )

  const speed = Math.hypot(remote.vx, remote.vy)
  const walkTilt =
    speed > 25
      ? Math.sin(elapsedSec * 12 + remote.slotIndex) * 0.1
      : Math.sin(elapsedSec * 2.5) * 0.025
  const ghostBob = remote.foodEffect === 'ghost' ? 8 + Math.sin(elapsedSec * 4.5) * 6 : 0
  const alpha = remote.foodEffect === 'ghost' ? 0.55 : 1

  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(remote.x, remote.y - remote.hopHeight - ghostBob)
  ctx.rotate(walkTilt)
  ctx.scale(remote.facingX, 1)
  ctx.drawImage(sprite, -dims.w / 2, -dims.h, dims.w, dims.h)
  ctx.restore()

  if (remote.hasCrown) {
    drawGoldenCrown(ctx, remote.x, remote.y - remote.hopHeight - ghostBob - dims.h - 4, 18 * scale)
  }

  if (remote.weaponAssetId) {
    const weaponSprite = getAssetSprite(sprites, remote.weaponAssetId, 'weapon', remote.slotIndex)
    const wDims = computeSpriteDrawSize(weaponSprite, 58 * scale)
    if (remote.swingPhase > 0.02) {
      const swingAngle = remote.facingX === 1 ? 0 : Math.PI
      drawWeaponSwing(
        ctx,
        weaponSprite,
        remote.x,
        remote.y - remote.hopHeight,
        swingAngle,
        Math.min(1, remote.swingPhase),
        82 * scale,
        wDims,
        scale,
        remote.color
      )
    } else {
      ctx.save()
      ctx.translate(
        remote.x + remote.facingX * dims.w * 0.44,
        remote.y - remote.hopHeight - dims.h * 0.28 + Math.sin(elapsedSec * 4 + 1) * 3
      )
      ctx.scale(remote.facingX, 1)
      ctx.rotate(0.22 + walkTilt * 0.8)
      ctx.drawImage(weaponSprite, -wDims.w / 2, -wDims.h * 0.72, wDims.w, wDims.h)
      ctx.restore()
    }
  }

  drawPlayerNameTag(
    ctx,
    remote.x,
    remote.y - dims.h - remote.hopHeight - ghostBob - (remote.hasCrown ? 28 : 10),
    remote.playerName,
    remote.color
  )
}

function drawPlayerSlotRing(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string,
  radiusX: number
): void {
  const scale = Math.max(0.45, radiusX / 48)
  ctx.save()
  ctx.translate(x, y + 2)
  ctx.scale(scale, scale * 0.42)
  ctx.globalAlpha = 0.85
  drawRoughCached(ctx, `duel:slot-ring:${color}`, (gen) =>
    gen.circle(
      0,
      0,
      96,
      roughOpts(undefined, {
        roughness: 1.1,
        stroke: color,
        strokeWidth: 7.5
      })
    )
  )
  ctx.restore()
}

function drawWeaponSwing(
  ctx: CanvasRenderingContext2D,
  weaponSprite: HTMLCanvasElement | HTMLImageElement,
  x: number,
  y: number,
  swingAngle: number,
  progress: number,
  reachPx: number,
  wDims: { w: number; h: number },
  scale: number,
  tintColor: string
): void {
  const sweepOffset = -1.25 + progress * 2.5
  const drawAngle = swingAngle + sweepOffset
  const dist = 34 * scale
  const swingR = reachPx * 0.86

  ctx.save()
  ctx.translate(x, y - 26 * scale)
  ctx.rotate(drawAngle - 0.35)
  ctx.scale(swingR / 100, swingR / 100)
  ctx.globalAlpha = Math.max(0.28, 1 - progress * 0.55)
  drawRoughCached(ctx, `duel:swing-arc:${tintColor}`, (gen) =>
    gen.arc(
      0,
      0,
      200,
      200,
      -1.05,
      0.35,
      false,
      roughOpts(undefined, {
        roughness: 1.25,
        stroke: tintColor,
        strokeWidth: 11
      })
    )
  )
  ctx.restore()

  ctx.save()
  ctx.translate(x + Math.cos(drawAngle) * dist, y - 26 * scale + Math.sin(drawAngle) * dist)
  ctx.rotate(drawAngle + Math.PI / 4)
  ctx.drawImage(weaponSprite, -wDims.w / 2, -wDims.h * 0.8, wDims.w, wDims.h)
  ctx.restore()
}

function drawFoodAuras(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  hopHeight: number,
  vx: number,
  vy: number,
  effect: FoodEffect | null,
  heroW: number,
  heroH: number,
  elapsedSec: number
): void {
  if (!effect) return
  if (effect === 'fire') {
    const flicker = 0.92 + Math.sin(elapsedSec * 16) * 0.08
    ctx.save()
    ctx.translate(x, y - heroH * 0.35)
    ctx.scale((heroW * 0.62 * flicker) / 60, (heroH * 0.56 * flicker) / 60)
    drawRoughCached(ctx, 'aura:fire-glow', (gen) =>
      gen.circle(
        0,
        0,
        120,
        roughOpts('rgba(242, 100, 25, 0.24)', {
          fillWeight: 2.2,
          hachureGap: 6,
          stroke: 'none'
        })
      )
    )
    ctx.restore()
  } else if (effect === 'freeze') {
    const pulse = 1 + Math.sin(elapsedSec * 4.5) * 0.03
    const ringRadius = FREEZE_AURA_RADIUS_PX * 0.6 * pulse
    ctx.save()
    ctx.translate(x, y - 12)
    ctx.save()
    ctx.rotate(elapsedSec * 0.4)
    ctx.scale(ringRadius / 100, ringRadius / 100)
    drawRoughCached(ctx, 'aura:freeze-ring', (gen) =>
      gen.circle(
        0,
        0,
        200,
        roughOpts('rgba(78, 197, 241, 0.1)', {
          fillStyle: 'solid',
          roughness: 1.05,
          stroke: 'rgba(78, 197, 241, 0.7)',
          strokeLineDash: [14, 10],
          strokeWidth: 3.4
        })
      )
    )
    ctx.restore()
    ctx.restore()
  } else if (effect === 'rainbow') {
    const color =
      RAINBOW_AURA_COLORS[Math.floor(elapsedSec * 10) % RAINBOW_AURA_COLORS.length] ?? '#ffca3a'
    ctx.save()
    ctx.translate(x, y)
    ctx.scale((heroW * 0.5) / 50, (heroW * 0.21) / 50)
    drawRoughCached(ctx, `aura:rainbow-ring:${color}`, (gen) =>
      gen.circle(0, 0, 100, roughOpts(undefined, { stroke: color, strokeWidth: 7 }))
    )
    ctx.restore()
  } else if (effect === 'turbo' && Math.hypot(vx, vy) > 45) {
    const moveAngle = Math.atan2(vy, vx)
    ctx.save()
    ctx.translate(x, y - heroH * 0.42 - hopHeight)
    ctx.rotate(moveAngle)
    for (let i = 0; i < 3; i++) {
      const offset = -24 - i * 16 - ((elapsedSec * 90) % 14)
      ctx.save()
      ctx.translate(offset, 0)
      drawRoughCached(ctx, 'aura:turbo-chevron', (gen) =>
        gen.linearPath(
          [
            [0, -14],
            [11, 0],
            [0, 14]
          ],
          roughOpts(undefined, {
            roughness: 1.1,
            stroke: 'rgba(245, 196, 35, 0.85)',
            strokeWidth: 3.4
          })
        )
      )
      ctx.restore()
    }
    ctx.restore()
  }
}

function drawDuelProjectile(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteCache,
  proj: DuelProjectile
): void {
  if (proj.kind === 'fireball') {
    const angle = Math.atan2(proj.vy, proj.vx)
    drawShadow(ctx, proj.x, proj.y + 18, 13)
    ctx.save()
    ctx.translate(proj.x, proj.y)
    ctx.rotate(angle)
    ctx.fillStyle = 'rgba(255, 107, 0, 0.35)'
    ctx.beginPath()
    ctx.arc(0, 0, 22, 0, Math.PI * 2)
    ctx.fill()
    drawRoughCached(ctx, 'fx:fireball-body', (gen) =>
      gen.polygon(
        [
          [17, 0],
          [8, -11],
          [-6, -9],
          [-22, 0],
          [-6, 9],
          [8, 11]
        ],
        roughOpts('#f26419', { hachureGap: 3, strokeWidth: 2.4 })
      )
    )
    drawRoughCached(ctx, 'fx:fireball-core', (gen) =>
      gen.circle(
        4,
        0,
        13,
        roughOpts('#ffe066', {
          fillStyle: 'solid',
          roughness: 0.9,
          stroke: '#f26419',
          strokeWidth: 1.6
        })
      )
    )
    ctx.restore()
    return
  }

  const sprite = getThrowableSprite(sprites, proj.assetId, proj.variantIndex)
  const size = proj.powerCharged ? 42 : 34
  drawShadow(ctx, proj.x, proj.y + 16, size * 0.32)
  ctx.save()
  ctx.translate(proj.x, proj.y)
  ctx.rotate(proj.spinAngle)
  ctx.drawImage(sprite, -size / 2, -size / 2, size, size)
  ctx.restore()
}

function drawPlayerNameTag(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  name: string,
  color: string
): void {
  const shortName = name.length > 14 ? `${name.slice(0, 13)}…` : name
  ctx.save()
  ctx.font = `18px ${HAND_FONT}`
  const textW = ctx.measureText(shortName).width
  const pillW = Math.round(textW + 22)
  const pillH = 26
  ctx.translate(x, y)
  ctx.save()
  ctx.translate(-pillW / 2, -pillH / 2)
  drawRoughCached(ctx, `duel:nametag:${String(pillW)}:${color}`, (gen) =>
    gen.rectangle(
      0,
      0,
      pillW,
      pillH,
      roughOpts('#fffdf7', { fillStyle: 'solid', stroke: color, strokeWidth: 2.6 })
    )
  )
  ctx.restore()
  ctx.fillStyle = INK_HEX
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(shortName, 0, 1)
  ctx.restore()
}

function drawScorecardsHud(
  ctx: CanvasRenderingContext2D,
  duel: DuelSimulation,
  remotePlayers: readonly RemotePlayerState[],
  viewW: number,
  insets: SafeAreaInsets
): void {
  const cards = buildScorecardEntries(duel, remotePlayers)
  if (cards.length === 0) return

  const isNarrow = viewW < 600
  const maxCardW = isNarrow
    ? Math.floor((viewW - 24 - (cards.length - 1) * 6) / Math.min(cards.length, 2))
    : 194
  const cardW = Math.max(132, Math.min(isNarrow ? 176 : 198, maxCardW))
  const cardH = isNarrow ? 58 : 66
  const gap = isNarrow ? 8 : 12
  const topY = Math.max(10, insets.top + 8)

  // Wrap into two rows on very narrow phones when 3–4 players are connected.
  const perRow = isNarrow && cards.length > 2 ? 2 : cards.length
  const rows: DuelPlayerScore[][] = []
  for (let i = 0; i < cards.length; i += perRow) {
    rows.push(cards.slice(i, i + perRow))
  }

  ctx.save()
  rows.forEach((row, rowIdx) => {
    const rowW = row.length * cardW + (row.length - 1) * gap
    const startX = viewW / 2 - rowW / 2
    const y = topY + rowIdx * (cardH + 6)

    row.forEach((score, colIdx) => {
      const x = startX + colIdx * (cardW + gap)
      drawSingleScorecard(ctx, score, x, y, cardW, cardH)
    })
  })

  // Round badge neatly below the scorecards during active rounds.
  if (duel.phase === 'countdown' || duel.phase === 'fighting' || duel.phase === 'round_over') {
    const label = FR.multiplayer.duelRoundLabel(duel.roundNumber)
    const badgeY = topY + rows.length * (cardH + 6) + 12
    ctx.font = `17px ${HAND_FONT}`
    const pillW = Math.round(ctx.measureText(label).width + 28)
    const pillH = 26
    ctx.save()
    ctx.translate(viewW / 2 - pillW / 2, badgeY - pillH / 2)
    drawRoughCached(ctx, `duel:round-pill:${String(pillW)}`, (gen) =>
      gen.rectangle(
        0,
        0,
        pillW,
        pillH,
        roughOpts('#fff4cc', { fillStyle: 'solid', strokeWidth: 2.2 })
      )
    )
    ctx.restore()
    ctx.fillStyle = INK_HEX
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(label, viewW / 2, badgeY + 1)
  }

  ctx.restore()
}

function drawSingleScorecard(
  ctx: CanvasRenderingContext2D,
  score: DuelPlayerScore,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  const safeName =
    score.playerName.length > 11 ? `${score.playerName.slice(0, 10)}…` : score.playerName

  ctx.save()
  ctx.translate(x, y)

  // Card backing with colored slot border.
  drawRoughCached(ctx, `duel:scorecard:${String(w)}:${String(h)}:${score.color}`, (gen) =>
    gen.rectangle(
      0,
      0,
      w,
      h,
      roughOpts('#fffdf7', {
        fillStyle: 'solid',
        roughness: 1.05,
        stroke: score.color,
        strokeWidth: 3.4
      })
    )
  )

  // Small colored header dot + player name.
  drawRoughCached(ctx, `duel:score-dot:${score.color}`, (gen) =>
    gen.circle(15, 19, 12, roughOpts(score.color, { fillStyle: 'solid', strokeWidth: 2 }))
  )

  ctx.fillStyle = INK_HEX
  ctx.font = `${h < 62 ? '18' : '20'}px ${HAND_FONT}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(safeName, 27, 19)

  // Golden round trophy stars at top-right.
  const starSize = h < 62 ? 12 : 14
  for (let i = 0; i < DUEL_ROUNDS_TO_WIN; i++) {
    const filled = i < score.roundsWon
    const sx = w - 16 - (DUEL_ROUNDS_TO_WIN - 1 - i) * (starSize * 1.45)
    drawRoughStarPip(ctx, sx, 19, starSize, filled)
  }

  // Five red/empty Rough.js heart pips along bottom row.
  const heartStep = Math.min(26, (w - 28) / DUEL_HEARTS_MAX)
  const heartStartX = 18
  const heartY = h - 18
  for (let i = 0; i < DUEL_HEARTS_MAX; i++) {
    const filled = i < score.hearts
    drawRoughHeartPip(ctx, heartStartX + i * heartStep, heartY, 18, filled)
  }

  ctx.restore()
}

function drawRoughHeartPip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  filled: boolean
): void {
  const scale = size / 24
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)
  drawRoughCached(ctx, `duel:heart:${filled ? 'full' : 'empty'}`, (gen) =>
    gen.path(
      'M0 8.5C-11 1-11.5-8.5-4.5-9.5C-1.5-9.8 0-7 0-5.5C0-7 1.5-9.8 4.5-9.5C11.5-8.5 11 1 0 8.5Z',
      roughOpts(filled ? '#df3b2c' : '#f1ede3', {
        fillStyle: 'solid',
        roughness: 0.9,
        stroke: filled ? INK_HEX : 'rgba(43, 41, 45, 0.38)',
        strokeWidth: 2
      })
    )
  )
  ctx.restore()
}

function drawRoughStarPip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  filled: boolean
): void {
  const scale = size / 24
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)
  drawRoughCached(ctx, `duel:trophy-star:${filled ? 'gold' : 'empty'}`, (gen) => {
    const pts: [number, number][] = []
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? 15 : 6.8
      const angle = (i * Math.PI) / 5 - Math.PI / 2
      pts.push([Math.cos(angle) * r, Math.sin(angle) * r])
    }
    return gen.polygon(
      pts,
      roughOpts(filled ? '#f5c423' : '#f1ede3', {
        fillStyle: 'solid',
        roughness: 0.95,
        stroke: filled ? INK_HEX : 'rgba(43, 41, 45, 0.38)',
        strokeWidth: 2
      })
    )
  })
  ctx.restore()
}

function drawPhaseOverlay(
  ctx: CanvasRenderingContext2D,
  duel: DuelSimulation,
  remotePlayers: readonly RemotePlayerState[],
  viewW: number,
  viewH: number,
  rematchHovered: boolean
): void {
  if (duel.phase === 'waiting') {
    const bannerW = Math.min(440, viewW - 36)
    const bannerH = duel.roomCode ? 104 : 72
    const cx = viewW / 2
    const cy = viewH * 0.5

    ctx.save()
    ctx.translate(cx - bannerW / 2, cy - bannerH / 2)
    drawRoughCached(ctx, `duel:waiting-card:${String(bannerW)}:${String(bannerH)}`, (gen) =>
      gen.rectangle(
        0,
        0,
        bannerW,
        bannerH,
        roughOpts('#fffdf7', { fillStyle: 'solid', strokeWidth: 3.4 })
      )
    )
    ctx.restore()

    ctx.save()
    ctx.fillStyle = INK_HEX
    ctx.font = `${viewW < 460 ? '24' : '30'}px ${HAND_FONT}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(FR.multiplayer.duelWaiting, cx, duel.roomCode ? cy - 18 : cy)

    if (duel.roomCode) {
      const codeLabel = FR.multiplayer.roomBadge(duel.roomCode)
      ctx.font = `22px ${HAND_FONT}`
      const badgeW = Math.round(ctx.measureText(codeLabel).width + 32)
      const badgeH = 34
      ctx.save()
      ctx.translate(cx - badgeW / 2, cy + 20 - badgeH / 2)
      drawRoughCached(ctx, `duel:room-badge:${String(badgeW)}`, (gen) =>
        gen.rectangle(
          0,
          0,
          badgeW,
          badgeH,
          roughOpts('#f5c423', { fillStyle: 'solid', strokeWidth: 2.6 })
        )
      )
      ctx.restore()
      ctx.fillText(codeLabel, cx, cy + 21)
    }
    ctx.restore()
    return
  }

  if (duel.phase === 'countdown') {
    const whole = Math.ceil(duel.countdownSec)
    const text = whole > 0 ? String(whole) : FR.multiplayer.duelCountdownGo
    const frac = duel.countdownSec > 0 ? duel.countdownSec - Math.floor(duel.countdownSec) : 0
    const popScale = 1 + frac * 0.35
    drawBigPopText(ctx, viewW / 2, viewH * 0.5, text, whole > 0 ? '#f5c423' : '#df3b2c', popScale)
    return
  }

  if (duel.phase === 'fighting' && duel.goFlashSec > 0) {
    const alpha = Math.min(1, duel.goFlashSec / 0.45)
    ctx.save()
    ctx.globalAlpha = alpha
    drawBigPopText(
      ctx,
      viewW / 2,
      viewH * 0.5,
      FR.multiplayer.duelCountdownGo,
      '#df3b2c',
      1 + (1 - alpha) * 0.25
    )
    ctx.restore()
    return
  }

  if (duel.phase === 'round_over') {
    const winnerName = resolvePlayerName(duel, remotePlayers, duel.roundWinnerId)
    const text = FR.multiplayer.duelRoundWin(winnerName)
    drawBannerCard(ctx, viewW / 2, viewH * 0.5, text, '#ffe066', viewW)
    return
  }

  if (duel.phase === 'match_over') {
    const winnerName = resolvePlayerName(duel, remotePlayers, duel.matchWinnerId)
    const text = FR.multiplayer.duelMatchWin(winnerName)
    const isCompact = viewH < 460
    const cx = viewW / 2
    const cy = viewH * 0.5 - (isCompact ? 16 : 22)

    // Semi-translucent cream wash behind podium.
    ctx.save()
    ctx.fillStyle = 'rgba(250, 245, 232, 0.55)'
    ctx.fillRect(0, 0, viewW, viewH)
    ctx.restore()

    drawGoldenCrown(ctx, cx, cy - (isCompact ? 50 : 62), isCompact ? 38 : 48)
    drawBannerCard(ctx, cx, cy, text, '#f5c423', viewW)

    // Clickable/tappable "Revanche !" Rough.js button.
    const btn = computeDuelRematchButtonRect(viewW, viewH)
    const fill = rematchHovered ? '#ffe066' : '#f5c423'
    const yOffset = rematchHovered ? -2 : 0
    ctx.save()
    ctx.translate(btn.x, btn.y + yOffset)
    drawRoughCached(ctx, `duel:rematch-btn:${String(btn.w)}:${String(btn.h)}:${fill}`, (gen) =>
      gen.rectangle(
        0,
        0,
        btn.w,
        btn.h,
        roughOpts(fill, { fillStyle: 'solid', roughness: 1.15, strokeWidth: 3.4 })
      )
    )
    ctx.fillStyle = INK_HEX
    ctx.font = `${isCompact ? '24' : '28'}px ${HAND_FONT}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(FR.multiplayer.duelRematch, btn.w / 2, btn.h / 2 + 1)
    ctx.restore()
  }
}

function drawBigPopText(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  fillColor: string,
  scale: number
): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)
  ctx.font = `${text.length > 2 ? '84' : '128'}px ${HAND_FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = INK_HEX
  ctx.lineWidth = 12
  ctx.strokeText(text, 0, 0)
  ctx.fillStyle = fillColor
  ctx.fillText(text, 0, 0)
  ctx.restore()
}

function drawBannerCard(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  text: string,
  accentColor: string,
  viewW: number
): void {
  ctx.save()
  const fontSize = viewW < 480 ? 26 : 36
  ctx.font = `${String(fontSize)}px ${HAND_FONT}`
  const cardW = Math.min(viewW - 32, Math.max(260, Math.round(ctx.measureText(text).width + 64)))
  const cardH = fontSize + 40
  ctx.translate(cx - cardW / 2, cy - cardH / 2)
  drawRoughCached(ctx, `duel:banner:${String(cardW)}:${String(cardH)}:${accentColor}`, (gen) =>
    gen.rectangle(
      0,
      0,
      cardW,
      cardH,
      roughOpts('#fffdf7', {
        fillStyle: 'solid',
        roughness: 1.15,
        stroke: INK_HEX,
        strokeWidth: 3.6
      })
    )
  )
  drawRoughCached(ctx, `duel:banner-stripe:${String(cardW)}:${accentColor}`, (gen) =>
    gen.rectangle(
      8,
      cardH - 12,
      cardW - 16,
      6,
      roughOpts(accentColor, { fillStyle: 'solid', stroke: 'none' })
    )
  )
  ctx.fillStyle = INK_HEX
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, cardW / 2, cardH / 2 - 2)
  ctx.restore()
}

function buildScorecardEntries(
  duel: DuelSimulation,
  remotePlayers: readonly RemotePlayerState[]
): DuelPlayerScore[] {
  if (duel.scores.length > 0) {
    return duel.scores
  }
  const list: DuelPlayerScore[] = [
    {
      clientId: duel.localPlayer.clientId,
      color: duel.localPlayer.color,
      hearts: duel.localPlayer.hearts,
      invulnUntilMs: 0,
      playerName: duel.localPlayer.playerName,
      roundsWon: duel.localPlayer.roundsWon
    }
  ]
  for (const remote of remotePlayers) {
    if (remote.clientId === duel.localPlayer.clientId) continue
    list.push({
      clientId: remote.clientId,
      color: remote.color,
      hearts: DUEL_HEARTS_MAX,
      invulnUntilMs: 0,
      playerName: remote.playerName,
      roundsWon: 0
    })
  }
  return list
}

function resolvePlayerName(
  duel: DuelSimulation,
  remotePlayers: readonly RemotePlayerState[],
  clientId: string | null
): string {
  if (!clientId) return duel.localPlayer.playerName
  const score = duel.scores.find((s) => s.clientId === clientId)
  if (score) return score.playerName
  if (duel.localPlayer.clientId === clientId) return duel.localPlayer.playerName
  const remote = remotePlayers.find((r) => r.clientId === clientId)
  return remote?.playerName ?? duel.localPlayer.playerName
}

function drawGhostJoystick(ctx: CanvasRenderingContext2D, touch: TouchOverlayState): void {
  const vec = computeJoystickVector(
    touch.joystickAnchorX,
    touch.joystickAnchorY,
    touch.joystickCurrentX,
    touch.joystickCurrentY
  )

  ctx.save()
  ctx.save()
  ctx.translate(touch.joystickAnchorX, touch.joystickAnchorY)
  ctx.globalAlpha = 0.68
  drawRoughCached(ctx, 'touch:joy-outer', (gen) =>
    gen.circle(
      0,
      0,
      JOYSTICK_OUTER_RADIUS_PX * 2,
      roughOpts('#fffdf7', {
        fillStyle: 'solid',
        roughness: 1.1,
        stroke: INK_HEX,
        strokeWidth: 2.6
      })
    )
  )
  ctx.globalAlpha = vec.inDeadzone ? 0.55 : 0.3
  drawRoughCached(ctx, 'touch:joy-deadzone', (gen) =>
    gen.circle(
      0,
      0,
      JOYSTICK_DEADZONE_RADIUS_PX * 2,
      roughOpts(undefined, {
        roughness: 0.9,
        stroke: INK_HEX,
        strokeLineDash: [6, 5],
        strokeWidth: 2
      })
    )
  )
  ctx.restore()

  const knobX = touch.joystickAnchorX + vec.clampedDx
  const knobY = touch.joystickAnchorY + vec.clampedDy
  ctx.save()
  ctx.translate(knobX, knobY)
  ctx.globalAlpha = 0.9
  drawRoughCached(ctx, 'touch:joy-knob', (gen) =>
    gen.circle(
      0,
      0,
      JOYSTICK_KNOB_RADIUS_PX * 2,
      roughOpts('#f5c423', { fillStyle: 'solid', strokeWidth: 2.8 })
    )
  )
  if (!vec.inDeadzone) {
    ctx.rotate(Math.atan2(vec.clampedDy, vec.clampedDx))
    drawRoughCached(ctx, 'touch:joy-arrow', (gen) =>
      gen.polygon(
        [
          [11, 0],
          [-6, -8],
          [-3, 0],
          [-6, 8]
        ],
        roughOpts(INK_HEX, { fillStyle: 'solid', strokeWidth: 1.6 })
      )
    )
  }
  ctx.restore()
  ctx.restore()
}

function drawDuelTouchAttackButton(
  ctx: CanvasRenderingContext2D,
  duel: DuelSimulation,
  sprites: SpriteCache,
  attack: { cx: number; cy: number; radius: number },
  attackPressed: boolean
): void {
  const offset = attackPressed ? 2 : 0
  const fill = attackPressed ? '#f5c423' : '#fffdf7'
  ctx.save()
  ctx.translate(attack.cx, attack.cy + offset)
  if (!attackPressed) {
    ctx.save()
    ctx.translate(0, 4)
    ctx.scale(attack.radius / 40, attack.radius / 40)
    ctx.globalAlpha = 0.24
    drawRoughCached(ctx, 'touch:circle-shadow', (gen) =>
      gen.circle(0, 0, 80, roughOpts(INK_HEX, { fillStyle: 'solid', stroke: 'none' }))
    )
    ctx.restore()
  }
  ctx.globalAlpha = 0.95
  drawRoughCached(ctx, `touch:btn-attack:${fill}`, (gen) =>
    gen.circle(0, 0, attack.radius * 2, roughOpts(fill, { fillStyle: 'solid', strokeWidth: 3 }))
  )
  const weapon = duel.localPlayer.weapon
  if (weapon) {
    const wSprite = getAssetSprite(sprites, weapon.assetId, 'weapon', weapon.variantIndex)
    const rawDims = getSpriteDimensions(wSprite)
    const aspect = rawDims.w > 0 && rawDims.h > 0 ? rawDims.w / rawDims.h : 1
    const drawW = aspect >= 1 ? 46 : 46 * aspect
    const drawH = aspect >= 1 ? 46 / aspect : 46
    ctx.drawImage(wSprite, -drawW / 2, -drawH / 2, drawW, drawH)
  } else {
    drawIcon(ctx, 'star', 0, 0, 30, INK_HEX)
  }
  ctx.restore()
}

function drawEatPopup(
  ctx: CanvasRenderingContext2D,
  popup: NonNullable<DuelSimulation['eatPopup']>
): void {
  const alpha = Math.min(1, popup.remainingSec / 0.35)
  const color = FOOD_EFFECT_COLORS[popup.effect]
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.font = `28px ${HAND_FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = INK_HEX
  ctx.lineWidth = 6
  ctx.strokeText(popup.label, popup.x, popup.y)
  ctx.fillStyle = color
  ctx.fillText(popup.label, popup.x, popup.y)
  ctx.restore()
}

function drawFxParticles(ctx: CanvasRenderingContext2D, fx: readonly FxParticle[]): void {
  for (const p of fx) {
    const alpha = Math.max(0, Math.min(1, p.lifeSec / p.maxLifeSec))
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.translate(p.x, p.y)
    ctx.rotate(p.rotation)

    if (p.shape === 'confetti') {
      const scale = p.size / 18
      ctx.scale(scale, scale)
      drawRoughCached(ctx, `fx:confetti:${p.color}`, (gen) =>
        gen.rectangle(
          -9,
          -6,
          18,
          12,
          roughOpts(p.color, { hachureGap: 3, roughness: 1.1, strokeWidth: 1.6 })
        )
      )
    } else if (p.shape === 'circle') {
      const r = p.size * (1.2 - alpha * 0.3)
      const scale = Math.max(0.25, r / 12)
      ctx.scale(scale, scale)
      drawRoughCached(ctx, `fx:circle:${p.color}`, (gen) =>
        gen.circle(
          0,
          0,
          24,
          roughOpts(p.color, { hachureGap: 3.5, roughness: 1.1, stroke: p.color, strokeWidth: 1.8 })
        )
      )
    } else if (p.shape === 'ring') {
      const expand = 1 + (1 - alpha) * 1.4
      const scale = Math.max(0.25, (p.size * expand) / 48)
      ctx.scale(scale, scale)
      drawRoughCached(ctx, `fx:ring:${p.color}`, (gen) =>
        gen.circle(
          0,
          0,
          96,
          roughOpts(undefined, { roughness: 1.2, stroke: p.color, strokeWidth: 3.2 })
        )
      )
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
  const scale = size / 24
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)
  drawRoughCached(ctx, `star:${color}`, (gen) => {
    const pts: [number, number][] = []
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? 24 : 10.8
      const angle = (i * Math.PI) / 5 - Math.PI / 2
      pts.push([Math.cos(angle) * r, Math.sin(angle) * r])
    }
    return gen.polygon(pts, roughOpts(color, { strokeWidth: 2.2 }))
  })
  ctx.restore()
}

function drawGoldenCrown(ctx: CanvasRenderingContext2D, x: number, y: number, halfW: number): void {
  const scale = halfW / 32
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)
  drawRoughCached(ctx, 'world:crown-body', (gen) =>
    gen.polygon(
      [
        [-32, 0],
        [-27.2, -25],
        [-10.2, -10.5],
        [0, -28.8],
        [10.2, -10.5],
        [27.2, -25],
        [32, 0]
      ],
      roughOpts('#f5c423')
    )
  )
  drawRoughCached(ctx, 'world:crown-ruby', (gen) =>
    gen.circle(0, -7.5, 9, roughOpts('#df3b2c', { strokeWidth: 2 }))
  )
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

function drawSpriteTinted(
  targetCtx: CanvasRenderingContext2D,
  sprite: HTMLCanvasElement | HTMLImageElement,
  w: number,
  h: number,
  whiteFlash: boolean
): void {
  targetCtx.drawImage(sprite, -w / 2, -h, w, h)
  if (!whiteFlash || !flashCanvasCache?.ctx) return
  const fw = flashCanvasCache.canvas.width
  const fh = flashCanvasCache.canvas.height
  const fctx = flashCanvasCache.ctx
  fctx.clearRect(0, 0, fw, fh)
  fctx.globalCompositeOperation = 'source-over'
  fctx.drawImage(sprite, 0, 0, fw, fh)
  fctx.globalCompositeOperation = 'source-in'
  fctx.fillStyle = 'rgba(255, 253, 245, 0.85)'
  fctx.fillRect(0, 0, fw, fh)
  fctx.globalCompositeOperation = 'source-over'
  targetCtx.drawImage(flashCanvasCache.canvas, -w / 2, -h, w, h)
}

function getSpriteDimensions(sprite: HTMLCanvasElement | HTMLImageElement): {
  w: number
  h: number
} {
  if ('naturalWidth' in sprite) {
    return {
      h: sprite.naturalHeight || sprite.height,
      w: sprite.naturalWidth || sprite.width
    }
  }
  return { h: sprite.height, w: sprite.width }
}

function computeSpriteDrawSize(
  sprite: HTMLCanvasElement | HTMLImageElement,
  baseSize: number
): { w: number; h: number } {
  const dims = getSpriteDimensions(sprite)
  const rawAspect = dims.w > 0 && dims.h > 0 ? dims.w / dims.h : 1
  const aspect = Math.min(3.2, Math.max(0.45, rawAspect))
  if (aspect >= 1) {
    const w = baseSize * Math.min(1.5, Math.sqrt(aspect))
    return { h: w / aspect, w }
  }
  const h = baseSize * Math.min(1.25, Math.sqrt(1 / aspect))
  return { h, w: h * aspect }
}

function getOrCreatePaperPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (paperPatternCache.has(ctx)) {
    return paperPatternCache.get(ctx) ?? null
  }
  if (typeof document === 'undefined') {
    paperPatternCache.set(ctx, null)
    return null
  }
  const tile = document.createElement('canvas')
  tile.width = PAPER_TILE_SIZE
  tile.height = PAPER_TILE_SIZE
  const tctx = tile.getContext('2d')
  if (!tctx) {
    paperPatternCache.set(ctx, null)
    return null
  }
  for (let i = 0; i < 420; i++) {
    const px = Math.random() * PAPER_TILE_SIZE
    const py = Math.random() * PAPER_TILE_SIZE
    const alpha = (0.02 + Math.random() * 0.035).toFixed(3)
    tctx.fillStyle =
      Math.random() < 0.5 ? `rgba(120,100,72,${alpha})` : `rgba(255,255,255,${alpha})`
    tctx.fillRect(px, py, 2, 2)
  }
  const pattern = ctx.createPattern(tile, 'repeat')
  paperPatternCache.set(ctx, pattern)
  return pattern
}
