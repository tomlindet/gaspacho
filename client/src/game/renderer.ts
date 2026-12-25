// 2D paper-cutout canvas renderer with paper grain, Y-sorting, wobble hops, sunset tint, and HUD.
import { type FoodEffect, FR } from '@gaspacho/shared'

import { drawIcon, HAND_FONT, type IconName } from '../hand-drawn.ts'
import {
  drawChaosParticles,
  drawFallbackChaosSticker,
  runChaosGuarded,
  triggerChaos
} from './chaos.ts'
import {
  drawRemotePlayer,
  drawRemotePlayerWayfinders,
  type RemotePlayerEntry
} from './remote-players.ts'
import { drawRoughCached, roughOpts } from './rough-style.ts'
import {
  type AnimalEntity,
  BOSS_ARENA_PAD_BOTTOM,
  BOSS_ARENA_PAD_TOP,
  BOSS_ARENA_PAD_X,
  CAVE_CRYSTAL_PAD_RADIUS,
  CAVE_CRYSTAL_X,
  CAVE_CRYSTAL_Y,
  CAVE_EXIT_X,
  CAVE_EXIT_Y,
  CAVE_PATH_HALF_WIDTH,
  CAVE_RX,
  CAVE_START_PAD_RADIUS,
  type ChestEntity,
  type CritterEntity,
  type CrystalCaveState,
  type CrystalPedestalState,
  type DecorEntity,
  ENEMY_TALL_SCALE,
  type EnemyEntity,
  type FallingDrop,
  FOOD_EFFECT_COLORS,
  FOOD_EFFECT_WARN_SEC,
  FREEZE_AURA_RADIUS_PX,
  type FxParticle,
  type GameSimulation,
  getGeodeWallPoint,
  getPlayerScale,
  type GroundFood,
  type GroundWeapon,
  type MountEntity,
  POINTER_CAPTURE_RADIUS_PX,
  POINTER_DEADZONE_RADIUS_PX,
  type ProjectileEntity,
  type StoryNpcState
} from './simulation.ts'
import {
  getAssetSprite,
  getBiomeGroundSprite,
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
  type TouchControlsLayout,
  type TouchOverlayState,
  ZERO_SAFE_AREA_INSETS
} from './touch-controls.ts'

export const WORLD_ZOOM_MIN = 0.72
export const WORLD_ZOOM_MIN_VIEW_PX = 450
export const WORLD_ZOOM_MAX_VIEW_PX = 768

/**
 * Computes responsive world camera zoom so narrow phones see more of the playfield while
 * desktops stay crisp at 1:1.
 */
export function computeWorldZoom(viewW: number, viewH: number): number {
  const minDim = Math.min(viewW, viewH)
  if (minDim <= WORLD_ZOOM_MIN_VIEW_PX) return WORLD_ZOOM_MIN
  if (minDim >= WORLD_ZOOM_MAX_VIEW_PX) return 1
  const t = (minDim - WORLD_ZOOM_MIN_VIEW_PX) / (WORLD_ZOOM_MAX_VIEW_PX - WORLD_ZOOM_MIN_VIEW_PX)
  return WORLD_ZOOM_MIN + t * (1 - WORLD_ZOOM_MIN)
}

export type GameRenderer = {
  resize: () => void
  render: (
    sim: GameSimulation,
    sunsetAlpha: number,
    showHud: boolean,
    touchState?: TouchOverlayState,
    remotePlayers?: readonly RemotePlayerEntry[],
    showPlayerBadges?: boolean
  ) => void
  getSafeAreaInsets: () => SafeAreaInsets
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

export function createGameRenderer(canvas: HTMLCanvasElement, sprites: SpriteCache): GameRenderer {
  const ctx = canvas.getContext('2d')
  const paperPattern = ctx ? createPaperGrainPattern(ctx) : null
  const flashCanvas = document.createElement('canvas')
  flashCanvas.width = 160
  flashCanvas.height = 160
  const flashCtx = flashCanvas.getContext('2d')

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

  function render(
    sim: GameSimulation,
    sunsetAlpha: number,
    showHud: boolean,
    touchState?: TouchOverlayState,
    remotePlayers: readonly RemotePlayerEntry[] = [],
    showPlayerBadges = false
  ): void {
    if (!ctx) return

    const isTouchActive = Boolean(touchState?.active)
    const worldZoom = computeWorldZoom(viewW, viewH)
    const worldViewW = viewW / worldZoom
    const worldViewH = viewH / worldZoom

    const shakeX = sim.shakeIntensity > 0.2 ? (Math.random() - 0.5) * sim.shakeIntensity * 2 : 0
    const shakeY = sim.shakeIntensity > 0.2 ? (Math.random() - 0.5) * sim.shakeIntensity * 2 : 0
    // On mobile / compact screens, shift the camera slightly so the hero sits ~55% down in the
    // overworld (clearing the top HUD), ~57% down in the boss arena (clearing the boss HP bar),
    // and ~46% down in the Crystal Geode (clearing the bottom-center D-pad).
    const cameraScreenOffsetY =
      isTouchActive || worldZoom < 0.99
        ? sim.story.location === 'cave'
          ? -Math.round(viewH * 0.04)
          : sim.story.pedestal.bossActive
            ? Math.round(viewH * 0.07)
            : Math.round(viewH * 0.05)
        : 0
    const camLeft = sim.cameraX - worldViewW / 2 + shakeX
    const camTop = sim.cameraY - (viewH / 2 + cameraScreenOffsetY) / worldZoom + shakeY

    // Base warm sketch paper background (slightly cooler tinted paper inside the Crystal Geode).
    ctx.fillStyle = sim.story.location === 'cave' ? '#ede4f5' : '#faf5e8'
    ctx.fillRect(0, 0, viewW, viewH)

    ctx.save()
    ctx.scale(worldZoom, worldZoom)
    ctx.translate(-camLeft, -camTop)

    // Subtle scrolling paper grain texture everywhere so cave & overworld share the same sketchbook!
    if (paperPattern) {
      ctx.fillStyle = paperPattern
      const pad = PAPER_TILE_SIZE
      ctx.fillRect(
        Math.floor(camLeft / pad) * pad - pad,
        Math.floor(camTop / pad) * pad - pad,
        worldViewW + pad * 2,
        worldViewH + pad * 2
      )
    }

    if (sim.story.location === 'cave') {
      drawCrystalCaveInterior(ctx, sim, sprites, camLeft, camTop, worldViewW, worldViewH)
    } else {
      // Ground patches from streamed chunks.
      drawGroundPatches(ctx, sim, sprites)

      // Subtle world grid stitch lines (very faint, like craft graph paper).
      drawGraphPaperGrid(ctx, camLeft, camTop, worldViewW, worldViewH)
    }

    // Collect Y-sorted drawables so the hero walks naturally behind & in front of scenery.
    const drawables: DrawableEntry[] = []

    if (sim.story.location === 'cave') {
      if (!sim.story.crystalCave.crystalCollected) {
        drawables.push({
          draw: () => {
            drawCaveCrystal(ctx, sprites, sim.story.crystalCave, sim.elapsedSec)
          },
          reason: 'draw-cave-crystal',
          sortY: CAVE_CRYSTAL_Y,
          x: CAVE_CRYSTAL_X,
          y: CAVE_CRYSTAL_Y
        })
      }
    } else {
      if (sim.story.fairy.assetId) {
        drawables.push({
          draw: () => {
            drawStoryNpc(ctx, sprites, sim.story.fairy, sim.elapsedSec)
          },
          reason: 'draw-fairy',
          sortY: sim.story.fairy.y,
          x: sim.story.fairy.x,
          y: sim.story.fairy.y
        })
      }

      if (sim.story.magician.assetId) {
        drawables.push({
          draw: () => {
            drawStoryNpc(ctx, sprites, sim.story.magician, sim.elapsedSec)
          },
          reason: 'draw-magician',
          sortY: sim.story.magician.y,
          x: sim.story.magician.x,
          y: sim.story.magician.y
        })
      }

      if (sim.story.crystalCave.assetId) {
        drawables.push({
          draw: () => {
            drawCrystalCaveExterior(ctx, sprites, sim.story.crystalCave, sim.elapsedSec)
          },
          reason: 'draw-crystal-cave',
          sortY: sim.story.crystalCave.y,
          x: sim.story.crystalCave.x,
          y: sim.story.crystalCave.y
        })
      }

      if (sim.player.hasCrystal || sim.story.pedestal.activated) {
        drawables.push({
          draw: () => {
            drawCrystalPedestal(
              ctx,
              sprites,
              sim.story.pedestal,
              sim.story.crystalCave.crystalAssetId,
              sim.elapsedSec
            )
          },
          reason: 'draw-crystal-pedestal',
          sortY: sim.story.pedestal.y,
          x: sim.story.pedestal.x,
          y: sim.story.pedestal.y
        })
      }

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

      for (const chest of sim.chests) {
        drawables.push({
          draw: () => {
            drawChest(ctx, sprites, chest, sim.elapsedSec)
          },
          reason: 'draw-chest',
          sortY: chest.y,
          x: chest.x,
          y: chest.y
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

      for (const animal of sim.animals) {
        drawables.push({
          draw: () => {
            drawAnimal(ctx, sprites, animal)
          },
          reason: 'draw-animal',
          sortY: animal.y,
          x: animal.x,
          y: animal.y
        })
      }

      for (const mount of sim.mounts) {
        drawables.push({
          draw: () => {
            drawMount(ctx, sprites, mount, sim.elapsedSec, !isTouchActive)
          },
          reason: 'draw-mount',
          sortY: mount.y,
          x: mount.x,
          y: mount.y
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
    }

    for (const proj of sim.projectiles) {
      drawables.push({
        draw: () => {
          drawProjectile(ctx, sprites, proj)
        },
        reason: 'draw-projectile',
        sortY: proj.y + 18,
        x: proj.x,
        y: proj.y
      })
    }

    for (const remote of remotePlayers) {
      if (remote.location !== sim.story.location) continue
      drawables.push({
        draw: () => {
          drawRemotePlayer(ctx, sprites, remote, sim.elapsedSec)
        },
        reason: `draw-remote-player:${remote.clientId}`,
        sortY: remote.displayY,
        x: remote.displayX,
        y: remote.displayY
      })
    }

    if (sim.player.heroAssetId !== null) {
      drawables.push({
        draw: () => {
          drawPlayer(ctx, sprites, sim, drawSpriteTinted)
        },
        reason: 'draw-player',
        sortY: sim.player.y,
        x: sim.player.x,
        y: sim.player.y
      })
    }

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

    // Bold comic popup above the hero right after eating food!
    if (sim.eatPopup) {
      drawFoodEatPopup(ctx, sim)
    }

    // World-space weather particles (rain, swirling leaves, bouncy snow).
    if (sim.story.location === 'world' && sim.weather.activeKind) {
      drawWorldWeatherParticles(ctx, sim)
    }

    // Captured circular cursor zone + hand-drawn virtual pointer dot.
    if (showHud && sim.pointerCursor.locked) {
      drawCapturedPointer(ctx, sim)
    }

    ctx.restore()

    // Nighttime flashlight weather overlay (drawn in screen space around the hero!).
    if (sim.story.location === 'world' && sim.weather.activeKind === 'flashlight') {
      drawFlashlightWeatherOverlay(ctx, sim, camLeft, camTop, viewW, viewH, worldZoom)
    }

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
      if (sim.player.foodEffect && sim.player.foodEffectTimerSec > 0) {
        drawFoodEffectOverlay(ctx, sim, viewW, viewH)
      }
      if (sim.story.location === 'world' && sim.story.pedestal.bossActive) {
        drawBossArenaFrame(ctx, sim, viewW, viewH, sim.elapsedSec, worldZoom)
      }
      drawScreenHud(
        ctx,
        sim,
        sprites,
        viewW,
        viewH,
        worldZoom,
        safeAreaInsets,
        isTouchActive,
        cameraScreenOffsetY,
        remotePlayers,
        showPlayerBadges
      )
      if (sim.story.location === 'cave' && !isTouchActive) {
        drawCaveArrowKeysHint(ctx, sim, viewW, viewH)
      }
      if (touchState?.active) {
        const inCave = sim.story.location === 'cave'
        const layout = computeTouchControlsLayout(viewW, viewH, safeAreaInsets, inCave)
        if (!inCave && touchState.joystickActive) {
          drawGhostJoystick(ctx, touchState)
        } else if (inCave) {
          drawCaveTouchDpad(ctx, layout, touchState.activeDpadDir)
        }
        if (!inCave) {
          const canShowMount = sim.player.mount !== null || sim.mounts.some((m) => m.isNearby)
          drawTouchActionButtons(ctx, sim, sprites, layout, touchState, canShowMount)
        }
      }
      if (sim.story.pedestal.bossActive && sim.story.pedestal.bossSplashTimerSec > 0) {
        drawBossSplashOverlay(ctx, sim, sprites, viewW, viewH)
      }
    }
  }

  return {
    getSafeAreaInsets: () => safeAreaInsets,
    render,
    resize
  }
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
        ctx.globalAlpha = 0.68
        ctx.drawImage(sprite, patch.x, patch.y, patch.w, patch.h)
        ctx.restore()
      } else {
        const sprite = getBiomeGroundSprite(sprites, chunk.biome, i, patch.tint)
        ctx.drawImage(sprite, patch.x, patch.y, patch.w, patch.h)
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
  baseSize: number,
  wide = false
): { w: number; h: number } {
  const dims = getSpriteDimensions(sprite)
  const rawAspect = dims.w > 0 && dims.h > 0 ? dims.w / dims.h : 1
  const aspect = Math.min(3.2, Math.max(0.45, rawAspect))
  if (wide) {
    const h = baseSize * 0.85
    const w = Math.min(baseSize * 2.8, Math.max(baseSize * 1.65, h * aspect))
    return { h, w }
  }
  if (aspect >= 1) {
    const w = baseSize * Math.min(1.5, Math.sqrt(aspect))
    return { h: w / aspect, w }
  }
  const h = baseSize * Math.min(1.25, Math.sqrt(1 / aspect))
  return { h, w: h * aspect }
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
  const baseSize = BASE_ENTITY_PX * 1.18 * decor.scale
  const { h, w } = computeSpriteDrawSize(sprite, baseSize, decor.wide)
  const rustle =
    decor.rustleTimerSec > 0 ? Math.sin(elapsedSec * 36) * 0.14 * (decor.rustleTimerSec / 0.4) : 0
  drawShadow(ctx, decor.x, decor.y, w * 0.36)
  ctx.save()
  ctx.translate(decor.x, decor.y)
  ctx.rotate(rustle)
  ctx.drawImage(sprite, -w / 2, -h * 0.92, w, h)
  ctx.restore()
}

function drawFood(ctx: CanvasRenderingContext2D, sprites: SpriteCache, food: GroundFood): void {
  const sprite = getAssetSprite(sprites, food.assetId, 'food', food.variantIndex)
  const bob = Math.sin(food.bobPhase) * 6
  const { h, w } = computeSpriteDrawSize(sprite, 56 * food.scale)
  drawShadow(ctx, food.x, food.y, w * 0.32)
  ctx.save()
  ctx.translate(food.x, food.y - 6 + bob)
  ctx.rotate(Math.sin(food.bobPhase * 0.7) * 0.08)
  ctx.drawImage(sprite, -w / 2, -h, w, h)
  ctx.restore()
}

function drawChest(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteCache,
  chest: ChestEntity,
  elapsedSec: number
): void {
  const sprite = getStorySprite(sprites, chest.assetId, 'chest')
  const bob = Math.sin(chest.bobPhase) * 4
  const { h, w } = computeSpriteDrawSize(sprite, 76 * chest.scale)
  drawShadow(ctx, chest.x, chest.y, w * 0.42)

  // Soft golden Rough.js halo so unopened chests pop clearly on the paper ground.
  const pulse = 0.72 + 0.28 * Math.sin(elapsedSec * 4 + chest.bobPhase)
  const haloScale = Math.max(36, w * 0.56) / 48
  ctx.save()
  ctx.translate(chest.x, chest.y)
  ctx.scale(haloScale, 1)
  ctx.globalAlpha = 0.45 * pulse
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
  ctx.translate(chest.x, chest.y - 4 + bob)
  ctx.rotate(Math.sin(chest.bobPhase * 0.7) * 0.04)
  ctx.drawImage(sprite, -w / 2, -h, w, h)
  ctx.restore()

  // Subtle twinkling golden star sparkle above the lid.
  const twinkle = 0.45 + 0.55 * Math.abs(Math.sin(elapsedSec * 3.8 + chest.bobPhase))
  ctx.save()
  ctx.globalAlpha = twinkle
  drawStarShape(ctx, chest.x + w * 0.34, chest.y - h * 0.88 + bob, 9, '#f5c423')
  ctx.restore()
}

function drawGroundWeapon(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteCache,
  weapon: GroundWeapon
): void {
  const sprite = getAssetSprite(sprites, weapon.assetId, 'weapon', weapon.variantIndex)
  const bob = Math.sin(weapon.bobPhase) * 7
  const { h, w } = computeSpriteDrawSize(sprite, 62 * weapon.scale)
  drawShadow(ctx, weapon.x, weapon.y, w * 0.3)

  ctx.save()
  ctx.translate(weapon.x, weapon.y - 10 + bob)
  ctx.rotate(Math.sin(weapon.bobPhase * 0.8) * 0.12)
  ctx.drawImage(sprite, -w / 2, -h, w, h)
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
  const tallFactor = enemy.isTall ? ENEMY_TALL_SCALE : 1
  const { h, w } = computeSpriteDrawSize(sprite, BASE_ENTITY_PX * enemy.scale * tallFactor)
  const hop = Math.abs(Math.sin(enemy.wobblePhase)) * (enemy.isMega ? 12 : 8)
  const tilt = Math.sin(enemy.wobblePhase) * 0.09
  drawShadow(ctx, enemy.x, enemy.y, w * 0.35 * (1 - hop / 120))

  // Glowing golden Rough.js spawn-invincibility shield shimmer aura!
  if (enemy.spawnInvulnSec > 0) {
    const shieldPulse = 1 + Math.sin(enemy.wobblePhase * 3.2) * 0.08
    const shieldR = Math.max(w, h) * 0.62 * shieldPulse
    const shieldScale = shieldR / 100
    ctx.save()
    ctx.translate(enemy.x, enemy.y - h * 0.5 - hop)
    ctx.rotate(enemy.spawnInvulnSec * 2.6)
    ctx.scale(shieldScale, shieldScale)
    drawRoughCached(ctx, 'fx:spawn-shield-outer', (gen) =>
      gen.circle(
        0,
        0,
        200,
        roughOpts('rgba(245, 196, 35, 0.22)', {
          fillStyle: 'solid',
          roughness: 1.25,
          stroke: '#f5c423',
          strokeLineDash: [18, 12],
          strokeWidth: 5
        })
      )
    )
    ctx.scale(0.88, 0.88)
    drawRoughCached(ctx, 'fx:spawn-shield-inner', (gen) =>
      gen.circle(
        0,
        0,
        200,
        roughOpts(undefined, {
          roughness: 1.05,
          stroke: 'rgba(255, 253, 247, 0.85)',
          strokeWidth: 2.8
        })
      )
    )
    ctx.restore()
  }

  ctx.save()
  ctx.translate(enemy.x, enemy.y - hop)
  ctx.rotate(tilt)
  ctx.scale(enemy.facingX, 1)
  drawTinted(ctx, sprite, w, h, enemy.hitFlashSec > 0)
  ctx.restore()

  // Translucent wobbly Rough.js blue ice cube encasing frozen regular & mega enemies!
  if (enemy.frozenSec > 0) {
    const iceW = w * 1.12
    const iceH = h * 1.08
    const wobble = Math.sin(enemy.wobblePhase * 3) * 0.03
    ctx.save()
    ctx.translate(enemy.x, enemy.y - hop + 4)
    ctx.rotate(wobble)
    ctx.scale(iceW / 80, iceH / 80)
    drawRoughCached(ctx, 'fx:frozen-cube', (gen) =>
      gen.rectangle(
        -40,
        -80,
        80,
        80,
        roughOpts('rgba(116, 192, 252, 0.44)', {
          fillWeight: 2,
          hachureGap: 5,
          stroke: '#1c7ed6',
          strokeWidth: 2.8
        })
      )
    )
    drawRoughCached(ctx, 'fx:frozen-glint-1', (gen) =>
      gen.line(
        -28,
        -58,
        -11,
        -72,
        roughOpts(undefined, { stroke: 'rgba(255, 255, 255, 0.85)', strokeWidth: 2.4 })
      )
    )
    drawRoughCached(ctx, 'fx:frozen-glint-2', (gen) =>
      gen.line(
        -24,
        -40,
        0,
        -64,
        roughOpts(undefined, { stroke: 'rgba(255, 255, 255, 0.85)', strokeWidth: 2.4 })
      )
    )
    ctx.restore()
  } else if (enemy.chilledSec > 0) {
    // Frosty rim + tiny snowflake aura for the chilled Giga-Boss.
    ctx.save()
    ctx.translate(enemy.x, enemy.y - h * 0.5 - hop)
    ctx.save()
    ctx.scale((w * 0.58) / 100, (h * 0.56) / 100)
    drawRoughCached(ctx, 'fx:chilled-rim', (gen) =>
      gen.circle(
        0,
        0,
        200,
        roughOpts(undefined, {
          roughness: 1.2,
          stroke: 'rgba(78, 197, 241, 0.85)',
          strokeLineDash: [16, 10],
          strokeWidth: 4.5
        })
      )
    )
    ctx.restore()
    for (let i = 0; i < 3; i++) {
      const a = enemy.wobblePhase * 0.9 + (i * Math.PI * 2) / 3
      drawIcon(ctx, 'snow', Math.cos(a) * w * 0.56, Math.sin(a) * h * 0.42, 16, '#4ec5f1')
    }
    ctx.restore()
  }

  // Cute floating "?" above enemies confused by the Ghost hero!
  if (enemy.confusedSec > 0) {
    const qBob = Math.sin(enemy.wobblePhase * 1.4) * 5
    const qY = enemy.y - h - hop - 24 + qBob
    ctx.save()
    ctx.translate(enemy.x, qY)
    drawRoughCached(ctx, 'enemy:confused-q', (gen) =>
      gen.circle(0, 0, 26, roughOpts('#fffdf7', { fillStyle: 'solid', strokeWidth: 2.4 }))
    )
    ctx.fillStyle = '#9d7fe8'
    ctx.font = `20px ${HAND_FONT}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('?', 0, 1)
    ctx.restore()
  }

  if (enemy.isGigaBoss) {
    drawGoldenCrown(ctx, enemy.x, enemy.y - h - hop - 6, 30)
  }

  // Tiny visual HP pips (no numbers!) when damaged or mega monster (Giga-Boss uses top HUD bar).
  if (!enemy.isGigaBoss && (enemy.hp < enemy.maxHp || enemy.isMega)) {
    const pipSpacing = enemy.isMega ? 14 : 11
    const startX = enemy.x - ((enemy.maxHp - 1) * pipSpacing) / 2
    const pipY = enemy.y - h - hop - 10
    const pipD = enemy.isMega ? 11 : 8
    for (let i = 0; i < enemy.maxHp; i++) {
      const filled = i < enemy.hp
      ctx.save()
      ctx.translate(startX + i * pipSpacing, pipY)
      drawRoughCached(ctx, `enemy-pip:${String(pipD)}:${filled ? '1' : '0'}`, (gen) =>
        gen.circle(
          0,
          0,
          pipD,
          roughOpts(filled ? '#ff6b6b' : '#ffffff', {
            hachureGap: 2.5,
            roughness: 0.9,
            strokeWidth: 1.8
          })
        )
      )
      ctx.restore()
    }
  }
}

function drawAnimal(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteCache,
  animal: AnimalEntity
): void {
  const sprite = getAssetSprite(sprites, animal.assetId, 'animal', animal.variantIndex)
  const { h, w } = computeSpriteDrawSize(sprite, BASE_ENTITY_PX * 0.92 * animal.scale)
  const hop = Math.abs(Math.sin(animal.wobblePhase)) * (animal.happyTimerSec > 0 ? 15 : 6)
  const tilt = Math.sin(animal.wobblePhase) * 0.08
  drawShadow(ctx, animal.x, animal.y, w * 0.34 * (1 - hop / 120))

  ctx.save()
  ctx.translate(animal.x, animal.y - hop)
  ctx.rotate(tilt)
  ctx.scale(animal.facingX, 1)
  ctx.drawImage(sprite, -w / 2, -h, w, h)
  ctx.restore()

  if (animal.happyTimerSec > 0) {
    drawStarShape(ctx, animal.x, animal.y - h - hop - 10, 10, '#f5c423')
  }
}

function drawMount(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteCache,
  mount: MountEntity,
  elapsedSec: number,
  showMountKeyPrompt = true
): void {
  const sprite = getAssetSprite(sprites, mount.assetId, 'mount', mount.variantIndex)
  const { h, w } = computeSpriteDrawSize(sprite, BASE_ENTITY_PX * mount.scale)
  const hop = Math.abs(Math.sin(mount.wobblePhase)) * 5
  const tilt = Math.sin(mount.wobblePhase) * 0.05

  // Soft warm golden Rough.js glow + rotating dashed ring under mounts (similar to Fairy & Magician)
  // so kids can immediately spot rideable mounts in the world!
  ctx.save()
  const pulse = 1 + Math.sin(elapsedSec * 3.8 + mount.wobblePhase) * 0.1
  const glowScale = (Math.max(54, w * 0.48) * pulse) / 60
  ctx.translate(mount.x, mount.y)
  ctx.save()
  ctx.scale(glowScale, glowScale)
  ctx.globalAlpha = mount.isNearby ? 0.56 : 0.36
  drawRoughCached(ctx, 'glow:mount-fill', (gen) =>
    gen.ellipse(
      0,
      0,
      120,
      50,
      roughOpts('#f5c423', { fillWeight: 2, hachureGap: 4.5, stroke: 'none' })
    )
  )
  ctx.restore()

  const ringScale = (Math.max(46, w * 0.44) * pulse) / 56
  ctx.scale(ringScale, ringScale * 0.42)
  ctx.rotate(elapsedSec * (mount.isNearby ? 1.1 : 0.65))
  ctx.globalAlpha = mount.isNearby ? 1 : 0.85
  drawRoughCached(ctx, 'glow:mount-ring', (gen) =>
    gen.circle(
      0,
      0,
      112,
      roughOpts(undefined, {
        stroke: '#f5c423',
        strokeLineDash: [12, 9],
        strokeWidth: 3.8
      })
    )
  )
  ctx.restore()

  drawShadow(ctx, mount.x, mount.y, w * 0.38)

  ctx.save()
  ctx.translate(mount.x, mount.y - hop)
  ctx.rotate(tilt)
  ctx.scale(mount.facingX, 1)
  ctx.drawImage(sprite, -w / 2, -h, w, h)
  ctx.restore()

  if (mount.isNearby && showMountKeyPrompt) {
    drawKeyPromptBubble(ctx, mount.x, mount.y - h - hop - 18, 'E', elapsedSec)
  }
}

function drawKeyPromptBubble(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  keyLetter: string,
  elapsedSec: number
): void {
  const bob = Math.sin(elapsedSec * 7) * 5
  const pulse = 1 + Math.sin(elapsedSec * 7) * 0.06
  const size = 48

  ctx.save()
  ctx.translate(x, y + bob)
  ctx.scale(pulse, pulse)

  // Soft white paper halo behind the keycap so it pops over any background or drawing.
  drawRoughCached(ctx, 'hud:key-prompt-halo', (gen) =>
    gen.rectangle(
      -size / 2 - 5,
      -size - 5,
      size + 10,
      size + 15,
      roughOpts('rgba(255, 253, 247, 0.92)', { fillStyle: 'solid', stroke: 'none' })
    )
  )

  // Pointer triangle toward the interactive object.
  drawRoughCached(ctx, 'hud:key-prompt-ptr', (gen) =>
    gen.polygon(
      [
        [0, 12],
        [-9, 2],
        [9, 2]
      ],
      roughOpts(INK_HEX, { fillStyle: 'solid', strokeWidth: 1.8 })
    )
  )

  // Chunky 3D keycap base (bottom shadow lip).
  drawRoughCached(ctx, 'hud:key-prompt-shadow', (gen) =>
    gen.rectangle(-size / 2, -size + 5, size, size, roughOpts(INK_HEX, { fillStyle: 'solid' }))
  )

  // Light cream-gold keycap backing so the dark 3D shadow lip never bleeds through the hachures.
  drawRoughCached(ctx, 'hud:key-prompt-base', (gen) =>
    gen.rectangle(
      -size / 2,
      -size,
      size,
      size,
      roughOpts('#fff4cc', { fillStyle: 'solid', stroke: 'none' })
    )
  )

  // Keycap face in bright golden yellow Rough.js hachures.
  drawRoughCached(ctx, 'hud:key-prompt-face', (gen) =>
    gen.rectangle(-size / 2, -size, size, size, roughOpts('#f5c423'))
  )

  // Large high-contrast letter in front of the hachures with a crisp white sticker border.
  ctx.font = `30px ${HAND_FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = '#fffdf7'
  ctx.lineWidth = 8
  ctx.strokeText(keyLetter, 0, -size / 2 + 2)
  ctx.fillStyle = INK_HEX
  ctx.fillText(keyLetter, 0, -size / 2 + 2)
  ctx.restore()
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

  // Cute paper Rough.js parachute canopy!
  drawRoughCached(ctx, 'fx:chute-lines', (gen) =>
    gen.path(
      'M -18 -56 L -4 -30 M 18 -56 L 4 -30',
      roughOpts(undefined, { roughness: 1, strokeWidth: 2 })
    )
  )

  const chuteColor = drop.kind === 'food' ? '#ff85b3' : '#ffd43b'
  drawRoughCached(ctx, `fx:chute-dome:${drop.kind}`, (gen) =>
    gen.polygon(
      [
        [-23, -56],
        [-20, -68],
        [-10, -76],
        [0, -79],
        [10, -76],
        [20, -68],
        [23, -56]
      ],
      roughOpts(chuteColor, { hachureGap: 3.5, strokeWidth: 2.4 })
    )
  )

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
  const scale = getPlayerScale(p, sim.story.location === 'cave')
  const size = BASE_ENTITY_PX * scale * (p.mount ? 0.84 : 1)
  const heroSprite = getHeroSprite(sprites, p.heroAssetId, p.heroFallbackKey)
  const heroDims = computeSpriteDrawSize(heroSprite, size)
  const mountSprite = p.mount
    ? getAssetSprite(sprites, p.mount.assetId, 'mount', p.mount.variantIndex)
    : null
  const mountDims =
    p.mount && mountSprite
      ? computeSpriteDrawSize(mountSprite, BASE_ENTITY_PX * p.mount.scale * Math.min(1.25, scale))
      : null

  drawShadow(
    ctx,
    p.x,
    p.y,
    Math.max(heroDims.w, mountDims?.w ?? 0) * 0.38 * Math.max(0.55, 1 - p.hopHeight / 100)
  )

  // Theme-specific hero auras behind the sprite!
  if (p.foodEffect === 'fire') {
    const flicker = 0.92 + Math.sin(sim.elapsedSec * 16) * 0.08
    ctx.save()
    ctx.translate(p.x, p.y - heroDims.h * 0.35)
    ctx.scale((heroDims.w * 0.62 * flicker) / 60, (heroDims.h * 0.56 * flicker) / 60)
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
    ctx.save()
    ctx.translate(p.x, p.y)
    ctx.scale((heroDims.w * 0.48 * flicker) / 50, (heroDims.w * 0.2 * flicker) / 50)
    drawRoughCached(ctx, 'aura:fire-ring', (gen) =>
      gen.circle(0, 0, 100, roughOpts(undefined, { stroke: '#ff922b', strokeWidth: 6 }))
    )
    ctx.restore()
  } else if (p.foodEffect === 'freeze' && sim.story.location === 'world') {
    const pulse = 1 + Math.sin(sim.elapsedSec * 4.5) * 0.03
    const ringRadius = FREEZE_AURA_RADIUS_PX * pulse
    ctx.save()
    ctx.translate(p.x, p.y - 12)
    ctx.save()
    ctx.rotate(sim.elapsedSec * 0.4)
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
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI * 2) / 6
      drawIcon(ctx, 'snow', Math.cos(a) * ringRadius, Math.sin(a) * ringRadius, 18, '#4ec5f1')
    }
    ctx.restore()
  } else if (p.foodEffect === 'rainbow') {
    const color =
      RAINBOW_AURA_COLORS[Math.floor(sim.elapsedSec * 10) % RAINBOW_AURA_COLORS.length] ?? '#ffca3a'
    ctx.save()
    ctx.save()
    ctx.translate(p.x, p.y)
    ctx.scale((heroDims.w * 0.5) / 50, (heroDims.w * 0.21) / 50)
    drawRoughCached(ctx, `aura:rainbow-ring:${color}`, (gen) =>
      gen.circle(0, 0, 100, roughOpts(undefined, { stroke: color, strokeWidth: 7 }))
    )
    ctx.restore()
    ctx.save()
    ctx.translate(p.x, p.y - heroDims.h * 0.48 - p.hopHeight)
    ctx.scale((heroDims.w * 0.58) / 60, (heroDims.w * 0.58) / 60)
    drawRoughCached(ctx, 'aura:rainbow-glow', (gen) =>
      gen.circle(
        0,
        0,
        120,
        roughOpts('rgba(255, 253, 247, 0.2)', { fillStyle: 'solid', stroke: 'none' })
      )
    )
    ctx.restore()
    for (let i = 0; i < 4; i++) {
      const a = sim.elapsedSec * 5.2 + (i * Math.PI * 2) / 4
      const sx = p.x + Math.cos(a) * heroDims.w * 0.58
      const sy = p.y - heroDims.h * 0.48 - p.hopHeight + Math.sin(a) * heroDims.h * 0.34
      drawStarShape(
        ctx,
        sx,
        sy,
        7,
        RAINBOW_AURA_COLORS[(Math.floor(sim.elapsedSec * 8) + i) % RAINBOW_AURA_COLORS.length] ??
          '#ffca3a'
      )
    }
    ctx.restore()
  }

  const speed = Math.hypot(p.vx, p.vy)
  const walkTilt = speed > 25 ? Math.sin(p.walkPhase) * 0.1 : Math.sin(sim.elapsedSec * 2.5) * 0.025
  const waveTilt = sim.finaleMode ? Math.sin(p.finaleWavePhase) * 0.18 : 0
  const isBouncy = p.foodEffect === 'bouncy'
  const squashX =
    p.hopHeight > 14 ? (isBouncy ? 0.88 : 0.94) : p.hopHeight > 3 ? (isBouncy ? 1.1 : 1.04) : 1
  const squashY =
    p.hopHeight > 14 ? (isBouncy ? 1.16 : 1.08) : p.hopHeight > 3 ? (isBouncy ? 0.9 : 0.96) : 1
  const ghostBob = p.foodEffect === 'ghost' ? 8 + Math.sin(sim.elapsedSec * 4.5) * 6 : 0
  const heroAlpha = p.foodEffect === 'ghost' ? 0.55 : 1

  // Fantasy wind-swirl Rough.js chevrons behind moving Turbo hero!
  if (p.foodEffect === 'turbo' && speed > 45) {
    const moveAngle = Math.atan2(p.vy, p.vx)
    ctx.save()
    ctx.translate(p.x, p.y - heroDims.h * 0.42 - p.hopHeight)
    ctx.rotate(moveAngle)
    for (let i = 0; i < 3; i++) {
      const offset = -24 - i * 16 - ((sim.elapsedSec * 90) % 14)
      ctx.save()
      ctx.translate(offset, 0)
      ctx.scale(1, Math.max(0.5, (16 - i * 3) / 16))
      drawRoughCached(ctx, 'aura:turbo-chevron', (gen) =>
        gen.linearPath(
          [
            [0, -16],
            [12, 0],
            [0, 16]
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

  if (mountSprite && mountDims) {
    ctx.save()
    ctx.globalAlpha = heroAlpha
    ctx.translate(p.x, p.y - p.hopHeight * 0.7 - ghostBob)
    ctx.rotate(walkTilt * 0.85)
    ctx.scale(p.facingX * squashX, squashY)
    ctx.drawImage(mountSprite, -mountDims.w / 2, -mountDims.h, mountDims.w, mountDims.h)
    ctx.restore()
  }

  const riderOffsetY = mountDims ? mountDims.h * 0.38 : 0

  ctx.save()
  ctx.globalAlpha = heroAlpha
  ctx.translate(p.x, p.y - p.hopHeight - riderOffsetY - ghostBob)
  ctx.rotate(walkTilt + waveTilt)
  ctx.scale(p.facingX * squashX, squashY)
  drawTinted(ctx, heroSprite, heroDims.w, heroDims.h, p.hitFlashSec > 0)
  ctx.restore()

  if (p.hasBossCrown) {
    drawGoldenCrown(
      ctx,
      p.x,
      p.y - p.hopHeight - riderOffsetY - ghostBob - heroDims.h - 4,
      18 * scale
    )
  }

  // Draw equipped weapon floating beside the hero (melee swing arc OR shooting recoil!).
  if (p.weapon) {
    const weaponSprite = getAssetSprite(sprites, p.weapon.assetId, 'weapon', p.weapon.variantIndex)
    const wDims = computeSpriteDrawSize(weaponSprite, 58 * scale)
    if (p.swingTimerSec > 0 && p.weapon.kind === 'blunt') {
      const progress = 1 - p.swingTimerSec / 0.24
      const sweepOffset = -1.25 + progress * 2.5
      const drawAngle = p.swingAngle + sweepOffset
      const dist = 34 * scale

      // Cartoon sketchy Rough.js swoosh arc!
      const swingR =
        p.weapon.reachPx *
        0.82 *
        (p.foodEffect === 'giant' ? 1.2 : 1) *
        (p.hasMagicianBoon ? 1.2 : 1)
      const swingKey = p.hasMagicianBoon ? 'fx:swing-arc:boon' : 'fx:swing-arc:plain'
      const swingColor = p.hasMagicianBoon
        ? 'rgba(186, 148, 255, 0.88)'
        : 'rgba(255, 253, 240, 0.88)'
      ctx.save()
      ctx.translate(p.x, p.y - 26 * scale - p.hopHeight)
      ctx.rotate(drawAngle - 0.35)
      ctx.scale(swingR / 100, swingR / 100)
      ctx.globalAlpha = Math.max(0.25, 1 - progress * 0.55)
      drawRoughCached(ctx, swingKey, (gen) =>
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
            stroke: swingColor,
            strokeWidth: 11
          })
        )
      )
      ctx.restore()

      ctx.save()
      ctx.translate(
        p.x + Math.cos(drawAngle) * dist,
        p.y - 26 * scale - p.hopHeight + Math.sin(drawAngle) * dist
      )
      ctx.rotate(drawAngle + Math.PI / 4)
      ctx.drawImage(weaponSprite, -wDims.w / 2, -wDims.h * 0.8, wDims.w, wDims.h)
      ctx.restore()
    } else {
      const recoil = p.swingTimerSec > 0 && p.weapon.kind === 'shooting' ? -10 * scale : 0
      ctx.save()
      ctx.translate(
        p.x + p.facingX * (heroDims.w * 0.44 + recoil),
        p.y - p.hopHeight - heroDims.h * 0.28 + Math.sin(sim.elapsedSec * 4) * 3
      )
      ctx.scale(p.facingX, 1)
      ctx.rotate((p.weapon.kind === 'shooting' ? -0.06 : 0.22) + walkTilt * 0.8)
      ctx.drawImage(weaponSprite, -wDims.w / 2, -wDims.h * 0.72, wDims.w, wDims.h)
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
    drawRoughCached(ctx, 'fx:honk-bubble', (gen) =>
      gen.circle(0, 0, 28, roughOpts('#fffdf7', { fillStyle: 'solid', strokeWidth: 2.8 }))
    )
    drawIcon(ctx, 'note', 0, 0, 18, INK_HEX)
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

function drawScreenHud(
  ctx: CanvasRenderingContext2D,
  sim: GameSimulation,
  sprites: SpriteCache,
  viewW: number,
  viewH: number,
  worldZoom: number,
  insets: SafeAreaInsets,
  isTouchActive: boolean,
  cameraScreenOffsetY: number,
  remotePlayers: readonly RemotePlayerEntry[],
  showPlayerBadges: boolean
): void {
  const p = sim.player

  // Off-screen story & player compass beacons (can be disabled per player for exploration mode).
  if (showPlayerBadges && sim.story.location === 'world') {
    drawStoryWayfinders(ctx, sim, viewW, viewH, worldZoom, insets, cameraScreenOffsetY)
  }

  if (showPlayerBadges && remotePlayers.length > 0) {
    drawRemotePlayerWayfinders(
      ctx,
      remotePlayers,
      sim.story.location,
      sim.cameraX,
      sim.cameraY,
      viewW,
      viewH,
      worldZoom,
      insets,
      cameraScreenOffsetY
    )
  }

  // Active food power badge + permanent Fairy / Magician / Crystal boon icons (top-left).
  // Offset downward below the compact timer bar on narrow portrait screens; shrink on compact viewports.
  const isNarrow = viewW < 640
  const isShortLandscape = !isNarrow && viewH < 520
  const badgeScale = isShortLandscape ? 0.72 : isNarrow ? 0.8 : 1
  const badgeY = (isNarrow ? 78 : isShortLandscape ? 22 : 44) + insets.top
  const badgeStep = isShortLandscape ? 40 : isNarrow ? 46 : 56
  let badgeX = (isShortLandscape ? 26 : isNarrow ? 34 : 44) + insets.left
  let hasAnyBadge = false
  if (p.foodEffect) {
    const ratio = Math.max(0, p.foodEffectTimerSec / p.foodEffectDurationSec)
    const warnPulse =
      p.foodEffectTimerSec <= FOOD_EFFECT_WARN_SEC ? 1 + Math.sin(sim.elapsedSec * 14) * 0.1 : 1
    drawPowerBadge(ctx, badgeX, badgeY, p.foodEffect, ratio, warnPulse * badgeScale)
    badgeX += isShortLandscape ? 44 : isNarrow ? 50 : 64
    hasAnyBadge = true
  }
  if (p.hasFairyBoon) {
    drawPermanentBoonBadge(ctx, badgeX, badgeY, 'fairy', '#ff85b3', badgeScale)
    badgeX += badgeStep
    hasAnyBadge = true
  }
  if (p.hasMagicianBoon) {
    drawPermanentBoonBadge(ctx, badgeX, badgeY, 'wand', '#9775fa', badgeScale)
    badgeX += badgeStep
    hasAnyBadge = true
  }
  if (p.hasCrystal) {
    drawPermanentBoonBadge(ctx, badgeX, badgeY, 'crystal', '#3bc9db', badgeScale)
    badgeX += badgeStep
    hasAnyBadge = true
  }
  if (p.hasBossCrown) {
    drawPermanentBoonBadge(ctx, badgeX, badgeY, 'crown', '#f5c423', badgeScale)
    hasAnyBadge = true
  }

  // Giga-Boss health bar at top-center while the boss battle is raging!
  const gigaBoss = sim.enemies.find((enemy) => enemy.isGigaBoss)
  let bossBarBottomY = 0
  if (gigaBoss) {
    const bossTopY = (isNarrow ? (hasAnyBadge ? 104 : 62) : isShortLandscape ? 36 : 70) + insets.top
    bossBarBottomY = drawBossHealthBar(
      ctx,
      viewW,
      gigaBoss.hp,
      gigaBoss.maxHp,
      bossTopY,
      isShortLandscape
    )
  }

  // Equipped weapon mini-sticker (bottom-left, hidden on touch where the Attack button shows it).
  if (p.weapon && !isTouchActive) {
    const wSprite = getAssetSprite(sprites, p.weapon.assetId, 'weapon', p.weapon.variantIndex)
    const rawDims = getSpriteDimensions(wSprite)
    const aspect = rawDims.w > 0 && rawDims.h > 0 ? rawDims.w / rawDims.h : 1
    const drawW = aspect >= 1 ? 52 : 52 * aspect
    const drawH = aspect >= 1 ? 52 / aspect : 52
    ctx.save()
    ctx.translate(16 + insets.left, viewH - 80 - insets.bottom)
    drawRoughCached(ctx, 'hud:weapon-box', (gen) =>
      gen.rectangle(0, 0, 64, 64, roughOpts('#fffdf7', { fillStyle: 'solid', strokeWidth: 3 }))
    )
    ctx.drawImage(wSprite, 32 - drawW / 2, 32 - drawH / 2, drawW, drawH)
    ctx.restore()
  }

  // Compact visual keycap hints (bottom-right, desktop/keyboard only).
  if (!isTouchActive) {
    drawKeyHints(ctx, viewW, viewH, p.mount !== null || sim.mounts.some((m) => m.isNearby))
  }

  // Playful sandbox or story event banner (stacked cleanly below the Giga-Boss bar / badges).
  if (sim.activeEvent) {
    const bannerTopY = gigaBoss
      ? bossBarBottomY + 10
      : (isNarrow && hasAnyBadge ? 104 : 74) + insets.top
    drawEventBanner(
      ctx,
      viewW,
      sim.activeEvent.icon,
      sim.activeEvent.label,
      sim.activeEvent.remainingSec,
      bannerTopY
    )
  }
}

function drawStoryWayfinders(
  ctx: CanvasRenderingContext2D,
  sim: GameSimulation,
  viewW: number,
  viewH: number,
  worldZoom: number,
  insets: SafeAreaInsets,
  cameraScreenOffsetY: number
): void {
  const targets: {
    active: boolean
    x: number
    y: number
    onScreenArrowY: number
    icon: IconName
    label: string
    color: string
    prominent?: boolean
  }[] = [
    {
      active: Boolean(sim.story.fairy.assetId) && !sim.story.fairy.boonGranted,
      color: '#ec88b2',
      icon: 'fairy',
      label: FR.arcade.story.wayfinderFairy,
      onScreenArrowY: sim.story.fairy.y - 165,
      x: sim.story.fairy.x,
      y: sim.story.fairy.y - 48
    },
    {
      active: Boolean(sim.story.magician.assetId) && !sim.story.magician.boonGranted,
      color: '#7e3b8c',
      icon: 'wand',
      label: FR.arcade.story.wayfinderMagician,
      onScreenArrowY: sim.story.magician.y - 165,
      x: sim.story.magician.x,
      y: sim.story.magician.y - 48
    },
    {
      active: Boolean(sim.story.crystalCave.assetId) && !sim.story.crystalCave.crystalCollected,
      color: '#1f8a7b',
      icon: 'crystal',
      label: FR.arcade.story.wayfinderCave,
      onScreenArrowY: sim.story.crystalCave.y - 265,
      x: sim.story.crystalCave.x,
      y: sim.story.crystalCave.y - 90
    },
    {
      active: sim.player.hasCrystal && !sim.story.pedestal.activated,
      color: '#f5c423',
      icon: 'bolt',
      label: FR.arcade.story.wayfinderPedestal,
      onScreenArrowY: sim.story.pedestal.y - 115,
      prominent: true,
      x: sim.story.pedestal.x,
      y: sim.story.pedestal.y - 36
    }
  ]

  const isShortLandscape = viewH < 520
  const isCompact = viewW < 600 || isShortLandscape
  const padX = (isShortLandscape ? 36 : isCompact ? 46 : 68) + Math.max(insets.left, insets.right)
  const padTop = (isShortLandscape ? 46 : isCompact ? 86 : 98) + insets.top
  const padBottom = (isShortLandscape ? 34 : isCompact ? 92 : 104) + insets.bottom
  const halfW = Math.max(60, viewW / 2 - padX)
  const halfH = Math.max(60, viewH / 2 - (padTop + padBottom) / 2)
  const centerX = viewW / 2
  const centerY = viewH / 2 + (padTop - padBottom) / 2

  for (const target of targets) {
    if (!target.active) continue
    const screenX = (target.x - sim.cameraX) * worldZoom + viewW / 2
    const screenY = (target.y - sim.cameraY) * worldZoom + viewH / 2 + cameraScreenOffsetY
    const isOnScreen =
      screenX >= 28 && screenX <= viewW - 28 && screenY >= 28 && screenY <= viewH - 28

    if (isOnScreen) {
      // Gentle bouncing downward pointer arrow & badge directly above on-screen active landmarks!
      const bob = Math.sin(sim.elapsedSec * 5.8) * 9
      const badgeScreenX = Math.max(46 + insets.left, Math.min(viewW - 46 - insets.right, screenX))
      const badgeScreenY = Math.max(
        68 + insets.top,
        Math.min(
          viewH - 80 - insets.bottom,
          (target.onScreenArrowY - sim.cameraY) * worldZoom + viewH / 2 + cameraScreenOffsetY + bob
        )
      )
      const r = isCompact ? (target.prominent ? 22 : 19) : target.prominent ? 28 : 23

      ctx.save()
      ctx.translate(badgeScreenX, badgeScreenY)

      // Bright soft halo glow
      ctx.fillStyle = target.color
      ctx.globalAlpha = 0.28 + 0.14 * Math.sin(sim.elapsedSec * 6.5)
      ctx.beginPath()
      ctx.arc(0, 0, r + (isCompact ? 9 : 12), 0, Math.PI * 2)
      ctx.fill()
      ctx.globalAlpha = 1

      // Chunky downward pointer arrow
      drawRoughCached(ctx, `wf-down:${String(r)}:${target.color}`, (gen) =>
        gen.polygon(
          [
            [0, r + (isCompact ? 15 : 20)],
            [isCompact ? -11 : -14, r - 1],
            [isCompact ? 11 : 14, r - 1]
          ],
          roughOpts(target.color)
        )
      )

      // Circular sticker badge
      drawRoughCached(ctx, `wf-circle:${String(r)}`, (gen) =>
        gen.circle(0, 0, r * 2, roughOpts('#fffdf7', { fillStyle: 'solid', strokeWidth: 3 }))
      )
      drawRoughCached(ctx, `wf-ring:${String(r)}:${target.color}`, (gen) =>
        gen.circle(
          0,
          0,
          (r - 5) * 2,
          roughOpts(undefined, { stroke: target.color, strokeWidth: isCompact ? 3 : 3.5 })
        )
      )

      drawIcon(
        ctx,
        target.icon,
        0,
        0,
        isCompact ? (target.prominent ? 22 : 19) : target.prominent ? 28 : 24,
        INK_HEX
      )
      ctx.restore()
      continue
    }

    const dx = target.x - sim.cameraX
    const dy = target.y - sim.cameraY
    const angle = Math.atan2(dy, dx)
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const scaleX = Math.abs(cos) > 0.001 ? halfW / Math.abs(cos) : Number.POSITIVE_INFINITY
    const scaleY = Math.abs(sin) > 0.001 ? halfH / Math.abs(sin) : Number.POSITIVE_INFINITY
    const t = Math.min(scaleX, scaleY)
    const bx = centerX + cos * t
    const by = centerY + sin * t
    const radius = isShortLandscape
      ? target.prominent
        ? 21
        : 18
      : isCompact
        ? target.prominent
          ? 28
          : 24
        : target.prominent
          ? 36
          : 32
    const pulse =
      1 +
      Math.sin(sim.elapsedSec * (target.prominent ? 7.2 : 6.0)) * (target.prominent ? 0.14 : 0.11)

    ctx.save()
    ctx.translate(bx, by)
    ctx.scale(pulse, pulse)

    // Bright colored outer glow/halo
    ctx.save()
    ctx.fillStyle = target.color
    ctx.globalAlpha = target.prominent ? 0.42 : 0.3
    ctx.beginPath()
    ctx.arc(0, 0, radius + (isCompact ? 9 : target.prominent ? 16 : 12), 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()

    // Chunky pointer triangle towards the off-screen landmark
    ctx.save()
    ctx.rotate(angle)
    drawRoughCached(ctx, `wf-ptr:${String(radius)}:${target.color}`, (gen) =>
      gen.polygon(
        [
          [radius + (isCompact ? 15 : 20), 0],
          [radius - 5, isCompact ? -12 : -15],
          [radius - 5, isCompact ? 12 : 15]
        ],
        roughOpts(target.color)
      )
    )
    ctx.restore()

    // Large crisp circular sticker badge
    drawRoughCached(ctx, `wf-circle:${String(radius)}`, (gen) =>
      gen.circle(0, 0, radius * 2, roughOpts('#fffdf7', { fillStyle: 'solid', strokeWidth: 3.2 }))
    )
    drawRoughCached(ctx, `wf-ring:${String(radius)}:${target.color}`, (gen) =>
      gen.circle(
        0,
        0,
        (radius - 5) * 2,
        roughOpts(undefined, { stroke: target.color, strokeWidth: isCompact ? 3.2 : 4 })
      )
    )

    drawIcon(
      ctx,
      target.icon,
      0,
      0,
      isCompact ? (target.prominent ? 26 : 22) : target.prominent ? 34 : 30,
      INK_HEX
    )

    // Short French pill label underneath the badge (omitted on short landscape to keep playfield clear)
    if (!isShortLandscape) {
      ctx.font = `${isCompact ? '14' : '17'}px ${HAND_FONT}`
      const textW = ctx.measureText(target.label).width
      const pillW = Math.round(textW + (isCompact ? 14 : 18))
      const pillH = isCompact ? 20 : 24
      const pillY = radius + 5
      const pillFill = target.prominent ? '#fff4cc' : '#fffdf7'
      ctx.save()
      ctx.translate(-pillW / 2, pillY)
      drawRoughCached(ctx, `wf-pill:${String(pillW)}:${String(pillH)}:${pillFill}`, (gen) =>
        gen.rectangle(
          0,
          0,
          pillW,
          pillH,
          roughOpts(pillFill, { fillStyle: 'solid', strokeWidth: 2.2 })
        )
      )
      ctx.restore()

      ctx.fillStyle = INK_HEX
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(target.label, 0, pillY + pillH / 2 + 1)
    }

    ctx.restore()
  }
}

function drawPermanentBoonBadge(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  icon: IconName,
  ringColor: string,
  scale = 1
): void {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.scale(scale, scale)
  drawRoughCached(ctx, 'hud:boon-bg', (gen) =>
    gen.circle(0, 0, 48, roughOpts('#fffdf7', { fillStyle: 'solid', strokeWidth: 2.6 }))
  )
  drawRoughCached(ctx, `hud:boon-ring:${ringColor}`, (gen) =>
    gen.circle(0, 0, 38, roughOpts(undefined, { stroke: ringColor, strokeWidth: 3.4 }))
  )
  drawIcon(ctx, icon, 0, 0, 24, '#2b292d')
  ctx.restore()
}

function drawProjectile(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteCache,
  proj: ProjectileEntity
): void {
  if (proj.kind === 'fireball') {
    const angle = Math.atan2(proj.vy, proj.vx)
    drawShadow(ctx, proj.x, proj.y + 18, 13)
    ctx.save()
    ctx.translate(proj.x, proj.y)
    ctx.rotate(angle)
    // Outer glowing orange aura
    ctx.fillStyle = 'rgba(255, 107, 0, 0.35)'
    ctx.beginPath()
    ctx.arc(0, 0, 22, 0, Math.PI * 2)
    ctx.fill()
    // Teardrop Rough.js flame body trailing behind velocity vector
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
    // Bright yellow-white Rough.js core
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
  const size = proj.isDud ? 26 : proj.powerCharged ? 42 : 34
  drawShadow(ctx, proj.x, proj.y + 16, size * 0.32)
  ctx.save()
  ctx.translate(proj.x, proj.y)
  ctx.rotate(proj.spinAngle)
  ctx.drawImage(sprite, -size / 2, -size / 2, size, size)
  ctx.restore()
}

function drawStoryNpc(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteCache,
  npc: StoryNpcState,
  elapsedSec: number
): void {
  const sprite = getStorySprite(sprites, npc.assetId, npc.role)
  const { h, w } = computeSpriteDrawSize(sprite, 128)
  const bob = Math.sin(npc.bobPhase) * (npc.role === 'fairy' ? 14 : 6)
  const isFairy = npc.role === 'fairy'
  const accentColor = isFairy ? '#ec88b2' : '#7e3b8c'
  const secondaryColor = isFairy ? '#f5c423' : '#29a3d6'

  // Radiant magical Rough.js sanctuary aura + rotating dashed magic circle on the ground
  ctx.save()
  const pulse = 1 + Math.sin(elapsedSec * 4 + npc.bobPhase) * 0.12
  ctx.translate(npc.x, npc.y)
  ctx.save()
  ctx.scale(pulse, pulse)
  ctx.globalAlpha = isFairy ? 0.5 : 0.44
  drawRoughCached(ctx, `glow:npc-fill:${npc.role}`, (gen) =>
    gen.ellipse(
      0,
      0,
      152,
      64,
      roughOpts(accentColor, { fillWeight: 2, hachureGap: 4.5, stroke: 'none' })
    )
  )
  ctx.restore()

  ctx.scale(pulse, pulse * 0.42)
  ctx.rotate(elapsedSec * (isFairy ? 0.9 : -0.7))
  drawRoughCached(ctx, `glow:npc-ring:${npc.role}`, (gen) =>
    gen.circle(
      0,
      0,
      136,
      roughOpts(undefined, {
        stroke: accentColor,
        strokeLineDash: [14, 10],
        strokeWidth: 4
      })
    )
  )
  ctx.restore()

  drawShadow(ctx, npc.x, npc.y, Math.max(42, w * 0.36))
  ctx.save()
  ctx.translate(npc.x, npc.y - 14 + bob)
  ctx.rotate(Math.sin(npc.bobPhase * 0.6) * 0.06)
  ctx.drawImage(sprite, -w / 2, -h, w, h)
  ctx.restore()

  // Orbiting twinkling sparkles so they stand out from regular enemies/animals
  const sparkleCount = npc.boonGranted ? 3 : 5
  for (let i = 0; i < sparkleCount; i++) {
    const a = elapsedSec * (isFairy ? 2.4 : 1.8) + (i * Math.PI * 2) / sparkleCount
    const sx = npc.x + Math.cos(a) * 62
    const sy = npc.y - h * 0.55 + bob + Math.sin(a * 1.3) * 18
    drawStarShape(ctx, sx, sy, 7 + (i % 2) * 3, i % 2 === 0 ? accentColor : secondaryColor)
  }
}

function drawCrystalCaveExterior(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteCache,
  cave: CrystalCaveState,
  elapsedSec: number
): void {
  const sprite = getStorySprite(sprites, cave.assetId, 'crystal_cave')
  const { h, w } = computeSpriteDrawSize(sprite, 286)
  const pulse = 0.7 + 0.3 * Math.sin(elapsedSec * 3.5)

  // Monumental glowing crystal sanctuary Rough.js floor ring
  ctx.save()
  ctx.translate(cave.x, cave.y + 8)
  ctx.save()
  ctx.scale(Math.max(132, w * 0.46) / 132, 1)
  ctx.globalAlpha = 0.42 * pulse
  drawRoughCached(ctx, 'glow:cave-outer', (gen) =>
    gen.ellipse(
      0,
      0,
      264,
      96,
      roughOpts('#1f8a7b', { fillWeight: 2.2, hachureGap: 5.5, stroke: 'none' })
    )
  )
  ctx.restore()

  ctx.save()
  ctx.globalAlpha = 0.46 * pulse
  drawRoughCached(ctx, 'glow:cave-inner', (gen) =>
    gen.ellipse(
      0,
      0,
      152,
      60,
      roughOpts('#29a3d6', { fillWeight: 2, hachureGap: 4.5, stroke: 'none' })
    )
  )
  ctx.restore()

  ctx.translate(0, -2)
  drawRoughCached(ctx, 'glow:cave-ring', (gen) =>
    gen.ellipse(
      0,
      0,
      112,
      46,
      roughOpts(undefined, {
        stroke: '#29a3d6',
        strokeLineDash: [12, 8],
        strokeWidth: 3.6
      })
    )
  )
  ctx.restore()

  drawShadow(ctx, cave.x, cave.y + 4, Math.max(124, w * 0.44))
  ctx.save()
  ctx.translate(cave.x, cave.y + 12)
  ctx.drawImage(sprite, -w / 2, -h * 0.92, w, h)
  ctx.restore()

  // Orbiting rainbow gem sparkles around the Crystal Cave
  for (let i = 0; i < 6; i++) {
    const a = elapsedSec * 1.4 + (i * Math.PI * 2) / 6
    const sx = cave.x + Math.cos(a) * Math.max(126, w * 0.46)
    const sy = cave.y - h * 0.45 + Math.sin(a) * 44
    drawStarShape(
      ctx,
      sx,
      sy,
      8 + (i % 2) * 3,
      RAINBOW_AURA_COLORS[i % RAINBOW_AURA_COLORS.length] ?? '#29a3d6'
    )
  }

  // Animated chunky golden arrows pointing directly into the cave doorway.
  const entryX = cave.x
  const entryY = cave.y + 6
  const arrowSpecs: readonly { dx: number; dy: number; phase: number }[] = [
    { dx: 0, dy: 64, phase: 0 },
    { dx: -78, dy: 42, phase: 0.7 },
    { dx: 78, dy: 42, phase: 1.4 }
  ]
  for (const spec of arrowSpecs) {
    const angle = Math.atan2(-spec.dy, -spec.dx)
    const nudge = Math.sin(elapsedSec * 5.5 + spec.phase) * 7
    const ax = entryX + spec.dx + Math.cos(angle) * nudge
    const ay = entryY + spec.dy + Math.sin(angle) * nudge
    drawCaveEntryArrow(ctx, ax, ay, angle)
  }
}

function drawCaveEntryArrow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angleRad: number
): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angleRad)

  // Paper-cut white Rough.js halo so the arrow pops cleanly on any floor color.
  ctx.save()
  ctx.scale(1.22, 1.22)
  drawRoughCached(ctx, 'world:cave-arrow-halo', (gen) =>
    gen.polygon(
      [
        [18, 0],
        [0, -13],
        [0, -6],
        [-16, -6],
        [-16, 6],
        [0, 6],
        [0, 13]
      ],
      roughOpts('rgba(255, 253, 247, 0.92)', { fillStyle: 'solid', stroke: 'none' })
    )
  )
  ctx.restore()

  drawRoughCached(ctx, 'world:cave-arrow', (gen) =>
    gen.polygon(
      [
        [18, 0],
        [0, -13],
        [0, -6],
        [-16, -6],
        [-16, 6],
        [0, 6],
        [0, 13]
      ],
      roughOpts('#f5c423')
    )
  )
  ctx.restore()
}

function traceGeodeOutline(ctx: CanvasRenderingContext2D, scale: number): void {
  const steps = 64
  ctx.beginPath()
  for (let i = 0; i <= steps; i++) {
    const angle = (Math.PI * 2 * i) / steps
    const pt = getGeodeWallPoint(angle, scale)
    if (i === 0) ctx.moveTo(pt.x, pt.y)
    else ctx.lineTo(pt.x, pt.y)
  }
  ctx.closePath()
}

function buildGeodeOutlinePoints(scale: number): [number, number][] {
  const steps = 64
  const pts: [number, number][] = []
  for (let i = 0; i < steps; i++) {
    const angle = (Math.PI * 2 * i) / steps
    const pt = getGeodeWallPoint(angle, scale)
    pts.push([pt.x, pt.y])
  }
  return pts
}

function drawCrystalCaveInterior(
  ctx: CanvasRenderingContext2D,
  sim: GameSimulation,
  sprites: SpriteCache,
  camLeft: number,
  camTop: number,
  viewW: number,
  viewH: number
): void {
  const cave = sim.story.crystalCave

  // Faint craft graph-paper grid echoing the outdoor sketchbook page.
  drawGraphPaperGrid(ctx, camLeft, camTop, viewW, viewH)

  // Soft watercolor rock-and-earth halo around the hand-drawn potato geode.
  ctx.save()
  ctx.fillStyle = '#ddd2e8'
  ctx.strokeStyle = 'rgba(122, 92, 126, 0.35)'
  ctx.lineWidth = 10
  traceGeodeOutline(ctx, 1.1)
  ctx.fill()
  ctx.stroke()

  // Sketchy marker rock shell.
  ctx.fillStyle = '#c8b8d9'
  traceGeodeOutline(ctx, 1.05)
  ctx.fill()
  drawRoughCached(ctx, 'cave:geode-shell', (gen) =>
    gen.polygon(
      buildGeodeOutlinePoints(1.05),
      roughOpts(undefined, {
        roughness: 1.4,
        stroke: INK_HEX,
        strokeLineDash: [18, 6, 10, 5],
        strokeWidth: 4.2
      })
    )
  )
  ctx.restore()

  // Hand-painted watercolor purple goo filling the potato geode (matching Gaspard's plum marker!).
  ctx.save()
  const gooGrad = ctx.createRadialGradient(0, -20, 40, 0, 0, CAVE_RX)
  gooGrad.addColorStop(0, '#c699e0')
  gooGrad.addColorStop(0.58, '#a66ec7')
  gooGrad.addColorStop(1, '#7e3b8c')
  ctx.fillStyle = gooGrad
  traceGeodeOutline(ctx, 1)
  ctx.fill()
  drawRoughCached(ctx, 'cave:geode-wall', (gen) =>
    gen.polygon(
      buildGeodeOutlinePoints(1),
      roughOpts(undefined, { roughness: 1.35, stroke: INK_HEX, strokeWidth: 3.8 })
    )
  )

  // Soft felt-tip Rough.js marker goo bubbles!
  for (let i = 0; i < 28; i++) {
    const a = i * 2.39996
    const frac = 0.22 + ((i * 0.19) % 0.62)
    const pt = getGeodeWallPoint(a, frac)
    const cycle = (sim.elapsedSec * 0.85 + i * 0.37) % 1
    const radius = 5 + cycle * 11
    const alpha = Math.sin(cycle * Math.PI) * 0.55
    if (alpha <= 0.03) continue
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.translate(pt.x, pt.y)
    ctx.scale(radius / 16, radius / 16)
    drawRoughCached(ctx, 'cave:goo-bubble', (gen) =>
      gen.circle(
        0,
        0,
        32,
        roughOpts('rgba(236, 136, 178, 0.38)', {
          fillStyle: 'solid',
          roughness: 1.4,
          stroke: '#fffdf7',
          strokeWidth: 2.6
        })
      )
    )
    ctx.restore()
  }
  ctx.restore()

  // Raising solid watercolor crystal-paper floor once the giant crystal is acquired!
  if (cave.floorRaiseProgress > 0.01) {
    const ease = 1 - Math.pow(1 - cave.floorRaiseProgress, 3)
    ctx.save()
    const floorGrad = ctx.createRadialGradient(0, -40, 20, 0, 0, Math.max(60, CAVE_RX * ease))
    floorGrad.addColorStop(0, '#e6f4ef')
    floorGrad.addColorStop(0.65, '#d6ece7')
    floorGrad.addColorStop(1, '#dce0f5')
    ctx.fillStyle = floorGrad
    traceGeodeOutline(ctx, ease)
    ctx.fill()
    ctx.scale(ease, ease)
    drawRoughCached(ctx, 'cave:floor-rim', (gen) =>
      gen.polygon(
        buildGeodeOutlinePoints(1),
        roughOpts(undefined, {
          roughness: 1.3,
          stroke: '#1f8a7b',
          strokeLineDash: [12, 6],
          strokeWidth: 4.2
        })
      )
    )
    ctx.restore()
  }

  // Orthogonal (90-degree turns) hand-cut paper-stone bridge from Start Pad -> Crystal Pad!
  if (cave.path.length >= 2) {
    ctx.save()
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    const tracePath = () => {
      ctx.beginPath()
      const first = cave.path[0]
      if (!first) return
      ctx.moveTo(first.x, first.y)
      for (let i = 1; i < cave.path.length; i++) {
        const pt = cave.path[i]
        if (pt) ctx.lineTo(pt.x, pt.y)
      }
    }

    // Soft drop shadow on the purple goo
    ctx.save()
    ctx.translate(0, 6)
    ctx.strokeStyle = 'rgba(43, 41, 45, 0.22)'
    ctx.lineWidth = CAVE_PATH_HALF_WIDTH * 2 + 8
    tracePath()
    ctx.stroke()
    ctx.restore()

    // Crisp hand-drawn dark ink border
    ctx.strokeStyle = INK_HEX
    ctx.lineWidth = CAVE_PATH_HALF_WIDTH * 2 + 8
    tracePath()
    ctx.stroke()

    // Warm cream sketch-paper stepping stone walkway
    ctx.strokeStyle = '#faf5e8'
    ctx.lineWidth = CAVE_PATH_HALF_WIDTH * 2
    tracePath()
    ctx.stroke()

    // Inner parchment wash + dashed marker center stitch
    // Inner parchment wash + sketchy Rough.js center guide stitch
    ctx.strokeStyle = '#f3e5c7'
    ctx.lineWidth = CAVE_PATH_HALF_WIDTH * 1.38
    tracePath()
    ctx.stroke()

    const pathKey = cave.path
      .map((pt) => `${String(Math.round(pt.x))},${String(Math.round(pt.y))}`)
      .join(';')
    drawRoughCached(ctx, `cave:path-stitch:${pathKey}`, (gen) =>
      gen.linearPath(
        cave.path.map((pt): [number, number] => [pt.x, pt.y]),
        roughOpts(undefined, {
          roughness: 1.5,
          stroke: 'rgba(155, 86, 48, 0.32)',
          strokeLineDash: [12, 12],
          strokeWidth: 3
        })
      )
    )
    ctx.restore()
  }

  // Start / Exit Rough.js paper-craft pad (bottom)
  ctx.save()
  ctx.translate(CAVE_EXIT_X, CAVE_EXIT_Y)
  drawRoughCached(ctx, 'cave:exit-pad', (gen) =>
    gen.circle(
      0,
      0,
      CAVE_START_PAD_RADIUS * 2,
      roughOpts('#faf5e8', { fillStyle: 'solid', strokeWidth: 3.4 })
    )
  )
  ctx.restore()

  // Crystal Sanctuary Rough.js paper-craft pad (top)
  ctx.save()
  ctx.translate(CAVE_CRYSTAL_X, CAVE_CRYSTAL_Y)
  drawRoughCached(ctx, 'cave:crystal-pad', (gen) =>
    gen.circle(
      0,
      0,
      CAVE_CRYSTAL_PAD_RADIUS * 2,
      roughOpts('#faf5e8', { fillStyle: 'solid', strokeWidth: 3.4 })
    )
  )
  drawRoughCached(ctx, 'cave:crystal-pad-ring', (gen) =>
    gen.circle(
      0,
      0,
      (CAVE_CRYSTAL_PAD_RADIUS - 13) * 2,
      roughOpts('rgba(41, 163, 214, 0.22)', {
        hachureGap: 4.5,
        stroke: '#29a3d6',
        strokeLineDash: [9, 6],
        strokeWidth: 3.2
      })
    )
  )
  ctx.restore()

  // Lush Potion-Craft-style dense crystal growth lining the potato geode walls using the uploaded crystal sprite!
  const crystalSprite = getStorySprite(sprites, cave.crystalAssetId, 'crystal')
  const crystalDims = computeSpriteDrawSize(crystalSprite, 46)
  const rings: readonly { count: number; wallScale: number; sizeScale: number; phase: number }[] = [
    { count: 54, phase: 0, sizeScale: 1.15, wallScale: 1.03 },
    { count: 40, phase: 0.08, sizeScale: 0.85, wallScale: 0.94 }
  ]

  for (const ring of rings) {
    for (let i = 0; i < ring.count; i++) {
      const angle = (Math.PI * 2 * i) / ring.count + ring.phase
      // Leave a clean doorway opening at the bottom exit (angle ≈ PI/2).
      const distFromExit = Math.abs(
        Math.atan2(Math.sin(angle - Math.PI / 2), Math.cos(angle - Math.PI / 2))
      )
      if (distFromExit < 0.23) continue

      const pt = getGeodeWallPoint(angle, ring.wallScale)
      const jitterRot = Math.sin(i * 4.7 + ring.phase * 20) * 0.28
      const jitterScale = ring.sizeScale * (0.86 + ((i * 37) % 10) * 0.03)
      const cw = crystalDims.w * jitterScale
      const ch = crystalDims.h * jitterScale
      // Point the top of the crystal sprite inward toward the geode center.
      const inwardRot = angle - Math.PI / 2 + jitterRot

      ctx.save()
      ctx.translate(pt.x, pt.y)
      ctx.rotate(inwardRot)
      ctx.drawImage(crystalSprite, -cw / 2, -ch * 0.85, cw, ch)
      ctx.restore()
    }
  }

  // Twinkling stardust glints nestled in the crystal crust.
  for (let i = 0; i < 24; i++) {
    const angle = (Math.PI * 2 * i) / 24 + 0.13
    const distFromExit = Math.abs(
      Math.atan2(Math.sin(angle - Math.PI / 2), Math.cos(angle - Math.PI / 2))
    )
    if (distFromExit < 0.24) continue
    const pt = getGeodeWallPoint(angle, 0.95)
    const twinkle = 0.35 + 0.65 * Math.abs(Math.sin(sim.elapsedSec * 2.8 + i * 1.1))
    ctx.save()
    ctx.globalAlpha = twinkle
    drawStarShape(
      ctx,
      pt.x,
      pt.y,
      5 + (i % 2) * 2.5,
      RAINBOW_AURA_COLORS[i % RAINBOW_AURA_COLORS.length] ?? '#fffdf7'
    )
    ctx.restore()
  }

  // Exit threshold at bottom + 3 chunky golden arrows pointing DOWN (out of the cave)!
  ctx.save()
  const exitPulse = 0.75 + 0.25 * Math.sin(sim.elapsedSec * 4)
  ctx.save()
  ctx.translate(CAVE_EXIT_X, CAVE_EXIT_Y + 6)
  ctx.globalAlpha = exitPulse
  drawRoughCached(ctx, 'cave:exit-oval', (gen) =>
    gen.ellipse(
      0,
      0,
      112,
      44,
      roughOpts('rgba(245, 196, 35, 0.34)', {
        fillStyle: 'solid',
        roughness: 1.15,
        stroke: '#f5c423',
        strokeWidth: 3.8
      })
    )
  )
  ctx.restore()

  ctx.fillStyle = INK_HEX
  ctx.font = `16px ${HAND_FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(FR.arcade.story.exitCave, CAVE_EXIT_X, CAVE_EXIT_Y + 6)
  ctx.restore()

  const exitArrows: readonly { x: number; y: number; angle: number; phase: number }[] = [
    { angle: Math.PI / 2, phase: 0, x: CAVE_EXIT_X, y: CAVE_EXIT_Y + 46 },
    { angle: Math.PI / 2 - 0.35, phase: 0.7, x: CAVE_EXIT_X - 54, y: CAVE_EXIT_Y + 32 },
    { angle: Math.PI / 2 + 0.35, phase: 1.4, x: CAVE_EXIT_X + 54, y: CAVE_EXIT_Y + 32 }
  ]
  for (const arr of exitArrows) {
    const nudge = Math.sin(sim.elapsedSec * 5.5 + arr.phase) * 6
    drawCaveEntryArrow(
      ctx,
      arr.x + Math.cos(arr.angle) * nudge,
      arr.y + Math.sin(arr.angle) * nudge,
      arr.angle
    )
  }
}

function drawCrystalPedestal(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteCache,
  pedestal: CrystalPedestalState,
  crystalAssetId: string | null,
  elapsedSec: number
): void {
  const pulse = 0.72 + 0.28 * Math.sin(pedestal.pulsePhase)

  // Radiant golden Rough.js rune ring on the floor
  ctx.save()
  ctx.translate(pedestal.x, pedestal.y + 4)
  ctx.save()
  ctx.globalAlpha = 0.45 * pulse
  drawRoughCached(ctx, 'glow:pedestal-fill', (gen) =>
    gen.ellipse(
      0,
      0,
      176,
      68,
      roughOpts('#f5c423', { fillWeight: 2, hachureGap: 4.5, stroke: 'none' })
    )
  )
  ctx.restore()

  const ringColor = pedestal.activated ? '#3bc9db' : '#f5c423'
  drawRoughCached(ctx, `glow:pedestal-ring:${ringColor}`, (gen) =>
    gen.ellipse(
      0,
      0,
      144,
      56,
      roughOpts(undefined, {
        stroke: ringColor,
        strokeLineDash: [12, 8],
        strokeWidth: 3.6
      })
    )
  )
  ctx.restore()

  drawShadow(ctx, pedestal.x, pedestal.y + 4, 52)

  // Carved stone & gold pedestal pillar
  ctx.save()
  ctx.translate(pedestal.x, pedestal.y)
  drawRoughCached(ctx, 'world:pedestal-base', (gen) =>
    gen.rectangle(-42, -20, 84, 24, roughOpts('#e8dec6'))
  )
  drawRoughCached(ctx, 'world:pedestal-col', (gen) =>
    gen.rectangle(-28, -56, 56, 38, roughOpts('#fffdf7'))
  )
  drawRoughCached(ctx, 'world:pedestal-cap', (gen) =>
    gen.rectangle(-36, -68, 72, 16, roughOpts('#f5c423'))
  )
  ctx.restore()

  if (pedestal.activated) {
    // Glowing crystal now hovering atop the pedestal!
    const sprite = getStorySprite(sprites, crystalAssetId, 'crystal')
    const bob = Math.sin(elapsedSec * 4) * 6
    ctx.save()
    ctx.translate(pedestal.x, pedestal.y - 74 + bob)
    ctx.drawImage(sprite, -30, -60, 60, 60)
    ctx.restore()
  } else {
    // Animated golden arrows inviting the player to place the crystal!
    const arrows: readonly { dx: number; dy: number; phase: number }[] = [
      { dx: 0, dy: 62, phase: 0 },
      { dx: -74, dy: 28, phase: 0.8 },
      { dx: 74, dy: 28, phase: 1.6 }
    ]
    for (const arr of arrows) {
      const angle = Math.atan2(-arr.dy, -arr.dx)
      const nudge = Math.sin(elapsedSec * 5.5 + arr.phase) * 6
      drawCaveEntryArrow(
        ctx,
        pedestal.x + arr.dx + Math.cos(angle) * nudge,
        pedestal.y + arr.dy + Math.sin(angle) * nudge,
        angle
      )
    }
  }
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

function drawBossArenaFrame(
  ctx: CanvasRenderingContext2D,
  sim: GameSimulation,
  viewW: number,
  viewH: number,
  elapsedSec: number,
  worldZoom: number
): void {
  const halfW = Math.max(140, sim.viewW / 2 - BOSS_ARENA_PAD_X) * worldZoom
  const topOffset = Math.max(100, sim.viewH / 2 - BOSS_ARENA_PAD_TOP) * worldZoom
  const bottomOffset = Math.max(90, sim.viewH / 2 - BOSS_ARENA_PAD_BOTTOM) * worldZoom
  const left = Math.max(10, viewW / 2 - halfW - 20)
  const right = Math.min(viewW - 10, viewW / 2 + halfW + 20)
  const top = Math.max(10, viewH / 2 - topOffset - 22)
  const bottom = Math.min(viewH - 10, viewH / 2 + bottomOffset + 20)
  const w = Math.max(80, right - left)
  const h = Math.max(80, bottom - top)
  const pulse = 0.55 + 0.35 * Math.sin(elapsedSec * 3.8)

  ctx.save()
  // Outer soft golden vignette frame
  ctx.strokeStyle = `rgba(245, 196, 35, ${(0.28 * pulse).toFixed(3)})`
  ctx.lineWidth = 14
  ctx.beginPath()
  ctx.roundRect(left, top, w, h, 28)
  ctx.stroke()

  // Crisp hand-drawn Rough.js dashed golden arena border (bucketed to 40px steps to keep cache tiny).
  const rw = Math.max(80, Math.round(w / 40) * 40)
  const rh = Math.max(80, Math.round(h / 40) * 40)
  ctx.translate(left, top)
  ctx.scale(w / rw, h / rh)
  ctx.globalAlpha = 0.88 * pulse
  drawRoughCached(ctx, `hud:boss-arena:${String(rw)}:${String(rh)}`, (gen) =>
    gen.rectangle(
      0,
      0,
      rw,
      rh,
      roughOpts(undefined, {
        roughness: 1.25,
        stroke: '#f5c423',
        strokeLineDash: [22, 12],
        strokeWidth: 4.2
      })
    )
  )
  ctx.restore()
}

function drawBossSplashOverlay(
  ctx: CanvasRenderingContext2D,
  sim: GameSimulation,
  sprites: SpriteCache,
  viewW: number,
  viewH: number
): void {
  const pedestal = sim.story.pedestal
  const total = Math.max(0.01, pedestal.bossSplashTotalSec)
  const progress = 1 - Math.max(0, pedestal.bossSplashTimerSec) / total
  const fadeIn = Math.min(1, progress / 0.16)
  const fadeOut = progress > 0.8 ? Math.max(0, (1 - progress) / 0.2) : 1
  const alpha = fadeIn * fadeOut
  const cx = viewW / 2
  const cy = viewH / 2
  const gigaBoss = sim.enemies.find((enemy) => enemy.isGigaBoss)

  ctx.save()
  ctx.globalAlpha = alpha

  // Darkened dramatic vignette backdrop
  const vignette = ctx.createRadialGradient(
    cx,
    cy,
    Math.min(viewW, viewH) * 0.12,
    cx,
    cy,
    Math.max(viewW, viewH) * 0.72
  )
  vignette.addColorStop(0, 'rgba(54, 24, 62, 0.58)')
  vignette.addColorStop(1, 'rgba(22, 12, 26, 0.88)')
  ctx.fillStyle = vignette
  ctx.fillRect(0, 0, viewW, viewH)

  // Rotating comic starburst rays
  ctx.save()
  ctx.translate(cx, cy - 16)
  ctx.rotate(sim.elapsedSec * 0.9)
  const rayCount = 16
  const outerR = Math.max(viewW, viewH) * 0.85
  for (let i = 0; i < rayCount; i++) {
    const a0 = (Math.PI * 2 * i) / rayCount
    const a1 = a0 + (Math.PI * 2) / (rayCount * 2.1)
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(Math.cos(a0) * outerR, Math.sin(a0) * outerR)
    ctx.lineTo(Math.cos(a1) * outerR, Math.sin(a1) * outerR)
    ctx.closePath()
    ctx.fillStyle = i % 2 === 0 ? 'rgba(245, 196, 35, 0.34)' : 'rgba(223, 59, 44, 0.26)'
    ctx.fill()
  }
  ctx.restore()

  // Enlarged Giga-Boss sticker with golden crown
  const sprite = getAssetSprite(
    sprites,
    gigaBoss?.assetId ?? null,
    'enemy',
    gigaBoss?.variantIndex ?? 0
  )
  const popScale =
    progress < 0.22 ? 0.4 + (progress / 0.22) * 0.75 : 1.05 + Math.sin(sim.elapsedSec * 11) * 0.04
  const baseSize = Math.min(viewW, viewH) * 0.44
  const dims = computeSpriteDrawSize(sprite, baseSize)

  ctx.save()
  ctx.translate(cx, cy + dims.h * 0.34)
  ctx.scale(popScale, popScale)
  ctx.rotate(Math.sin(sim.elapsedSec * 9) * 0.05)

  // Golden Rough.js paper glow behind boss
  const glowR = Math.max(dims.w, dims.h) * 0.58
  ctx.save()
  ctx.translate(0, -dims.h * 0.48)
  ctx.scale(glowR / 100, glowR / 100)
  drawRoughCached(ctx, 'overlay:boss-glow', (gen) =>
    gen.circle(
      0,
      0,
      200,
      roughOpts('rgba(255, 244, 194, 0.35)', {
        fillWeight: 3,
        hachureGap: 8,
        roughness: 1.3,
        stroke: 'rgba(245, 196, 35, 0.65)',
        strokeWidth: 3
      })
    )
  )
  ctx.restore()

  ctx.drawImage(sprite, -dims.w / 2, -dims.h, dims.w, dims.h)
  drawGoldenCrown(ctx, 0, -dims.h - 14, Math.max(38, dims.w * 0.26))
  ctx.restore()

  // Big comic French title banner (Patrick Hand unbolded with crisp dark ink outline)
  const titleText = FR.arcade.story.bossSplashTitle
  const fontSize = Math.round(Math.min(82, Math.max(46, viewW * 0.085)))
  ctx.save()
  ctx.translate(cx, cy + dims.h * 0.44 + 44)
  ctx.scale(popScale, popScale)
  ctx.font = `${String(fontSize)}px ${HAND_FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = INK_HEX
  ctx.lineWidth = 12
  ctx.strokeText(titleText, 0, 0)
  ctx.fillStyle = '#f5c423'
  ctx.fillText(titleText, 0, 0)
  ctx.restore()

  ctx.restore()
}

function drawBossHealthBar(
  ctx: CanvasRenderingContext2D,
  viewW: number,
  hp: number,
  maxHp: number,
  topY = 70,
  compact = false
): number {
  const hearts = Math.max(1, maxHp)
  const maxBarW = Math.max(140, viewW - 24)
  const maxSpacing = compact ? 18 : 24
  const leadPad = compact ? 42 : 56
  const singleRowFits = hearts * maxSpacing + leadPad <= maxBarW
  const twoRows = !singleRowFits && hearts > 10
  const cols = twoRows ? Math.ceil(hearts / 2) : hearts
  const availableForPips = Math.max(80, maxBarW - leadPad)
  const spacing = Math.min(maxSpacing, Math.max(12, Math.floor(availableForPips / cols)))
  const pipDiameter = compact ? 10 : spacing <= 16 ? 11 : spacing <= 19 ? 13 : 15
  const barH = twoRows ? (compact ? 44 : 60) : compact ? 28 : 42
  const pillW = Math.round(Math.min(maxBarW, cols * spacing + leadPad))
  const x = Math.round((viewW - pillW) / 2)

  ctx.save()
  ctx.translate(x, topY)
  drawRoughCached(ctx, `hud:boss-bar:${String(pillW)}:${String(barH)}`, (gen) =>
    gen.rectangle(0, 0, pillW, barH, roughOpts('#fffdf7', { fillStyle: 'solid', strokeWidth: 2.4 }))
  )

  drawIcon(ctx, 'crown', compact ? 19 : 24, barH / 2, compact ? 18 : 24, INK_HEX)

  for (let i = 0; i < hearts; i++) {
    const row = twoRows ? Math.floor(i / cols) : 0
    const col = twoRows ? i % cols : i
    const cx = (compact ? 38 : 48) + col * spacing
    const cy = twoRows ? (row === 0 ? barH * 0.32 : barH * 0.68) : barH / 2
    const filled = i < hp
    ctx.save()
    ctx.translate(cx, cy)
    drawRoughCached(ctx, `hud:boss-pip:${String(pipDiameter)}:${filled ? '1' : '0'}`, (gen) =>
      gen.circle(
        0,
        0,
        pipDiameter,
        roughOpts(filled ? '#df3b2c' : '#e6dfd0', { hachureGap: 2.6, strokeWidth: 1.8 })
      )
    )
    ctx.restore()
  }
  ctx.restore()
  return topY + barH
}

function drawCaveArrowKeysHint(
  ctx: CanvasRenderingContext2D,
  sim: GameSimulation,
  _viewW: number,
  viewH: number
): void {
  const keySize = 44
  const gap = 8
  const baseX = 24 + keySize + gap
  const baseY = viewH - 28 - keySize
  const p = sim.player
  const isMoving = Math.hypot(p.vx, p.vy) > 20
  const pulseIndex = Math.floor(sim.elapsedSec * 2.2) % 4

  const keys: {
    cx: number
    cy: number
    angle: number
    active: boolean
    pulse: boolean
  }[] = [
    {
      active: isMoving && p.vy < -25,
      angle: -Math.PI / 2,
      cx: baseX + keySize / 2,
      cy: baseY - keySize - gap + keySize / 2,
      pulse: !isMoving && pulseIndex === 0
    },
    {
      active: isMoving && p.vx < -25,
      angle: Math.PI,
      cx: baseX - keySize - gap + keySize / 2,
      cy: baseY + keySize / 2,
      pulse: !isMoving && pulseIndex === 1
    },
    {
      active: isMoving && p.vy > 25,
      angle: Math.PI / 2,
      cx: baseX + keySize / 2,
      cy: baseY + keySize / 2,
      pulse: !isMoving && pulseIndex === 2
    },
    {
      active: isMoving && p.vx > 25,
      angle: 0,
      cx: baseX + keySize + gap + keySize / 2,
      cy: baseY + keySize / 2,
      pulse: !isMoving && pulseIndex === 3
    }
  ]

  ctx.save()

  // Soft Rough.js paper backing card behind the 4 arrow keys so they stand out against the geode.
  const cardX = baseX - keySize - gap - 12
  const cardY = baseY - keySize - gap - 12
  const cardW = keySize * 3 + gap * 2 + 24
  const cardH = keySize * 2 + gap + 24
  ctx.save()
  ctx.translate(cardX, cardY)
  ctx.globalAlpha = 0.9
  drawRoughCached(ctx, 'hud:cave-card', (gen) =>
    gen.rectangle(0, 0, cardW, cardH, roughOpts('#fffdf7', { fillStyle: 'solid', strokeWidth: 3 }))
  )
  ctx.restore()

  for (const key of keys) {
    const half = keySize / 2
    const pressOffset = key.active ? 2 : 0
    const x = key.cx - half
    const y = key.cy - half + pressOffset

    // Keycap base shadow.
    if (!key.active) {
      ctx.save()
      ctx.translate(x, y + 4)
      ctx.globalAlpha = 0.22
      drawRoughCached(ctx, 'hud:cave-key-shadow', (gen) =>
        gen.rectangle(
          0,
          0,
          keySize,
          keySize,
          roughOpts(INK_HEX, { fillStyle: 'solid', stroke: 'none' })
        )
      )
      ctx.restore()
    }

    // Keycap surface (sunny gold when pressed or gently pulsing while idle).
    const keyFill = key.active ? '#f5c423' : key.pulse ? '#ffe680' : '#fffdf7'
    ctx.save()
    ctx.translate(x, y)
    drawRoughCached(ctx, `hud:cave-key:${keyFill}`, (gen) =>
      gen.rectangle(0, 0, keySize, keySize, roughOpts(keyFill))
    )
    ctx.restore()

    // Bold hand-drawn directional triangle arrow.
    ctx.save()
    ctx.translate(key.cx, key.cy + pressOffset)
    ctx.rotate(key.angle)
    drawRoughCached(ctx, 'hud:cave-key-tri', (gen) =>
      gen.polygon(
        [
          [10, 0],
          [-7, -9],
          [-7, 9]
        ],
        roughOpts(INK_HEX, { fillStyle: 'solid', strokeWidth: 1.8 })
      )
    )
    ctx.restore()
  }

  ctx.restore()
}

function drawCapturedPointer(ctx: CanvasRenderingContext2D, sim: GameSimulation): void {
  const { cursorX, cursorY, heroCenterX, heroCenterY } = sim.pointerCursor
  const dist = Math.hypot(cursorX - heroCenterX, cursorY - heroCenterY)
  const inDeadzone = dist <= POINTER_DEADZONE_RADIUS_PX

  ctx.save()

  // Subtle outer Rough.js circular boundary showing the captured cursor leash.
  ctx.save()
  ctx.translate(heroCenterX, heroCenterY)
  drawRoughCached(ctx, 'hud:ptr-leash', (gen) =>
    gen.circle(
      0,
      0,
      POINTER_CAPTURE_RADIUS_PX * 2,
      roughOpts(undefined, {
        roughness: 1,
        stroke: 'rgba(43, 41, 45, 0.16)',
        strokeLineDash: [8, 8],
        strokeWidth: 2
      })
    )
  )

  // Inner deadzone Rough.js ring (stop zone).
  drawRoughCached(ctx, `hud:ptr-deadzone:${inDeadzone ? '1' : '0'}`, (gen) =>
    gen.circle(
      0,
      0,
      POINTER_DEADZONE_RADIUS_PX * 2,
      roughOpts(undefined, {
        roughness: 0.9,
        stroke: inDeadzone ? 'rgba(79, 164, 68, 0.34)' : 'rgba(43, 41, 45, 0.14)',
        strokeLineDash: [5, 5],
        strokeWidth: 1.9
      })
    )
  )
  ctx.restore()

  // Hand-drawn cartoon cursor: soft cream dot inside the stop zone, chunky directional arrowhead outside.
  if (inDeadzone) {
    ctx.save()
    ctx.translate(cursorX, cursorY)
    drawRoughCached(ctx, 'hud:ptr-dot', (gen) =>
      gen.circle(0, 0, 14, roughOpts('#fffdf7', { fillStyle: 'solid', strokeWidth: 2.2 }))
    )
    ctx.restore()
  } else {
    const angle = Math.atan2(cursorY - heroCenterY, cursorX - heroCenterX)
    ctx.translate(cursorX, cursorY)
    ctx.rotate(angle)
    drawRoughCached(ctx, 'hud:ptr-arrow', (gen) =>
      gen.polygon(
        [
          [15, 0],
          [-9, -11],
          [-3.5, 0],
          [-9, 11]
        ],
        roughOpts('#f5c423')
      )
    )
  }

  ctx.restore()
}

function drawWorldWeatherParticles(ctx: CanvasRenderingContext2D, sim: GameSimulation): void {
  const weather = sim.weather
  if (!weather.activeKind || weather.activeKind === 'flashlight') return
  const fade = Math.min(
    1,
    weather.remainingSec / 1.5,
    (weather.totalSec - weather.remainingSec) / 1.2
  )
  ctx.save()
  ctx.globalAlpha = Math.max(0, Math.min(1, fade))

  if (weather.activeKind === 'rain') {
    for (const part of weather.particles) {
      const scale = part.size / 30
      ctx.save()
      ctx.translate(part.x, part.y)
      ctx.scale(scale, scale)
      drawRoughCached(ctx, `weather:rain:${part.color}`, (gen) =>
        gen.line(
          0,
          0,
          -8.4,
          30,
          roughOpts(undefined, { roughness: 1.25, stroke: part.color, strokeWidth: 3 })
        )
      )
      ctx.restore()
    }
  } else if (weather.activeKind === 'leaves') {
    for (const part of weather.particles) {
      const scale = part.size / 18
      ctx.save()
      ctx.translate(part.x, part.y)
      ctx.rotate(part.rotation)
      ctx.scale(scale, scale)
      drawRoughCached(ctx, `weather:leaf:${part.color}`, (gen) =>
        gen.polygon(
          [
            [-19, 0],
            [-10, -9],
            [0, -11],
            [11, -8],
            [19, 0],
            [11, 8],
            [0, 11],
            [-10, 9]
          ],
          roughOpts(part.color, {
            fillWeight: 1.7,
            hachureGap: 3.8,
            roughness: 1.2,
            strokeWidth: 1.9
          })
        )
      )
      drawRoughCached(ctx, 'weather:leaf-vein', (gen) =>
        gen.linearPath(
          [
            [-23, 0],
            [-15, 0],
            [14, 0]
          ],
          roughOpts(undefined, { roughness: 0.9, stroke: INK_HEX, strokeWidth: 1.5 })
        )
      )
      ctx.restore()
    }
  } else {
    for (const part of weather.particles) {
      const bounce = Math.abs(Math.sin(part.phase)) * 4
      const scale = part.size / 11
      ctx.save()
      ctx.translate(part.x, part.y - bounce)
      ctx.scale(scale, scale)
      drawRoughCached(ctx, `weather:snow:${part.color}`, (gen) =>
        gen.circle(
          0,
          0,
          22,
          roughOpts(part.color, {
            fillStyle: 'solid',
            roughness: 1.1,
            stroke: 'rgba(41, 163, 214, 0.72)',
            strokeWidth: 2
          })
        )
      )
      ctx.restore()
    }
  }
  ctx.restore()
}

function drawFlashlightWeatherOverlay(
  ctx: CanvasRenderingContext2D,
  sim: GameSimulation,
  camLeft: number,
  camTop: number,
  viewW: number,
  viewH: number,
  worldZoom: number
): void {
  const weather = sim.weather
  const fade = Math.min(
    1,
    weather.remainingSec / 1.8,
    (weather.totalSec - weather.remainingSec) / 1.5
  )
  if (fade <= 0.01) return

  const px = (sim.player.x - camLeft) * worldZoom
  const py = (sim.player.y - 28 - camTop) * worldZoom
  const outerR = Math.max(viewW, viewH) * 0.72
  const innerR = 145 * worldZoom

  ctx.save()
  const grad = ctx.createRadialGradient(px, py, innerR, px, py, Math.max(260, outerR * 0.52))
  grad.addColorStop(0, 'rgba(20, 16, 46, 0)')
  grad.addColorStop(0.55, `rgba(20, 16, 46, ${(0.56 * fade).toFixed(3)})`)
  grad.addColorStop(1, `rgba(14, 11, 34, ${(0.82 * fade).toFixed(3)})`)
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, viewW, viewH)

  // Subtle sketchy Rough.js dashed beam rim around the flashlight cutout.
  ctx.save()
  ctx.translate(px, py)
  ctx.rotate(sim.elapsedSec * 0.12)
  ctx.scale(innerR / 100, innerR / 100)
  ctx.globalAlpha = 0.42 * fade
  drawRoughCached(ctx, 'weather:flashlight-rim', (gen) =>
    gen.circle(
      0,
      0,
      200,
      roughOpts(undefined, {
        roughness: 1.25,
        stroke: '#fff4cc',
        strokeLineDash: [16, 12],
        strokeWidth: 3.2
      })
    )
  )
  ctx.restore()

  // Glowing cartoon eyes twinkling in the dark on off-beam enemies!
  ctx.fillStyle = `rgba(245, 196, 35, ${(0.9 * fade).toFixed(3)})`
  for (const enemy of sim.enemies) {
    const ex = (enemy.x - camLeft) * worldZoom
    const ey = (enemy.y - 38 * enemy.scale - camTop) * worldZoom
    if (ex < 0 || ex > viewW || ey < 0 || ey > viewH) continue
    if (Math.hypot(ex - px, ey - py) < 150 * worldZoom) continue
    ctx.beginPath()
    ctx.arc(ex - 6, ey, 3.2, 0, Math.PI * 2)
    ctx.arc(ex + 6, ey, 3.2, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

function drawCaveCrystal(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteCache,
  cave: CrystalCaveState,
  elapsedSec: number
): void {
  const sprite = getStorySprite(sprites, cave.crystalAssetId, 'crystal')
  const bob = Math.sin(cave.crystalBobPhase) * 10
  const size = 96

  ctx.save()
  ctx.fillStyle = 'rgba(102, 217, 232, 0.35)'
  ctx.beginPath()
  ctx.arc(
    CAVE_CRYSTAL_X,
    CAVE_CRYSTAL_Y - 40 + bob,
    56 + Math.sin(elapsedSec * 5) * 6,
    0,
    Math.PI * 2
  )
  ctx.fill()
  ctx.restore()

  drawShadow(ctx, CAVE_CRYSTAL_X, CAVE_CRYSTAL_Y + 6, 30)
  ctx.save()
  ctx.translate(CAVE_CRYSTAL_X, CAVE_CRYSTAL_Y - 12 + bob)
  ctx.rotate(Math.sin(cave.crystalBobPhase * 0.7) * 0.08)
  ctx.drawImage(sprite, -size / 2, -size, size, size)
  ctx.restore()
}

function drawPowerBadge(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  effect: FoodEffect,
  ratio: number,
  pulseScale = 1
): void {
  const icons: Record<FoodEffect, IconName> = {
    bouncy: 'bounce',
    fire: 'flame',
    freeze: 'snow',
    ghost: 'ghost',
    giant: 'arrowUp',
    rainbow: 'star',
    tiny: 'arrowDown',
    turbo: 'bolt'
  }

  ctx.save()
  ctx.translate(cx, cy)
  ctx.scale(pulseScale, pulseScale)
  drawRoughCached(ctx, 'hud:power-bg', (gen) =>
    gen.circle(0, 0, 56, roughOpts('#fffdf7', { fillStyle: 'solid', strokeWidth: 2.8 }))
  )

  const steps = Math.max(0, Math.min(24, Math.round(ratio * 24)))
  if (steps > 0) {
    const endAngle = -Math.PI / 2 + (Math.PI * 2 * steps) / 24
    const arcColor = FOOD_EFFECT_COLORS[effect]
    drawRoughCached(ctx, `hud:power-arc:${arcColor}:${String(steps)}`, (gen) =>
      gen.arc(
        0,
        0,
        44,
        44,
        -Math.PI / 2,
        endAngle,
        false,
        roughOpts(undefined, { roughness: 1.1, stroke: arcColor, strokeWidth: 4.6 })
      )
    )
  }

  drawIcon(ctx, icons[effect], 0, 0, 24, INK_HEX)
  ctx.restore()
}

function drawFoodEatPopup(ctx: CanvasRenderingContext2D, sim: GameSimulation): void {
  const popup = sim.eatPopup
  if (!popup) return
  const elapsed = Math.max(0, popup.totalSec - popup.remainingSec)
  const progress = Math.min(1, elapsed / Math.max(0.01, popup.totalSec))
  const popScale =
    progress < 0.16
      ? 0.4 + (progress / 0.16) * 0.8
      : progress < 0.28
        ? 1.2 - ((progress - 0.16) / 0.12) * 0.2
        : 1
  const alpha = progress > 0.72 ? Math.max(0, (1 - progress) / 0.28) : 1

  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(popup.x, popup.y)
  ctx.scale(popScale, popScale)
  ctx.rotate(Math.sin(elapsed * 9) * 0.04)
  ctx.font = `36px ${HAND_FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = '#fffdf7'
  ctx.lineWidth = 11
  ctx.strokeText(popup.label, 0, 0)
  ctx.strokeStyle = INK_HEX
  ctx.lineWidth = 6
  ctx.strokeText(popup.label, 0, 0)
  ctx.fillStyle = FOOD_EFFECT_COLORS[popup.effect]
  ctx.fillText(popup.label, 0, 0)
  ctx.restore()
}

function drawFoodEffectOverlay(
  ctx: CanvasRenderingContext2D,
  sim: GameSimulation,
  viewW: number,
  viewH: number
): void {
  const effect = sim.player.foodEffect
  if (!effect) return
  const remaining = sim.player.foodEffectTimerSec
  const t = sim.elapsedSec
  const warnFactor =
    remaining <= FOOD_EFFECT_WARN_SEC
      ? Math.max(0.18, (remaining / FOOD_EFFECT_WARN_SEC) * (0.65 + 0.35 * Math.sin(t * 14)))
      : 1
  const cx = viewW / 2
  const cy = viewH / 2
  const outerR = Math.hypot(cx, cy)
  const innerR = Math.min(viewW, viewH) * 0.41

  ctx.save()
  ctx.globalAlpha = warnFactor

  switch (effect) {
    case 'turbo': {
      // Animated Rough.js comic speed lines / wind streaks around all four edges.
      for (let i = 0; i < 20; i++) {
        const angle = (i * Math.PI * 2) / 20 + Math.sin(t * 3 + i) * 0.03
        const pulse = (t * 2.4 + i * 0.37) % 1
        const rStart = outerR * (0.76 - pulse * 0.1)
        const rEnd = outerR * (0.98 - pulse * 0.05)
        const len = Math.max(20, rEnd - rStart)
        ctx.save()
        ctx.translate(cx + Math.cos(angle) * rStart, cy + Math.sin(angle) * rStart)
        ctx.rotate(angle)
        ctx.scale(len / 80, 1)
        drawRoughCached(ctx, 'overlay:turbo-line', (gen) =>
          gen.line(
            0,
            0,
            80,
            0,
            roughOpts(undefined, { stroke: 'rgba(245, 196, 35, 0.78)', strokeWidth: 3.2 })
          )
        )
        ctx.restore()
      }
      break
    }
    case 'rainbow': {
      // Soft prismatic rainbow border glow cycling smoothly around the screen edges.
      const hue = (t * 120) % 360
      const grad = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR)
      grad.addColorStop(0, 'rgba(255,255,255,0)')
      grad.addColorStop(0.7, `hsla(${String(hue)}, 90%, 60%, 0.14)`)
      grad.addColorStop(1, `hsla(${String((hue + 65) % 360)}, 92%, 58%, 0.34)`)
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, viewW, viewH)
      break
    }
    case 'giant': {
      // Warm amber/gold impact vignette.
      const grad = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR)
      grad.addColorStop(0, 'rgba(245, 159, 0, 0)')
      grad.addColorStop(0.72, 'rgba(223, 59, 44, 0.12)')
      grad.addColorStop(1, 'rgba(245, 159, 0, 0.34)')
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, viewW, viewH)
      break
    }
    case 'bouncy': {
      // Playful mint/yellow springy edge glow synced to the hero's hop height.
      const hopSync = Math.min(1, sim.player.hopHeight / 32)
      const grad = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR)
      grad.addColorStop(0, 'rgba(79, 164, 68, 0)')
      grad.addColorStop(0.72, `rgba(123, 211, 78, ${(0.1 + hopSync * 0.12).toFixed(3)})`)
      grad.addColorStop(1, `rgba(245, 196, 35, ${(0.22 + hopSync * 0.18).toFixed(3)})`)
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, viewW, viewH)
      break
    }
    case 'tiny': {
      // Soft magnifying-glass Rough.js vignette frame around edges.
      const grad = ctx.createRadialGradient(cx, cy, innerR * 1.02, cx, cy, outerR)
      grad.addColorStop(0, 'rgba(41, 163, 214, 0)')
      grad.addColorStop(0.8, 'rgba(41, 163, 214, 0.12)')
      grad.addColorStop(1, 'rgba(30, 62, 86, 0.32)')
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, viewW, viewH)
      ctx.save()
      ctx.translate(cx, cy)
      ctx.scale((viewW * 0.9) / 200, (viewH * 0.88) / 200)
      drawRoughCached(ctx, 'overlay:tiny-lens', (gen) =>
        gen.circle(
          0,
          0,
          200,
          roughOpts(undefined, { stroke: 'rgba(255, 253, 247, 0.6)', strokeWidth: 2 })
        )
      )
      ctx.restore()
      break
    }
    case 'fire': {
      // Flickering warm orange/red ember vignette & rising sparks along edges.
      const flick = 0.85 + Math.sin(t * 15) * 0.15
      const grad = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR)
      grad.addColorStop(0, 'rgba(242, 100, 25, 0)')
      grad.addColorStop(0.72, `rgba(242, 100, 25, ${(0.14 * flick).toFixed(3)})`)
      grad.addColorStop(1, `rgba(223, 59, 44, ${(0.34 * flick).toFixed(3)})`)
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, viewW, viewH)
      for (let i = 0; i < 14; i++) {
        const edgeSide = i % 2 === 0 ? 0.04 + ((i * 0.012) % 0.08) : 0.96 - ((i * 0.012) % 0.08)
        const x = viewW * edgeSide + Math.sin(t * 4 + i * 2) * 14
        const y = viewH - ((t * 75 + i * 93) % (viewH * 0.92))
        const emberColor = i % 2 === 0 ? '#ffd43b' : '#ff7b00'
        const scale = (4 + (i % 3)) / 8
        ctx.save()
        ctx.translate(x, y)
        ctx.scale(scale, scale)
        drawRoughCached(ctx, `overlay:ember:${emberColor}`, (gen) =>
          gen.circle(
            0,
            0,
            16,
            roughOpts(emberColor, {
              fillStyle: 'solid',
              roughness: 1.2,
              stroke: '#df3b2c',
              strokeWidth: 1.8
            })
          )
        )
        ctx.restore()
      }
      break
    }
    case 'freeze': {
      // Icy cyan frost edge vignette & drifting snowflake icons along edges.
      const grad = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR)
      grad.addColorStop(0, 'rgba(78, 197, 241, 0)')
      grad.addColorStop(0.7, 'rgba(116, 192, 252, 0.16)')
      grad.addColorStop(1, 'rgba(28, 126, 214, 0.36)')
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, viewW, viewH)
      for (let i = 0; i < 12; i++) {
        const onLeft = i % 2 === 0
        const x = onLeft ? 28 + ((i * 19) % 72) : viewW - 28 - ((i * 19) % 72)
        const y = ((t * 38 + i * 87) % (viewH + 32)) - 16
        drawIcon(ctx, 'snow', x, y, 18 + (i % 2) * 6, 'rgba(255, 255, 255, 0.85)')
      }
      break
    }
    case 'ghost': {
      // Soft lavender/misty ethereal edge vignette.
      const drift = 0.88 + Math.sin(t * 2.8) * 0.12
      const grad = ctx.createRadialGradient(cx, cy, innerR * 0.96, cx, cy, outerR)
      grad.addColorStop(0, 'rgba(157, 127, 232, 0)')
      grad.addColorStop(0.7, `rgba(182, 160, 242, ${(0.18 * drift).toFixed(3)})`)
      grad.addColorStop(1, `rgba(104, 78, 170, ${(0.36 * drift).toFixed(3)})`)
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, viewW, viewH)
      break
    }
  }

  ctx.restore()
}

function drawEventBanner(
  ctx: CanvasRenderingContext2D,
  viewW: number,
  icon: IconName,
  label: string,
  remainingSec: number,
  topY = 74
): void {
  const fade = Math.min(1, remainingSec / 0.6)
  const isNarrow = viewW < 520
  const fontSize = isNarrow ? 17 : 20
  ctx.save()
  ctx.globalAlpha = fade
  ctx.font = `${String(fontSize)}px ${HAND_FONT}`
  const textW = ctx.measureText(label).width
  const pillW = Math.round(Math.min(viewW - 24, textW + (isNarrow ? 58 : 72)))
  const pillH = isNarrow ? 40 : 46
  const x = Math.round((viewW - pillW) / 2)
  const y = topY

  ctx.save()
  ctx.translate(x, y)
  drawRoughCached(ctx, `hud:event-banner:${String(pillW)}:${String(pillH)}`, (gen) =>
    gen.rectangle(0, 0, pillW, pillH, roughOpts('#fffdf7', { fillStyle: 'solid', strokeWidth: 3 }))
  )
  ctx.restore()

  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#221f1a'
  drawIcon(ctx, icon, x + (isNarrow ? 26 : 32), y + pillH / 2, isNarrow ? 22 : 26, INK_HEX)
  ctx.fillText(label, x + (isNarrow ? 44 : 52), y + pillH / 2 + 1, pillW - (isNarrow ? 52 : 62))
  ctx.restore()
}

function drawGhostJoystick(ctx: CanvasRenderingContext2D, touch: TouchOverlayState): void {
  const vec = computeJoystickVector(
    touch.joystickAnchorX,
    touch.joystickAnchorY,
    touch.joystickCurrentX,
    touch.joystickCurrentY
  )

  ctx.save()
  // Translucent cream outer ring anchored where the thumb landed.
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
  // Subtle deadzone inner ring.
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

  // Golden steering nub + directional arrowhead pointing toward thumb travel.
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
    const angle = Math.atan2(vec.clampedDy, vec.clampedDx)
    ctx.rotate(angle)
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

function drawCaveTouchDpad(
  ctx: CanvasRenderingContext2D,
  layout: TouchControlsLayout,
  activeDir: TouchOverlayState['activeDpadDir']
): void {
  const { dpad, dpadCard } = layout
  ctx.save()

  // Soft translucent Rough.js paper backing card so the D-pad stands out cleanly over purple goo.
  ctx.save()
  ctx.translate(dpadCard.x, dpadCard.y)
  ctx.globalAlpha = 0.88
  drawRoughCached(
    ctx,
    `touch:dpad-card:${String(Math.round(dpadCard.w))}:${String(Math.round(dpadCard.h))}`,
    (gen) =>
      gen.rectangle(
        0,
        0,
        Math.round(dpadCard.w),
        Math.round(dpadCard.h),
        roughOpts('#fffdf7', { fillStyle: 'solid', strokeWidth: 2.8 })
      )
  )
  ctx.restore()

  for (const btn of dpad) {
    const isActive = activeDir === btn.dir
    const pressOffset = isActive ? 2 : 0
    const y = btn.y + pressOffset

    if (!isActive) {
      ctx.save()
      ctx.translate(btn.x, y + 4)
      ctx.scale(btn.size / 64, btn.size / 64)
      ctx.globalAlpha = 0.22
      drawRoughCached(ctx, 'touch:dpad-shadow', (gen) =>
        gen.rectangle(0, 0, 64, 64, roughOpts(INK_HEX, { fillStyle: 'solid', stroke: 'none' }))
      )
      ctx.restore()
    }

    const fill = isActive ? '#f5c423' : '#fffdf7'
    ctx.save()
    ctx.translate(btn.x, y)
    drawRoughCached(ctx, `touch:dpad-key:${String(btn.size)}:${fill}`, (gen) =>
      gen.rectangle(0, 0, btn.size, btn.size, roughOpts(fill, { fillStyle: 'solid' }))
    )
    ctx.restore()

    ctx.save()
    ctx.translate(btn.x + btn.size / 2, y + btn.size / 2)
    ctx.rotate(btn.angle)
    drawRoughCached(ctx, 'touch:dpad-tri', (gen) =>
      gen.polygon(
        [
          [12, 0],
          [-9, -11],
          [-9, 11]
        ],
        roughOpts(INK_HEX, { fillStyle: 'solid', strokeWidth: 1.8 })
      )
    )
    ctx.restore()
  }

  ctx.restore()
}

function drawTouchActionButtons(
  ctx: CanvasRenderingContext2D,
  sim: GameSimulation,
  sprites: SpriteCache,
  layout: TouchControlsLayout,
  touch: TouchOverlayState,
  canShowMount: boolean
): void {
  const { attack, mount } = layout

  // Contextual Mount / Dismount button (left/above Attack, shown only when nearby or mounted).
  if (canShowMount) {
    const pressOffset = touch.mountPressed ? 2 : 0
    const fill = touch.mountPressed ? '#ffe066' : '#fffdf7'
    ctx.save()
    ctx.translate(mount.cx, mount.cy + pressOffset)
    if (!touch.mountPressed) {
      ctx.save()
      ctx.translate(0, 4)
      ctx.scale(mount.radius / 40, mount.radius / 40)
      ctx.globalAlpha = 0.22
      drawRoughCached(ctx, 'touch:circle-shadow', (gen) =>
        gen.circle(0, 0, 80, roughOpts(INK_HEX, { fillStyle: 'solid', stroke: 'none' }))
      )
      ctx.restore()
    }
    ctx.globalAlpha = 0.94
    drawRoughCached(ctx, `touch:btn-mount:${fill}`, (gen) =>
      gen.circle(0, 0, mount.radius * 2, roughOpts(fill, { fillStyle: 'solid', strokeWidth: 2.8 }))
    )
    const activeMount = sim.player.mount
    if (activeMount) {
      const mSprite = getAssetSprite(
        sprites,
        activeMount.assetId,
        'mount',
        activeMount.variantIndex
      )
      const dims = getSpriteDimensions(mSprite)
      const aspect = dims.w > 0 && dims.h > 0 ? dims.w / dims.h : 1
      const dw = aspect >= 1 ? 38 : 38 * aspect
      const dh = aspect >= 1 ? 38 / aspect : 38
      ctx.drawImage(mSprite, -dw / 2, -dh / 2, dw, dh)
    } else {
      drawIcon(ctx, 'paw', 0, 0, 28, INK_HEX)
    }
    ctx.restore()
  }

  // Primary Attack / Swing circular button showing the equipped weapon (or a hand-drawn icon).
  const attackOffset = touch.attackPressed ? 2 : 0
  const attackFill = touch.attackPressed ? '#f5c423' : '#fffdf7'
  ctx.save()
  ctx.translate(attack.cx, attack.cy + attackOffset)
  if (!touch.attackPressed) {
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
  drawRoughCached(ctx, `touch:btn-attack:${attackFill}`, (gen) =>
    gen.circle(
      0,
      0,
      attack.radius * 2,
      roughOpts(attackFill, { fillStyle: 'solid', strokeWidth: 3 })
    )
  )
  const weapon = sim.player.weapon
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

function drawKeyHints(
  ctx: CanvasRenderingContext2D,
  viewW: number,
  viewH: number,
  highlightMountKey: boolean
): void {
  if (viewW < 520) return
  const pills: readonly { key: string; label: string; highlighted?: boolean }[] = [
    { key: 'Espace', label: FR.arcade.swingKeyHint },
    { highlighted: highlightMountKey, key: 'E', label: FR.arcade.swapKeyHint },
    { key: 'F', label: FR.arcade.honkKeyHint },
    { key: 'C', label: FR.arcade.chaosKeyHint }
  ]
  ctx.save()
  ctx.font = `16px ${HAND_FONT}`
  let rightX = viewW - 16
  for (let i = pills.length - 1; i >= 0; i--) {
    const pill = pills[i]
    if (!pill) continue
    const keyW = ctx.measureText(pill.key).width + 12
    const labelW = ctx.measureText(pill.label).width + 8
    const totalW = keyW + labelW + 10
    const leftX = rightX - totalW
    const topY = viewH - 42

    const pillW = Math.round(totalW)
    const pillFill = pill.highlighted ? '#fff4cc' : '#fffdf7'
    ctx.save()
    ctx.translate(leftX, topY)
    drawRoughCached(ctx, `hud:keyhint:${String(pillW)}:${pillFill}`, (gen) =>
      gen.rectangle(
        0,
        0,
        pillW,
        28,
        roughOpts(pillFill, { fillStyle: 'solid', strokeWidth: pill.highlighted ? 2.6 : 2 })
      )
    )
    ctx.restore()

    const capW = Math.round(keyW)
    const capFill = pill.highlighted ? '#f5c423' : '#f5e8c8'
    ctx.save()
    ctx.translate(leftX + 4, topY + 4)
    drawRoughCached(ctx, `hud:keyhint-cap:${String(capW)}:${capFill}`, (gen) =>
      gen.rectangle(0, 0, capW, 20, roughOpts(capFill, { fillStyle: 'solid', stroke: 'none' }))
    )
    ctx.restore()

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
