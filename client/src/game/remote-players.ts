// Interpolated remote player state store plus Rough.js canvas rendering and edge wayfinders.
import { clampDt, type RemotePlayerState } from '@gaspacho/shared'

import { HAND_FONT } from '../hand-drawn.ts'
import { drawRoughCached, roughOpts } from './rough-style.ts'
import { FOOD_EFFECT_COLORS } from './simulation.ts'
import { getAssetSprite, type SpriteCache } from './sprites.ts'
import { type SafeAreaInsets, ZERO_SAFE_AREA_INSETS } from './touch-controls.ts'

export type RemotePlayerEntry = RemotePlayerState & {
  displayX: number
  displayY: number
  displayHopHeight: number
  wobblePhase: number
  swingTimerSec: number
}

export type RemotePlayerStore = {
  applySnapshot: (players: readonly RemotePlayerState[], localClientId: string | null) => void
  removePlayer: (clientId: string) => void
  clear: () => void
  step: (dtSec: number) => void
  getPlayers: () => RemotePlayerEntry[]
}

const BASE_ENTITY_PX = 82
const INK_HEX = '#2b292d'
const LERP_RATE = 14
const SNAP_DISTANCE_PX = 420
const SWING_DURATION_SEC = 0.24
const RAINBOW_AURA_COLORS = [
  '#df3b2c',
  '#f28c1b',
  '#f5c423',
  '#4fa444',
  '#29a3d6',
  '#7e3b8c',
  '#ec88b2'
] as const

/** Creates an interpolation store tracking remote players excluding the local client. */
export function createRemotePlayerStore(): RemotePlayerStore {
  const entries = new Map<string, RemotePlayerEntry>()

  return {
    applySnapshot: (players, localClientId) => {
      const seenIds = new Set<string>()
      for (const incoming of players) {
        if (localClientId !== null && incoming.clientId === localClientId) continue
        seenIds.add(incoming.clientId)

        const existing = entries.get(incoming.clientId)
        if (!existing) {
          entries.set(incoming.clientId, {
            ...incoming,
            displayHopHeight: incoming.hopHeight,
            displayX: incoming.x,
            displayY: incoming.y,
            swingTimerSec:
              incoming.swingPhase > 0 ? (1 - incoming.swingPhase) * SWING_DURATION_SEC : 0,
            wobblePhase: 0
          })
          continue
        }

        const locationChanged = existing.location !== incoming.location
        const dist = Math.hypot(incoming.x - existing.displayX, incoming.y - existing.displayY)
        const shouldSnap = locationChanged || dist > SNAP_DISTANCE_PX

        existing.playerId = incoming.playerId
        existing.playerName = incoming.playerName
        existing.slotIndex = incoming.slotIndex
        existing.color = incoming.color
        existing.heroAssetId = incoming.heroAssetId
        existing.x = incoming.x
        existing.y = incoming.y
        existing.vx = incoming.vx
        existing.vy = incoming.vy
        existing.facingX = incoming.facingX
        existing.hopHeight = incoming.hopHeight
        existing.location = incoming.location
        existing.weaponAssetId = incoming.weaponAssetId
        existing.swingPhase = incoming.swingPhase
        existing.mountAssetId = incoming.mountAssetId
        existing.foodEffect = incoming.foodEffect
        existing.hasCrown = incoming.hasCrown

        if (shouldSnap) {
          existing.displayX = incoming.x
          existing.displayY = incoming.y
          existing.displayHopHeight = incoming.hopHeight
        }
        if (incoming.swingPhase > 0) {
          existing.swingTimerSec = (1 - incoming.swingPhase) * SWING_DURATION_SEC
        }
      }

      for (const clientId of entries.keys()) {
        if (!seenIds.has(clientId)) {
          entries.delete(clientId)
        }
      }
    },
    clear: () => {
      entries.clear()
    },
    getPlayers: () => [...entries.values()].sort((a, b) => a.slotIndex - b.slotIndex),
    removePlayer: (clientId) => {
      entries.delete(clientId)
    },
    step: (dtSec) => {
      const dt = clampDt(dtSec)
      const alpha = 1 - Math.exp(-LERP_RATE * dt)
      for (const entry of entries.values()) {
        entry.displayX += (entry.x - entry.displayX) * alpha
        entry.displayY += (entry.y - entry.displayY) * alpha
        entry.displayHopHeight += (entry.hopHeight - entry.displayHopHeight) * alpha

        const speed = Math.hypot(entry.vx, entry.vy)
        entry.wobblePhase += dt * (speed > 20 ? 11 : 2.5)
        if (entry.swingTimerSec > 0) {
          entry.swingTimerSec = Math.max(0, entry.swingTimerSec - dt)
        }
      }
    }
  }
}

/** Renders a remote player with their colored ring, mount, food aura, crown, and name pill. */
export function drawRemotePlayer(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteCache,
  player: RemotePlayerEntry,
  elapsedSec: number
): void {
  const scale = getRemotePlayerScale(player)
  const heroBaseSize = BASE_ENTITY_PX * scale * (player.mountAssetId ? 0.84 : 1)
  const heroSprite = getAssetSprite(sprites, player.heroAssetId, 'character', player.slotIndex)
  const heroDims = computeSpriteDrawSize(heroSprite, heroBaseSize)

  const mountSprite = player.mountAssetId
    ? getAssetSprite(sprites, player.mountAssetId, 'mount', player.slotIndex)
    : null
  const mountDims = mountSprite
    ? computeSpriteDrawSize(mountSprite, BASE_ENTITY_PX * 1.15 * Math.min(1.25, scale))
    : null

  const footprintW = Math.max(heroDims.w, mountDims?.w ?? 0)
  const x = player.displayX
  const y = player.displayY
  const hop = player.displayHopHeight

  // Colored Rough.js ground ring identifying this teammate immediately.
  ctx.save()
  ctx.translate(x, y + 2)
  ctx.scale(Math.max(0.7, (footprintW * 0.48) / 42), Math.max(0.45, (footprintW * 0.2) / 18))
  drawRoughCached(ctx, `remote:ring:${player.color}`, (gen) =>
    gen.ellipse(
      0,
      0,
      84,
      36,
      roughOpts(undefined, {
        fillStyle: 'solid',
        roughness: 1.1,
        stroke: player.color,
        strokeWidth: 4.5
      })
    )
  )
  ctx.restore()

  // Soft contact shadow shrinking slightly during hops.
  ctx.save()
  ctx.fillStyle = 'rgba(42, 34, 24, 0.18)'
  ctx.beginPath()
  const shadowRx = Math.max(8, footprintW * 0.36 * Math.max(0.55, 1 - hop / 100))
  ctx.ellipse(x, y, shadowRx, Math.max(4, shadowRx * 0.34), 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  if (player.foodEffect) {
    drawRemoteFoodAura(ctx, x, y, hop, heroDims.w, heroDims.h, player.foodEffect, elapsedSec)
  }

  const speed = Math.hypot(player.vx, player.vy)
  const walkTilt =
    speed > 20 ? Math.sin(player.wobblePhase) * 0.1 : Math.sin(elapsedSec * 2.5) * 0.025
  const isBouncy = player.foodEffect === 'bouncy'
  const squashX = hop > 14 ? (isBouncy ? 0.88 : 0.94) : hop > 3 ? (isBouncy ? 1.1 : 1.04) : 1
  const squashY = hop > 14 ? (isBouncy ? 1.16 : 1.08) : hop > 3 ? (isBouncy ? 0.9 : 0.96) : 1
  const ghostBob = player.foodEffect === 'ghost' ? 8 + Math.sin(elapsedSec * 4.5) * 6 : 0
  const alpha = player.foodEffect === 'ghost' ? 0.55 : 1

  if (mountSprite && mountDims) {
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.translate(x, y - hop * 0.7 - ghostBob)
    ctx.rotate(walkTilt * 0.85)
    ctx.scale(player.facingX * squashX, squashY)
    ctx.drawImage(mountSprite, -mountDims.w / 2, -mountDims.h, mountDims.w, mountDims.h)
    ctx.restore()
  }

  const riderOffsetY = mountDims ? mountDims.h * 0.38 : 0

  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(x, y - hop - riderOffsetY - ghostBob)
  ctx.rotate(walkTilt)
  ctx.scale(player.facingX * squashX, squashY)
  ctx.drawImage(heroSprite, -heroDims.w / 2, -heroDims.h, heroDims.w, heroDims.h)
  ctx.restore()

  if (player.weaponAssetId) {
    const weaponSprite = getAssetSprite(sprites, player.weaponAssetId, 'weapon', player.slotIndex)
    const weaponDims = computeSpriteDrawSize(weaponSprite, 52 * scale)
    const swingTilt =
      player.swingTimerSec > 0
        ? Math.sin((player.swingTimerSec / SWING_DURATION_SEC) * Math.PI) * 1.15
        : 0
    ctx.save()
    ctx.translate(
      x + player.facingX * heroDims.w * 0.42,
      y - hop - riderOffsetY - ghostBob - heroDims.h * 0.3 + Math.sin(elapsedSec * 4) * 3
    )
    ctx.scale(player.facingX, 1)
    ctx.rotate(0.22 + walkTilt * 0.8 + swingTilt)
    ctx.drawImage(weaponSprite, -weaponDims.w / 2, -weaponDims.h * 0.72, weaponDims.w, weaponDims.h)
    ctx.restore()
  }

  const topY = y - hop - riderOffsetY - ghostBob - heroDims.h
  if (player.hasCrown) {
    drawRemoteCrown(ctx, x, topY - 4, 17 * scale)
  }

  const pillY = topY - (player.hasCrown ? 38 * scale : 20)
  drawRemoteNamePill(ctx, x, pillY, player.playerName, player.color)
}

/** Draws off-screen edge wayfinder badges for teammates in the same location. */
export function drawRemotePlayerWayfinders(
  ctx: CanvasRenderingContext2D,
  players: readonly RemotePlayerEntry[],
  localLocation: 'cave' | 'world',
  cameraX: number,
  cameraY: number,
  viewW: number,
  viewH: number,
  worldZoom: number,
  insets: SafeAreaInsets = ZERO_SAFE_AREA_INSETS,
  cameraScreenOffsetY = 0
): void {
  const isShortLandscape = viewH < 520
  const isCompact = viewW < 600 || isShortLandscape
  const padX = (isShortLandscape ? 36 : isCompact ? 46 : 68) + Math.max(insets.left, insets.right)
  const padTop = (isShortLandscape ? 46 : isCompact ? 86 : 98) + insets.top
  const padBottom = (isShortLandscape ? 34 : isCompact ? 92 : 104) + insets.bottom
  const halfW = Math.max(60, viewW / 2 - padX)
  const halfH = Math.max(60, viewH / 2 - (padTop + padBottom) / 2)
  const centerX = viewW / 2
  const centerY = viewH / 2 + (padTop - padBottom) / 2

  for (const player of players) {
    if (player.location !== localLocation) continue
    const targetY = player.displayY - 28
    const screenX = (player.displayX - cameraX) * worldZoom + viewW / 2
    const screenY = (targetY - cameraY) * worldZoom + viewH / 2 + cameraScreenOffsetY
    const isOnScreen =
      screenX >= 28 && screenX <= viewW - 28 && screenY >= 28 && screenY <= viewH - 28
    if (isOnScreen) continue

    const dx = player.displayX - cameraX
    const dy = targetY - cameraY
    const angle = Math.atan2(dy, dx)
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const scaleX = Math.abs(cos) > 0.001 ? halfW / Math.abs(cos) : Number.POSITIVE_INFINITY
    const scaleY = Math.abs(sin) > 0.001 ? halfH / Math.abs(sin) : Number.POSITIVE_INFINITY
    const t = Math.min(scaleX, scaleY)
    const bx = centerX + cos * t
    const by = centerY + sin * t
    const radius = isShortLandscape ? 17 : isCompact ? 22 : 28

    ctx.save()
    ctx.translate(bx, by)

    // Soft colored halo behind the teammate beacon.
    ctx.save()
    ctx.fillStyle = player.color
    ctx.globalAlpha = 0.28
    ctx.beginPath()
    ctx.arc(0, 0, radius + (isCompact ? 7 : 10), 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()

    // Directional pointer triangle facing the off-screen teammate.
    ctx.save()
    ctx.rotate(angle)
    drawRoughCached(ctx, `remote-wf-ptr:${String(radius)}:${player.color}`, (gen) =>
      gen.polygon(
        [
          [radius + (isCompact ? 13 : 17), 0],
          [radius - 4, isCompact ? -10 : -13],
          [radius - 4, isCompact ? 10 : 13]
        ],
        roughOpts(player.color)
      )
    )
    ctx.restore()

    // Cream sticker circle with colored player ring.
    drawRoughCached(ctx, `remote-wf-circle:${String(radius)}`, (gen) =>
      gen.circle(0, 0, radius * 2, roughOpts('#fffdf7', { fillStyle: 'solid', strokeWidth: 3 }))
    )
    drawRoughCached(ctx, `remote-wf-ring:${String(radius)}:${player.color}`, (gen) =>
      gen.circle(
        0,
        0,
        (radius - 5) * 2,
        roughOpts(undefined, { stroke: player.color, strokeWidth: isCompact ? 3 : 3.6 })
      )
    )

    // Bold uppercase player initial centered inside the circle.
    const initial = getPlayerInitial(player.playerName)
    ctx.fillStyle = INK_HEX
    ctx.font = `${isShortLandscape ? '18' : isCompact ? '22' : '26'}px ${HAND_FONT}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(initial, 0, 1)

    // Compact name pill beneath the badge (hidden on short landscape viewports).
    if (!isShortLandscape) {
      const label = truncateLabel(player.playerName, 12)
      ctx.font = `${isCompact ? '13' : '15'}px ${HAND_FONT}`
      const textW = ctx.measureText(label).width
      const pillW = Math.round(textW + (isCompact ? 12 : 16))
      const pillH = isCompact ? 19 : 22
      const pillY = radius + 4
      ctx.save()
      ctx.translate(-pillW / 2, pillY)
      drawRoughCached(ctx, `remote-wf-pill:${String(pillW)}:${String(pillH)}`, (gen) =>
        gen.rectangle(
          0,
          0,
          pillW,
          pillH,
          roughOpts('#fffdf7', { fillStyle: 'solid', strokeWidth: 2 })
        )
      )
      ctx.restore()
      ctx.fillStyle = INK_HEX
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(label, 0, pillY + pillH / 2 + 1)
    }

    ctx.restore()
  }
}

function getRemotePlayerScale(player: RemotePlayerEntry): number {
  if (player.location === 'cave') return 0.62
  if (player.foodEffect === 'giant') return 1.58
  if (player.foodEffect === 'tiny') return 0.62
  return 1
}

function drawRemoteFoodAura(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  hop: number,
  w: number,
  h: number,
  effect: NonNullable<RemotePlayerState['foodEffect']>,
  elapsedSec: number
): void {
  const color =
    effect === 'rainbow'
      ? (RAINBOW_AURA_COLORS[Math.floor(elapsedSec * 10) % RAINBOW_AURA_COLORS.length] ?? '#f5c423')
      : FOOD_EFFECT_COLORS[effect]
  const pulse = 0.94 + Math.sin(elapsedSec * 8) * 0.06
  ctx.save()
  ctx.translate(x, y - hop - h * 0.44)
  ctx.scale((Math.max(w, h) * 0.56 * pulse) / 60, (Math.max(w, h) * 0.56 * pulse) / 60)
  ctx.globalAlpha = effect === 'ghost' ? 0.2 : 0.26
  drawRoughCached(ctx, `remote:aura:${color}`, (gen) =>
    gen.circle(0, 0, 120, roughOpts(color, { fillStyle: 'solid', stroke: color, strokeWidth: 3 }))
  )
  ctx.restore()
}

function drawRemoteCrown(ctx: CanvasRenderingContext2D, x: number, y: number, halfW: number): void {
  const scale = halfW / 32
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)
  drawRoughCached(ctx, 'remote:crown-body', (gen) =>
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
  drawRoughCached(ctx, 'remote:crown-ruby', (gen) =>
    gen.circle(0, -7.5, 9, roughOpts('#df3b2c', { strokeWidth: 2 }))
  )
  ctx.restore()
}

function drawRemoteNamePill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  playerName: string,
  color: string
): void {
  const label = truncateLabel(playerName, 14)
  ctx.save()
  ctx.font = `15px ${HAND_FONT}`
  const textW = ctx.measureText(label).width
  const dotR = 4.5
  const pillW = Math.round(textW + 24)
  const pillH = 22
  const left = Math.round(x - pillW / 2)
  const top = Math.round(y - pillH / 2)

  ctx.save()
  ctx.translate(left, top)
  drawRoughCached(ctx, `remote:name-pill:${String(pillW)}:${color}`, (gen) =>
    gen.rectangle(
      0,
      0,
      pillW,
      pillH,
      roughOpts('#fffdf7', { fillStyle: 'solid', stroke: color, strokeWidth: 2.2 })
    )
  )
  ctx.restore()

  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(left + 9, top + pillH / 2, dotR, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = INK_HEX
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, left + 17, top + pillH / 2 + 1)
  ctx.restore()
}

function getPlayerInitial(playerName: string): string {
  const trimmed = playerName.trim()
  if (trimmed.length === 0) return '?'
  return (trimmed[0] ?? '?').toUpperCase()
}

function truncateLabel(text: string, maxLen: number): string {
  const trimmed = text.trim()
  if (trimmed.length <= maxLen) return trimmed
  return `${trimmed.slice(0, maxLen - 1)}…`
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
