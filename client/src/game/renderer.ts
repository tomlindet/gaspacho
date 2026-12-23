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
  type AnimalEntity,
  CAVE_CRYSTAL_PAD_RADIUS,
  CAVE_CRYSTAL_X,
  CAVE_CRYSTAL_Y,
  CAVE_EXIT_X,
  CAVE_EXIT_Y,
  CAVE_PATH_HALF_WIDTH,
  CAVE_RX,
  CAVE_START_PAD_RADIUS,
  type CritterEntity,
  type CrystalCaveState,
  type CrystalPedestalState,
  type DecorEntity,
  type EnemyEntity,
  type FallingDrop,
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

    // Base warm sketch paper background (slightly cooler tinted paper inside the Crystal Geode).
    ctx.fillStyle = sim.story.location === 'cave' ? '#ede4f5' : '#faf5e8'
    ctx.fillRect(0, 0, viewW, viewH)

    ctx.save()
    ctx.translate(-camLeft, -camTop)

    // Subtle scrolling paper grain texture everywhere so cave & overworld share the same sketchbook!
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

    if (sim.story.location === 'cave') {
      drawCrystalCaveInterior(ctx, sim, sprites, camLeft, camTop, viewW, viewH)
    } else {
      // Ground patches from streamed chunks.
      drawGroundPatches(ctx, sim, sprites)

      // Subtle world grid stitch lines (very faint, like craft graph paper).
      drawGraphPaperGrid(ctx, camLeft, camTop, viewW, viewH)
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
            drawMount(ctx, sprites, mount, sim.elapsedSec)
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
      drawFlashlightWeatherOverlay(ctx, sim, camLeft, camTop, viewW, viewH)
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
  const { h, w } = computeSpriteDrawSize(sprite, BASE_ENTITY_PX * enemy.scale)
  const hop = Math.abs(Math.sin(enemy.wobblePhase)) * (enemy.isMega ? 12 : 8)
  const tilt = Math.sin(enemy.wobblePhase) * 0.09
  drawShadow(ctx, enemy.x, enemy.y, w * 0.35 * (1 - hop / 120))

  ctx.save()
  ctx.translate(enemy.x, enemy.y - hop)
  ctx.rotate(tilt)
  ctx.scale(enemy.facingX, 1)
  drawTinted(ctx, sprite, w, h, enemy.hitFlashSec > 0)
  ctx.restore()

  if (enemy.isGigaBoss) {
    drawGoldenCrown(ctx, enemy.x, enemy.y - h - hop - 6, 30)
  }

  // Tiny visual HP pips (no numbers!) when damaged or mega monster (Giga-Boss uses top HUD bar).
  if (!enemy.isGigaBoss && (enemy.hp < enemy.maxHp || enemy.isMega)) {
    const pipSpacing = enemy.isMega ? 14 : 11
    const startX = enemy.x - ((enemy.maxHp - 1) * pipSpacing) / 2
    const pipY = enemy.y - h - hop - 10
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
  elapsedSec: number
): void {
  const sprite = getAssetSprite(sprites, mount.assetId, 'mount', mount.variantIndex)
  const { h, w } = computeSpriteDrawSize(sprite, BASE_ENTITY_PX * mount.scale)
  const hop = Math.abs(Math.sin(mount.wobblePhase)) * 5
  const tilt = Math.sin(mount.wobblePhase) * 0.05
  drawShadow(ctx, mount.x, mount.y, w * 0.38)

  if (mount.isNearby) {
    ctx.save()
    ctx.strokeStyle = '#f5c423'
    ctx.lineWidth = 4
    ctx.setLineDash([7, 6])
    ctx.beginPath()
    ctx.ellipse(mount.x, mount.y, Math.max(46, w * 0.44), 19, 0, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
  }

  ctx.save()
  ctx.translate(mount.x, mount.y - hop)
  ctx.rotate(tilt)
  ctx.scale(mount.facingX, 1)
  ctx.drawImage(sprite, -w / 2, -h, w, h)
  ctx.restore()

  if (mount.isNearby) {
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
  ctx.fillStyle = 'rgba(255, 253, 247, 0.92)'
  ctx.beginPath()
  ctx.roundRect(-size / 2 - 5, -size - 5, size + 10, size + 15, 16)
  ctx.fill()

  // Pointer triangle toward the interactive object.
  ctx.fillStyle = INK_HEX
  ctx.beginPath()
  ctx.moveTo(0, 12)
  ctx.lineTo(-9, 2)
  ctx.lineTo(9, 2)
  ctx.closePath()
  ctx.fill()

  // Chunky 3D keycap base (bottom shadow lip).
  ctx.fillStyle = INK_HEX
  ctx.beginPath()
  ctx.roundRect(-size / 2, -size + 5, size, size, 12)
  ctx.fill()

  // Keycap face in bright golden yellow.
  ctx.fillStyle = '#f5c423'
  ctx.strokeStyle = INK_HEX
  ctx.lineWidth = 3.5
  ctx.beginPath()
  ctx.roundRect(-size / 2, -size, size, size, 12)
  ctx.fill()
  ctx.stroke()

  // Large high-contrast letter.
  ctx.fillStyle = INK_HEX
  ctx.font = `28px ${HAND_FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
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

  // Rainbow aura ring when powered up!
  if (p.foodEffect === 'rainbow') {
    const color =
      RAINBOW_AURA_COLORS[Math.floor(sim.elapsedSec * 10) % RAINBOW_AURA_COLORS.length] ?? '#ffca3a'
    ctx.save()
    ctx.strokeStyle = color
    ctx.lineWidth = 5
    ctx.beginPath()
    ctx.ellipse(p.x, p.y, heroDims.w * 0.45, heroDims.w * 0.18, 0, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
  }

  const speed = Math.hypot(p.vx, p.vy)
  const walkTilt = speed > 25 ? Math.sin(p.walkPhase) * 0.1 : Math.sin(sim.elapsedSec * 2.5) * 0.025
  const waveTilt = sim.finaleMode ? Math.sin(p.finaleWavePhase) * 0.18 : 0
  const squashX = p.hopHeight > 14 ? 0.94 : p.hopHeight > 3 ? 1.04 : 1
  const squashY = p.hopHeight > 14 ? 1.08 : p.hopHeight > 3 ? 0.96 : 1

  if (mountSprite && mountDims) {
    ctx.save()
    ctx.translate(p.x, p.y - p.hopHeight * 0.7)
    ctx.rotate(walkTilt * 0.85)
    ctx.scale(p.facingX * squashX, squashY)
    ctx.drawImage(mountSprite, -mountDims.w / 2, -mountDims.h, mountDims.w, mountDims.h)
    ctx.restore()
  }

  const riderOffsetY = mountDims ? mountDims.h * 0.38 : 0

  ctx.save()
  ctx.translate(p.x, p.y - p.hopHeight - riderOffsetY)
  ctx.rotate(walkTilt + waveTilt)
  ctx.scale(p.facingX * squashX, squashY)
  drawTinted(ctx, heroSprite, heroDims.w, heroDims.h, p.hitFlashSec > 0)
  ctx.restore()

  if (p.hasBossCrown) {
    drawGoldenCrown(ctx, p.x, p.y - p.hopHeight - riderOffsetY - heroDims.h - 4, 18 * scale)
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

      // Cartoon swoosh arc!
      ctx.save()
      ctx.translate(p.x, p.y - 26 * scale - p.hopHeight)
      ctx.strokeStyle = p.hasMagicianBoon
        ? 'rgba(186, 148, 255, 0.88)'
        : 'rgba(255, 253, 240, 0.85)'
      ctx.lineWidth = 14 * (1 - progress * 0.5)
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.arc(
        0,
        0,
        p.weapon.reachPx *
          0.82 *
          (p.foodEffect === 'giant' ? 1.2 : 1) *
          (p.hasMagicianBoon ? 1.2 : 1),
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
    ctx.fillStyle = '#fffdf7'
    ctx.strokeStyle = '#221f1a'
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.arc(0, 0, 14, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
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

  // Off-screen story compass beacons so kids can always spot where the Fairy, Magician, and Cave are!
  if (sim.story.location === 'world') {
    drawStoryWayfinders(ctx, sim, viewW, viewH)
  }

  // Active food power badge + permanent Fairy / Magician / Crystal boon icons (top-left).
  let badgeX = 44
  if (p.foodEffect) {
    const ratio = Math.max(0, p.foodEffectTimerSec / p.foodEffectDurationSec)
    drawPowerBadge(ctx, badgeX, 44, p.foodEffect, ratio)
    badgeX += 64
  }
  if (p.hasFairyBoon) {
    drawPermanentBoonBadge(ctx, badgeX, 44, 'fairy', '#ff85b3')
    badgeX += 56
  }
  if (p.hasMagicianBoon) {
    drawPermanentBoonBadge(ctx, badgeX, 44, 'wand', '#9775fa')
    badgeX += 56
  }
  if (p.hasCrystal) {
    drawPermanentBoonBadge(ctx, badgeX, 44, 'crystal', '#3bc9db')
    badgeX += 56
  }
  if (p.hasBossCrown) {
    drawPermanentBoonBadge(ctx, badgeX, 44, 'crown', '#f5c423')
  }

  // Giga-Boss health bar at top-center while the boss battle is raging!
  const gigaBoss = sim.enemies.find((enemy) => enemy.isGigaBoss)
  if (gigaBoss) {
    drawBossHealthBar(ctx, viewW, gigaBoss.hp, gigaBoss.maxHp)
  }

  // Equipped weapon mini-sticker (bottom-left).
  if (p.weapon) {
    const wSprite = getAssetSprite(sprites, p.weapon.assetId, 'weapon', p.weapon.variantIndex)
    const rawDims = getSpriteDimensions(wSprite)
    const aspect = rawDims.w > 0 && rawDims.h > 0 ? rawDims.w / rawDims.h : 1
    const drawW = aspect >= 1 ? 52 : 52 * aspect
    const drawH = aspect >= 1 ? 52 / aspect : 52
    ctx.save()
    ctx.fillStyle = 'rgba(255, 253, 247, 0.92)'
    ctx.strokeStyle = '#221f1a'
    ctx.lineWidth = 3.5
    ctx.beginPath()
    ctx.roundRect(16, viewH - 80, 64, 64, 16)
    ctx.fill()
    ctx.stroke()
    ctx.drawImage(wSprite, 48 - drawW / 2, viewH - 48 - drawH / 2, drawW, drawH)
    ctx.restore()
  }

  // Compact visual keycap hints (bottom-right, icon-first).
  drawKeyHints(ctx, viewW, viewH, p.mount !== null || sim.mounts.some((m) => m.isNearby))

  // Playful sandbox or story event banner (stacked cleanly below the Giga-Boss bar when active).
  if (sim.activeEvent) {
    drawEventBanner(
      ctx,
      viewW,
      sim.activeEvent.icon,
      sim.activeEvent.label,
      sim.activeEvent.remainingSec,
      gigaBoss ? 124 : 74
    )
  }
}

function drawStoryWayfinders(
  ctx: CanvasRenderingContext2D,
  sim: GameSimulation,
  viewW: number,
  viewH: number
): void {
  const targets: {
    active: boolean
    x: number
    y: number
    icon: IconName
    color: string
  }[] = [
    {
      active: Boolean(sim.story.fairy.assetId) && !sim.story.fairy.boonGranted,
      color: '#ec88b2',
      icon: 'fairy',
      x: sim.story.fairy.x,
      y: sim.story.fairy.y - 48
    },
    {
      active: Boolean(sim.story.magician.assetId) && !sim.story.magician.boonGranted,
      color: '#7e3b8c',
      icon: 'wand',
      x: sim.story.magician.x,
      y: sim.story.magician.y - 48
    },
    {
      active: Boolean(sim.story.crystalCave.assetId) && !sim.story.crystalCave.crystalCollected,
      color: '#1f8a7b',
      icon: 'crystal',
      x: sim.story.crystalCave.x,
      y: sim.story.crystalCave.y - 90
    },
    {
      active: sim.player.hasCrystal && !sim.story.pedestal.activated,
      color: '#f5c423',
      icon: 'bolt',
      x: sim.story.pedestal.x,
      y: sim.story.pedestal.y - 36
    }
  ]

  const padX = 48
  const padTop = 74
  const padBottom = 64
  const halfW = viewW / 2 - padX
  const halfH = viewH / 2 - (padTop + padBottom) / 2
  const centerX = viewW / 2
  const centerY = viewH / 2 + (padTop - padBottom) / 2

  for (const target of targets) {
    if (!target.active) continue
    const screenX = target.x - sim.cameraX + viewW / 2
    const screenY = target.y - sim.cameraY + viewH / 2
    // Only show wayfinder when the landmark is outside the visible viewport.
    if (screenX >= 28 && screenX <= viewW - 28 && screenY >= 28 && screenY <= viewH - 28) {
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
    const pulse = 1 + Math.sin(sim.elapsedSec * 5) * 0.08

    ctx.save()
    ctx.translate(bx, by)
    ctx.scale(pulse, pulse)

    // Pointer triangle towards the off-screen landmark
    ctx.save()
    ctx.rotate(angle)
    ctx.fillStyle = target.color
    ctx.strokeStyle = INK_HEX
    ctx.lineWidth = 2.5
    ctx.beginPath()
    ctx.moveTo(28, 0)
    ctx.lineTo(15, -9)
    ctx.lineTo(15, 9)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    ctx.restore()

    // Crisp circular sticker badge
    ctx.fillStyle = '#fffdf7'
    ctx.strokeStyle = INK_HEX
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.arc(0, 0, 21, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()

    ctx.strokeStyle = target.color
    ctx.lineWidth = 3.5
    ctx.beginPath()
    ctx.arc(0, 0, 16.5, 0, Math.PI * 2)
    ctx.stroke()

    drawIcon(ctx, target.icon, 0, 0, 22, INK_HEX)
    ctx.restore()
  }
}

function drawPermanentBoonBadge(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  icon: IconName,
  ringColor: string
): void {
  ctx.save()
  ctx.fillStyle = '#fffdf7'
  ctx.strokeStyle = '#221f1a'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.arc(cx, cy, 24, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  ctx.strokeStyle = ringColor
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.arc(cx, cy, 19, 0, Math.PI * 2)
  ctx.stroke()

  drawIcon(ctx, icon, cx, cy, 24, '#2b292d')
  ctx.restore()
}

function drawProjectile(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteCache,
  proj: ProjectileEntity
): void {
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
  const glowColor = isFairy ? 'rgba(236, 136, 178, 0.42)' : 'rgba(126, 59, 140, 0.38)'

  // Radiant magical sanctuary aura + rotating dashed magic circle on the ground
  ctx.save()
  const pulse = 1 + Math.sin(elapsedSec * 4 + npc.bobPhase) * 0.12
  ctx.fillStyle = glowColor
  ctx.beginPath()
  ctx.ellipse(npc.x, npc.y, 76 * pulse, 32 * pulse, 0, 0, Math.PI * 2)
  ctx.fill()

  ctx.translate(npc.x, npc.y)
  ctx.scale(1, 0.42)
  ctx.rotate(elapsedSec * (isFairy ? 0.9 : -0.7))
  ctx.strokeStyle = accentColor
  ctx.lineWidth = 4
  ctx.setLineDash([12, 10])
  ctx.beginPath()
  ctx.arc(0, 0, 68 * pulse, 0, Math.PI * 2)
  ctx.stroke()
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

  if (!npc.boonGranted) {
    const badgeY = npc.y - h - 24 + Math.sin(elapsedSec * 5) * 7
    ctx.save()
    ctx.fillStyle = '#fffdf7'
    ctx.strokeStyle = INK_HEX
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.arc(npc.x, badgeY, 18, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    drawIcon(ctx, isFairy ? 'fairy' : 'wand', npc.x, badgeY, 24, INK_HEX)
    ctx.restore()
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

  // Monumental glowing crystal sanctuary floor ring
  ctx.save()
  ctx.fillStyle = `rgba(31, 138, 123, ${(0.28 * pulse).toFixed(3)})`
  ctx.beginPath()
  ctx.ellipse(cave.x, cave.y + 8, Math.max(132, w * 0.46), 48, 0, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = `rgba(41, 163, 214, ${(0.34 * pulse).toFixed(3)})`
  ctx.beginPath()
  ctx.ellipse(cave.x, cave.y + 8, 76, 30, 0, 0, Math.PI * 2)
  ctx.fill()

  ctx.strokeStyle = '#29a3d6'
  ctx.lineWidth = 4
  ctx.setLineDash([10, 7])
  ctx.beginPath()
  ctx.ellipse(cave.x, cave.y + 6, 56, 23, 0, 0, Math.PI * 2)
  ctx.stroke()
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

  // Paper-cut white halo so the arrow pops cleanly on any floor color.
  ctx.strokeStyle = 'rgba(255, 253, 247, 0.92)'
  ctx.lineWidth = 8
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(18, 0)
  ctx.lineTo(0, -13)
  ctx.lineTo(0, -6)
  ctx.lineTo(-16, -6)
  ctx.lineTo(-16, 6)
  ctx.lineTo(0, 6)
  ctx.lineTo(0, 13)
  ctx.closePath()
  ctx.stroke()

  ctx.fillStyle = '#f5c423'
  ctx.strokeStyle = INK_HEX
  ctx.lineWidth = 3
  ctx.fill()
  ctx.stroke()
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
  ctx.strokeStyle = INK_HEX
  ctx.lineWidth = 4.5
  ctx.setLineDash([18, 6, 10, 5])
  traceGeodeOutline(ctx, 1.05)
  ctx.fill()
  ctx.stroke()
  ctx.setLineDash([])
  ctx.restore()

  // Hand-painted watercolor purple goo filling the potato geode (matching Gaspard's plum marker!).
  ctx.save()
  const gooGrad = ctx.createRadialGradient(0, -20, 40, 0, 0, CAVE_RX)
  gooGrad.addColorStop(0, '#c699e0')
  gooGrad.addColorStop(0.58, '#a66ec7')
  gooGrad.addColorStop(1, '#7e3b8c')
  ctx.fillStyle = gooGrad
  ctx.strokeStyle = INK_HEX
  ctx.lineWidth = 4
  traceGeodeOutline(ctx, 1)
  ctx.fill()
  ctx.stroke()

  // Soft felt-tip marker goo swirls & popping pastel bubbles!
  for (let i = 0; i < 28; i++) {
    const a = i * 2.39996
    const frac = 0.22 + ((i * 0.19) % 0.62)
    const pt = getGeodeWallPoint(a, frac)
    const cycle = (sim.elapsedSec * 0.85 + i * 0.37) % 1
    const radius = 5 + cycle * 11
    const alpha = Math.sin(cycle * Math.PI) * 0.55
    ctx.strokeStyle = `rgba(255, 253, 247, ${alpha.toFixed(3)})`
    ctx.fillStyle = `rgba(236, 136, 178, ${(alpha * 0.38).toFixed(3)})`
    ctx.lineWidth = 2.4
    ctx.beginPath()
    ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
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
    ctx.strokeStyle = '#1f8a7b'
    ctx.lineWidth = 4.5
    ctx.setLineDash([12, 6])
    traceGeodeOutline(ctx, ease)
    ctx.fill()
    ctx.stroke()
    ctx.setLineDash([])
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
    ctx.strokeStyle = '#f3e5c7'
    ctx.lineWidth = CAVE_PATH_HALF_WIDTH * 1.38
    tracePath()
    ctx.stroke()

    ctx.strokeStyle = 'rgba(155, 86, 48, 0.25)'
    ctx.lineWidth = 3
    ctx.setLineDash([10, 12])
    tracePath()
    ctx.stroke()
    ctx.setLineDash([])
    ctx.restore()
  }

  // Start / Exit paper-craft pad (bottom)
  ctx.save()
  ctx.fillStyle = '#faf5e8'
  ctx.strokeStyle = INK_HEX
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.arc(CAVE_EXIT_X, CAVE_EXIT_Y, CAVE_START_PAD_RADIUS, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
  ctx.restore()

  // Crystal Sanctuary paper-craft pad (top)
  ctx.save()
  ctx.fillStyle = '#faf5e8'
  ctx.strokeStyle = INK_HEX
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.arc(CAVE_CRYSTAL_X, CAVE_CRYSTAL_Y, CAVE_CRYSTAL_PAD_RADIUS, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = 'rgba(41, 163, 214, 0.2)'
  ctx.strokeStyle = '#29a3d6'
  ctx.lineWidth = 3.5
  ctx.setLineDash([8, 6])
  ctx.beginPath()
  ctx.arc(CAVE_CRYSTAL_X, CAVE_CRYSTAL_Y, CAVE_CRYSTAL_PAD_RADIUS - 13, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
  ctx.setLineDash([])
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
  ctx.fillStyle = `rgba(245, 196, 35, ${(0.34 * exitPulse).toFixed(3)})`
  ctx.strokeStyle = '#f5c423'
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.ellipse(CAVE_EXIT_X, CAVE_EXIT_Y + 6, 56, 22, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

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

  // Radiant golden rune ring on the floor
  ctx.save()
  ctx.fillStyle = `rgba(245, 196, 35, ${(0.28 * pulse).toFixed(3)})`
  ctx.beginPath()
  ctx.ellipse(pedestal.x, pedestal.y + 4, 88, 34, 0, 0, Math.PI * 2)
  ctx.fill()

  ctx.strokeStyle = pedestal.activated ? '#3bc9db' : '#f5c423'
  ctx.lineWidth = 4
  ctx.setLineDash([10, 8])
  ctx.beginPath()
  ctx.ellipse(pedestal.x, pedestal.y + 4, 72, 28, 0, 0, Math.PI * 2)
  ctx.stroke()
  ctx.restore()

  drawShadow(ctx, pedestal.x, pedestal.y + 4, 52)

  // Carved stone & gold pedestal pillar
  ctx.save()
  ctx.translate(pedestal.x, pedestal.y)
  ctx.fillStyle = '#e8dec6'
  ctx.strokeStyle = INK_HEX
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.roundRect(-42, -20, 84, 24, 8)
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = '#fffdf7'
  ctx.beginPath()
  ctx.roundRect(-28, -56, 56, 38, 6)
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = '#f5c423'
  ctx.beginPath()
  ctx.roundRect(-36, -68, 72, 16, 6)
  ctx.fill()
  ctx.stroke()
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
  const h = halfW * 0.78
  ctx.save()
  ctx.translate(x, y)
  ctx.fillStyle = '#f5c423'
  ctx.strokeStyle = INK_HEX
  ctx.lineWidth = Math.max(2.5, halfW * 0.14)
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(-halfW, 0)
  ctx.lineTo(-halfW * 0.85, -h)
  ctx.lineTo(-halfW * 0.32, -h * 0.42)
  ctx.lineTo(0, -h * 1.15)
  ctx.lineTo(halfW * 0.32, -h * 0.42)
  ctx.lineTo(halfW * 0.85, -h)
  ctx.lineTo(halfW, 0)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()

  // Tiny ruby gem in center
  ctx.fillStyle = '#df3b2c'
  ctx.beginPath()
  ctx.arc(0, -h * 0.3, Math.max(2.5, halfW * 0.14), 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function drawBossHealthBar(
  ctx: CanvasRenderingContext2D,
  viewW: number,
  hp: number,
  maxHp: number
): void {
  const hearts = Math.max(1, maxHp)
  const spacing = 24
  const pillW = Math.min(viewW - 32, hearts * spacing + 56)
  const x = (viewW - pillW) / 2
  const y = 70

  ctx.save()
  ctx.fillStyle = 'rgba(255, 253, 247, 0.94)'
  ctx.strokeStyle = INK_HEX
  ctx.lineWidth = 3.5
  ctx.beginPath()
  ctx.roundRect(x, y, pillW, 42, 21)
  ctx.fill()
  ctx.stroke()

  drawIcon(ctx, 'crown', x + 24, y + 21, 24, INK_HEX)

  const startX = x + 50
  for (let i = 0; i < hearts; i++) {
    const cx = startX + i * spacing
    const filled = i < hp
    ctx.fillStyle = filled ? '#df3b2c' : 'rgba(43, 41, 45, 0.16)'
    ctx.strokeStyle = INK_HEX
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.arc(cx, y + 21, 7.5, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }
  ctx.restore()
}

function drawCapturedPointer(ctx: CanvasRenderingContext2D, sim: GameSimulation): void {
  const { cursorX, cursorY, heroCenterX, heroCenterY } = sim.pointerCursor
  const dist = Math.hypot(cursorX - heroCenterX, cursorY - heroCenterY)
  const inDeadzone = dist <= POINTER_DEADZONE_RADIUS_PX

  ctx.save()

  // Subtle outer circular boundary showing the captured cursor leash.
  ctx.beginPath()
  ctx.setLineDash([7, 7])
  ctx.arc(heroCenterX, heroCenterY, POINTER_CAPTURE_RADIUS_PX, 0, Math.PI * 2)
  ctx.strokeStyle = 'rgba(43, 41, 45, 0.14)'
  ctx.lineWidth = 2
  ctx.stroke()

  // Inner deadzone ring (stop zone).
  ctx.beginPath()
  ctx.setLineDash([4, 5])
  ctx.arc(heroCenterX, heroCenterY, POINTER_DEADZONE_RADIUS_PX, 0, Math.PI * 2)
  ctx.strokeStyle = inDeadzone ? 'rgba(79, 164, 68, 0.28)' : 'rgba(43, 41, 45, 0.12)'
  ctx.lineWidth = 1.75
  ctx.stroke()
  ctx.setLineDash([])

  // Hand-drawn cartoon cursor: soft cream dot inside the stop zone, chunky directional arrowhead outside.
  if (inDeadzone) {
    ctx.beginPath()
    ctx.arc(cursorX, cursorY, 7, 0, Math.PI * 2)
    ctx.fillStyle = '#fffdf7'
    ctx.fill()
    ctx.strokeStyle = INK_HEX
    ctx.lineWidth = 2.5
    ctx.stroke()
  } else {
    const angle = Math.atan2(cursorY - heroCenterY, cursorX - heroCenterX)
    ctx.translate(cursorX, cursorY)
    ctx.rotate(angle)
    ctx.beginPath()
    ctx.moveTo(13, 0)
    ctx.lineTo(-8, -10)
    ctx.quadraticCurveTo(-3.5, 0, -8, 10)
    ctx.closePath()
    ctx.fillStyle = '#f5c423'
    ctx.fill()
    ctx.strokeStyle = INK_HEX
    ctx.lineWidth = 2.8
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.stroke()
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
    ctx.lineCap = 'round'
    for (const part of weather.particles) {
      ctx.strokeStyle = part.color
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.moveTo(part.x, part.y)
      ctx.lineTo(part.x - part.size * 0.28, part.y + part.size)
      ctx.stroke()
    }
  } else if (weather.activeKind === 'leaves') {
    for (const part of weather.particles) {
      ctx.save()
      ctx.translate(part.x, part.y)
      ctx.rotate(part.rotation)
      ctx.fillStyle = part.color
      ctx.strokeStyle = INK_HEX
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.ellipse(0, 0, part.size, part.size * 0.55, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.restore()
    }
  } else {
    for (const part of weather.particles) {
      const bounce = Math.abs(Math.sin(part.phase)) * 4
      ctx.fillStyle = part.color
      ctx.strokeStyle = 'rgba(41, 163, 214, 0.45)'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.arc(part.x, part.y - bounce, part.size, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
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
  viewH: number
): void {
  const weather = sim.weather
  const fade = Math.min(
    1,
    weather.remainingSec / 1.8,
    (weather.totalSec - weather.remainingSec) / 1.5
  )
  if (fade <= 0.01) return

  const px = sim.player.x - camLeft
  const py = sim.player.y - 28 - camTop
  const outerR = Math.max(viewW, viewH) * 0.72

  ctx.save()
  const grad = ctx.createRadialGradient(px, py, 145, px, py, Math.max(260, outerR * 0.52))
  grad.addColorStop(0, 'rgba(20, 16, 46, 0)')
  grad.addColorStop(0.55, `rgba(20, 16, 46, ${(0.56 * fade).toFixed(3)})`)
  grad.addColorStop(1, `rgba(14, 11, 34, ${(0.82 * fade).toFixed(3)})`)
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, viewW, viewH)

  // Glowing cartoon eyes twinkling in the dark on off-beam enemies!
  ctx.fillStyle = `rgba(245, 196, 35, ${(0.9 * fade).toFixed(3)})`
  for (const enemy of sim.enemies) {
    const ex = enemy.x - camLeft
    const ey = enemy.y - 38 * enemy.scale - camTop
    if (ex < 0 || ex > viewW || ey < 0 || ey > viewH) continue
    if (Math.hypot(ex - px, ey - py) < 150) continue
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
  ratio: number
): void {
  const colors: Record<FoodEffect, string> = {
    bouncy: '#4fa444',
    giant: '#df3b2c',
    rainbow: '#7e3b8c',
    tiny: '#29a3d6',
    turbo: '#f5c423'
  }
  const icons: Record<FoodEffect, IconName> = {
    bouncy: 'bounce',
    giant: 'arrowUp',
    rainbow: 'star',
    tiny: 'arrowDown',
    turbo: 'bolt'
  }

  ctx.save()
  ctx.fillStyle = '#fffdf7'
  ctx.strokeStyle = INK_HEX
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

  drawIcon(ctx, icons[effect], cx, cy, 24, INK_HEX)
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
  ctx.save()
  ctx.globalAlpha = fade
  ctx.font = `20px ${HAND_FONT}`
  const textW = ctx.measureText(label).width
  const pillW = textW + 72
  const x = (viewW - pillW) / 2
  const y = topY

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
  drawIcon(ctx, icon, x + 32, y + 23, 26, INK_HEX)
  ctx.fillText(label, x + 52, y + 24)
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

    ctx.fillStyle = pill.highlighted ? '#fff4cc' : 'rgba(255, 253, 247, 0.85)'
    ctx.strokeStyle = '#221f1a'
    ctx.lineWidth = pill.highlighted ? 3 : 2
    ctx.beginPath()
    ctx.roundRect(leftX, topY, totalW, 28, 10)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = pill.highlighted ? '#f5c423' : '#f5e8c8'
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
