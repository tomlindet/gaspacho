// Opening (GASPARD -> GASPACHO bonk gag) and closing (sunset bunting) wooden-letter splash scenes.
import { type Asset, clampDt, FR } from '@gaspacho/shared'

import { HAND_FONT } from '../hand-drawn.ts'
import { playLullabyNote, playSound, playWoodNote } from './audio.ts'
import {
  type ChaosState,
  createChaosState,
  drawChaosParticles,
  runChaosGuarded,
  triggerChaos,
  updateChaos
} from './chaos.ts'
import { drawRoughCached, roughOpts } from './rough-style.ts'
import { getHeroSprite, getReadyAssetImage, type HeroOption, type SpriteCache } from './sprites.ts'

export type SplashMode = 'closing' | 'opening-boot' | 'opening-launch'

type LetterSlot = {
  char: string
  assetId: string | null
  staticUrl: string | null
  variant: 'gag' | 'wood'
  x: number
  y: number
  targetX: number
  targetY: number
  vx: number
  vy: number
  rotation: number
  angularVel: number
  scaleX: number
  scaleY: number
  enterDelaySec: number
  entered: boolean
  knockedAway: boolean
  swayPhase: number
  swayAmp: number
  soundPlayed: boolean
}

type BonkerEntity = {
  active: boolean
  x: number
  y: number
  vx: number
  vy: number
  rotation: number
  hitTriggered: boolean
}

type TwinkleStar = {
  xFrac: number
  yFrac: number
  size: number
  phase: number
  speed: number
}

export type SplashScene = {
  mode: SplashMode
  autoFinish: boolean
  elapsedSec: number
  finished: boolean
  hero: HeroOption | null
  tomatoAssetId: string | null
  letters: LetterSlot[]
  bonker: BonkerEntity
  gagFired: boolean
  choSpawned: boolean
  fanfarePlayed: boolean
  shakeIntensity: number
  chaos: ChaosState
  stars: TwinkleStar[]
  viewW: number
  viewH: number
  fallbackCanvases: Map<string, HTMLCanvasElement>
}

const OPENING_DURATION_SEC = 3.65
const GAG_BONK_START_SEC = 1.48
const CHO_POP_SEC = 1.98
const LETTER_STAGGER_SEC = 0.125
const LETTER_SIZE_MAX_PX = 104
const LETTER_SIZE_MIN_PX = 48

const WOOD_CRAYON_COLORS = [
  '#df3b2c',
  '#f28c1b',
  '#1f8a7b',
  '#29a3d6',
  '#f5c423',
  '#7e3b8c',
  '#4fa444',
  '#ec88b2'
] as const

// Gaspard's real hand-colored wooden letter cutouts bundled as static assets.
const BUILTIN_LETTER_URLS: Readonly<Record<string, readonly string[]>> = {
  A: ['/letters/A.webp?v=3', '/letters/A2.webp?v=3'],
  C: ['/letters/C.webp?v=3'],
  D: ['/letters/D.webp?v=3'],
  G: ['/letters/G.webp?v=3'],
  H: ['/letters/H.webp?v=3'],
  O: ['/letters/O.webp?v=3'],
  P: ['/letters/P.webp?v=3'],
  R: ['/letters/R.webp?v=3'],
  S: ['/letters/S.webp?v=3']
}

const staticLetterCache = new Map<string, HTMLImageElement>()

export function preloadBuiltinLetterImages(): Promise<void> {
  if (typeof Image === 'undefined') return Promise.resolve()
  const urls = Object.values(BUILTIN_LETTER_URLS).flat()
  const loaders = urls.map(
    (url) =>
      new Promise<void>((resolve) => {
        const img = getOrLoadStaticLetter(url)
        if (!img || (img.complete && img.naturalWidth > 0)) {
          resolve()
          return
        }
        img.addEventListener(
          'load',
          () => {
            resolve()
          },
          { once: true }
        )
        img.addEventListener(
          'error',
          () => {
            resolve()
          },
          { once: true }
        )
      })
  )
  return Promise.all(loaders).then(() => undefined)
}

function getOrLoadStaticLetter(url: string): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null
  const existing = staticLetterCache.get(url)
  if (existing) return existing
  const img = new Image()
  img.decoding = 'async'
  img.src = url
  staticLetterCache.set(url, img)
  return img
}

function resolveBuiltinWordUrls(word: string): (string | null)[] {
  const used = new Map<string, number>()
  const out: (string | null)[] = []
  for (const ch of word.toUpperCase()) {
    const urls = BUILTIN_LETTER_URLS[ch]
    if (!urls || urls.length === 0) {
      out.push(null)
      continue
    }
    const idx = used.get(ch) ?? 0
    used.set(ch, idx + 1)
    const chosen = urls[idx % urls.length] ?? null
    if (chosen) getOrLoadStaticLetter(chosen)
    out.push(chosen)
  }
  return out
}

/**
 * Matches active `letter` assets by their single uppercase character name, preserving
 * multiple distinct scans of the same letter (e.g. two separate wooden "A"s in GASPARD).
 */
export function matchWordLetterAssets(
  word: string,
  letterAssets: readonly Asset[]
): (string | null)[] {
  const buckets = new Map<string, string[]>()
  const sorted = [...letterAssets]
    .filter((asset) => asset.category === 'letter' && asset.deletedAt === null)
    .sort((a, b) => a.createdAt - b.createdAt)

  for (const asset of sorted) {
    const ch = extractSingleLetter(asset.name)
    if (!ch) continue
    const list = buckets.get(ch) ?? []
    list.push(asset.id)
    buckets.set(ch, list)
  }

  const usedCount = new Map<string, number>()
  const result: (string | null)[] = []
  for (const rawChar of word.toUpperCase()) {
    const list = buckets.get(rawChar)
    if (!list || list.length === 0) {
      result.push(null)
      continue
    }
    const index = usedCount.get(rawChar) ?? 0
    usedCount.set(rawChar, index + 1)
    result.push(list[index % list.length] ?? null)
  }
  return result
}

/**
 * Finds the most recently uploaded active custom splash tomato asset, if any.
 */
export function findSplashTomatoAssetId(assets: readonly Asset[]): string | null {
  let best: Asset | null = null
  for (const asset of assets) {
    if (
      asset.deletedAt !== null ||
      asset.category !== 'story' ||
      asset.meta.storyRole !== 'splash_tomato'
    ) {
      continue
    }
    if (!best || asset.createdAt >= best.createdAt) {
      best = asset
    }
  }
  return best?.id ?? null
}

export function createSplashScene(options: {
  mode: SplashMode
  assets: readonly Asset[]
  hero: HeroOption | null
  viewW: number
  viewH: number
  autoFinish?: boolean
}): SplashScene {
  const { assets, autoFinish = true, hero, mode, viewH, viewW } = options
  const letterAssets = assets.filter((a) => a.category === 'letter' && a.deletedAt === null)
  const isClosing = mode === 'closing'
  const baseWord = 'GASPARD'
  const gagWord = 'CHO'

  const baseMatches = matchWordLetterAssets(baseWord, letterAssets)
  const gagMatches = matchWordLetterAssets(gagWord, letterAssets)
  const baseStaticUrls = resolveBuiltinWordUrls(baseWord)
  const gagStaticUrls = resolveBuiltinWordUrls(gagWord)

  const slots: LetterSlot[] = []
  const basePositions = computeWordLayout(
    baseWord.length,
    viewW,
    isClosing ? viewH * 0.25 : viewH * 0.45
  )

  for (let i = 0; i < baseWord.length; i++) {
    const char = baseWord[i] ?? 'G'
    const pos = basePositions[i] ?? { x: viewW / 2, y: viewH * 0.4 }
    slots.push({
      angularVel: 0,
      assetId: baseMatches[i] ?? null,
      char,
      enterDelaySec: i * LETTER_STAGGER_SEC,
      entered: false,
      knockedAway: false,
      rotation: isClosing ? (i % 2 === 0 ? -0.32 : 0.32) : i % 2 === 0 ? -0.22 : 0.22,
      scaleX: 1,
      scaleY: 1,
      soundPlayed: false,
      staticUrl: baseStaticUrls[i] ?? null,
      swayAmp: isClosing ? 0.16 + (i % 3) * 0.04 : 0,
      swayPhase: i * 0.9,
      targetX: pos.x,
      targetY: pos.y,
      variant: 'wood',
      vx: 0,
      vy: 0,
      x: pos.x,
      y: -140 - i * 35
    })
  }

  if (!isClosing) {
    // Hidden C, H, O letters wait below screen until the tomato/hero bonks R & D away!
    const finalPositions = computeWordLayout(8, viewW, viewH * 0.45)
    for (let i = 0; i < gagWord.length; i++) {
      const char = gagWord[i] ?? 'C'
      const pos = finalPositions[5 + i] ?? { x: viewW * 0.75, y: viewH * 0.45 }
      slots.push({
        angularVel: 0,
        assetId: gagMatches[i] ?? null,
        char,
        enterDelaySec: CHO_POP_SEC + i * 0.09,
        entered: false,
        knockedAway: false,
        rotation: (i - 1) * 0.18,
        scaleX: 0.4,
        scaleY: 1.4,
        soundPlayed: false,
        staticUrl: gagStaticUrls[i] ?? null,
        swayAmp: 0,
        swayPhase: i * 1.1,
        targetX: pos.x,
        targetY: pos.y,
        variant: 'gag',
        vx: 0,
        vy: 0,
        x: pos.x,
        y: viewH + 140
      })
    }
  }

  const stars: TwinkleStar[] = []
  for (let i = 0; i < 28; i++) {
    stars.push({
      phase: i * 0.73,
      size: 2.5 + (i % 4) * 1.4,
      speed: 1.4 + (i % 5) * 0.45,
      xFrac: ((i * 37 + 11) % 97) / 97,
      yFrac: ((i * 53 + 7) % 62) / 100
    })
  }

  return {
    autoFinish,
    bonker: {
      active: false,
      hitTriggered: false,
      rotation: 0,
      vx: 0,
      vy: 0,
      x: viewW + 140,
      y: viewH * 0.45
    },
    chaos: createChaosState(),
    choSpawned: false,
    elapsedSec: 0,
    fallbackCanvases: new Map(),
    fanfarePlayed: false,
    finished: false,
    gagFired: false,
    hero,
    letters: slots,
    mode,
    shakeIntensity: 0,
    stars,
    tomatoAssetId: findSplashTomatoAssetId(assets),
    viewH,
    viewW
  }
}

export function resizeSplashScene(scene: SplashScene, viewW: number, viewH: number): void {
  scene.viewW = viewW
  scene.viewH = viewH
  const isClosing = scene.mode === 'closing'
  const baseY = isClosing ? viewH * 0.25 : viewH * 0.45

  if (isClosing) {
    const positions = computeWordLayout(7, viewW, baseY)
    for (let i = 0; i < 7; i++) {
      const slot = scene.letters[i]
      const pos = positions[i]
      if (slot && pos) {
        slot.targetX = pos.x
        slot.targetY = pos.y
      }
    }
    return
  }

  const activeCount = scene.choSpawned ? 8 : 7
  const positions = computeWordLayout(activeCount, viewW, baseY)
  for (let i = 0; i < 5; i++) {
    const slot = scene.letters[i]
    const pos = positions[i]
    if (slot && pos) {
      slot.targetX = pos.x
      slot.targetY = pos.y
    }
  }
  if (!scene.choSpawned) {
    for (let i = 5; i < 7; i++) {
      const slot = scene.letters[i]
      const pos = positions[i]
      if (slot && pos) {
        slot.targetX = pos.x
        slot.targetY = pos.y
      }
    }
  } else {
    for (let i = 0; i < 3; i++) {
      const slot = scene.letters[7 + i]
      const pos = positions[5 + i]
      if (slot && pos) {
        slot.targetX = pos.x
        slot.targetY = pos.y
      }
    }
  }
}

/**
 * Handles a tap/click on the splash canvas. Returns `true` if a wooden letter was tapped
 * (causing it to doink/spin!), or `false` if the user tapped empty space (can skip opening).
 */
export function tapSplashAt(scene: SplashScene, x: number, y: number): boolean {
  const hitRadius = computeLetterSize(scene.viewW) * 0.65
  for (const slot of scene.letters) {
    if (!slot.entered || slot.knockedAway) continue
    if (Math.hypot(x - slot.x, y - slot.y) <= hitRadius) {
      slot.vy = -340
      slot.angularVel = (Math.random() - 0.5) * 14
      slot.scaleX = 1.28
      slot.scaleY = 0.74
      slot.swayAmp = Math.min(0.45, slot.swayAmp + 0.24)
      playSound('letterDoink')
      triggerChaos(scene.chaos, slot.x, slot.y, 'letter:tap')
      return true
    }
  }
  return false
}

export function stepSplashScene(scene: SplashScene, rawDtSec: number): void {
  const dt = clampDt(rawDtSec)
  if (dt <= 0) return

  scene.elapsedSec += dt
  scene.shakeIntensity = Math.max(0, scene.shakeIntensity - dt * 26)
  updateChaos(scene.chaos, dt)

  if (scene.mode === 'closing') {
    stepClosingScene(scene, dt)
    return
  }

  stepOpeningScene(scene, dt)
}

function stepOpeningScene(scene: SplashScene, dt: number): void {
  // 1. Trigger the goofy tomato / drawn hero charging in from the right!
  if (!scene.gagFired && scene.elapsedSec >= GAG_BONK_START_SEC) {
    scene.gagFired = true
    scene.bonker.active = true
    scene.bonker.x = scene.viewW + 120
    scene.bonker.y = scene.viewH * 0.45
    scene.bonker.vx = -Math.max(920, scene.viewW * 1.15)
    scene.bonker.vy = -60
    playSound('weaponSwing')
  }

  // 2. Move the bonker and smack R (index 5) & D (index 6) off-screen!
  if (scene.bonker.active) {
    scene.bonker.x += scene.bonker.vx * dt
    scene.bonker.y += scene.bonker.vy * dt
    scene.bonker.vy += 240 * dt
    scene.bonker.rotation -= 8 * dt

    const letterR = scene.letters[5]
    const letterD = scene.letters[6]
    if (!scene.bonker.hitTriggered && letterR && scene.bonker.x <= letterR.targetX + 55) {
      scene.bonker.hitTriggered = true
      scene.shakeIntensity = 13
      playSound('gagBonk')
      triggerChaos(scene.chaos, letterR.x, letterR.y, 'splash:bonk-r')
      if (letterD) {
        triggerChaos(scene.chaos, letterD.x, letterD.y, 'splash:bonk-d')
      }

      // Send R and D tumbling away!
      letterR.knockedAway = true
      letterR.vx = 420
      letterR.vy = -680
      letterR.angularVel = 12
      if (letterD) {
        letterD.knockedAway = true
        letterD.vx = 620
        letterD.vy = -540
        letterD.angularVel = 15
      }
      // Bounce bonker away hilariously upward-left
      scene.bonker.vx = -520
      scene.bonker.vy = -440
    }

    if (scene.bonker.x < -200 || scene.bonker.y < -260) {
      scene.bonker.active = false
    }
  }

  // 3. Re-center G-A-S-P-A and pop in C-H-O!
  if (!scene.choSpawned && scene.elapsedSec >= CHO_POP_SEC) {
    scene.choSpawned = true
    const finalPositions = computeWordLayout(8, scene.viewW, scene.viewH * 0.45)
    for (let i = 0; i < 5; i++) {
      const slot = scene.letters[i]
      const pos = finalPositions[i]
      if (slot && pos) {
        slot.targetX = pos.x
        slot.targetY = pos.y
      }
    }
    for (let i = 0; i < 3; i++) {
      const slot = scene.letters[7 + i]
      const pos = finalPositions[5 + i]
      if (slot && pos) {
        slot.targetX = pos.x
        slot.targetY = pos.y
        slot.x = pos.x
      }
    }
  }

  if (!scene.fanfarePlayed && scene.elapsedSec >= CHO_POP_SEC + 0.28) {
    scene.fanfarePlayed = true
    playSound('eventFanfare')
  }

  // 4. Spring physics for every letter slot
  for (let i = 0; i < scene.letters.length; i++) {
    const slot = scene.letters[i]
    if (!slot) continue

    if (slot.knockedAway) {
      slot.x += slot.vx * dt
      slot.y += slot.vy * dt
      slot.vy += 1500 * dt
      slot.rotation += slot.angularVel * dt
      continue
    }

    if (scene.elapsedSec < slot.enterDelaySec) continue

    if (!slot.entered) {
      slot.entered = true
      slot.vy = slot.variant === 'gag' ? -720 : 120
      slot.scaleX = 0.78
      slot.scaleY = 1.26
    }

    // Spring towards targetX, targetY
    const stiffness = 175
    const damping = 13.5
    slot.vx += (slot.targetX - slot.x) * stiffness * dt
    slot.vy += (slot.targetY - slot.y) * stiffness * dt
    slot.vx *= Math.exp(-damping * dt)
    slot.vy *= Math.exp(-damping * dt)

    const prevY = slot.y
    slot.x += slot.vx * dt
    slot.y += slot.vy * dt

    // Play woodblock clack on first landing near targetY
    if (
      !slot.soundPlayed &&
      ((prevY < slot.targetY && slot.y >= slot.targetY) || Math.abs(slot.y - slot.targetY) < 18)
    ) {
      slot.soundPlayed = true
      slot.scaleX = 1.24
      slot.scaleY = 0.78
      playWoodNote(i)
    }

    // Playful idle wave once GASPACHO is assembled
    const waveRot =
      scene.elapsedSec > CHO_POP_SEC + 0.3 ? Math.sin(scene.elapsedSec * 5.2 - i * 0.55) * 0.08 : 0
    const restRot = waveRot + (i % 2 === 0 ? -0.04 : 0.04)
    slot.angularVel += (restRot - slot.rotation) * 70 * dt
    slot.angularVel *= Math.exp(-8 * dt)
    slot.rotation += slot.angularVel * dt

    slot.scaleX += (1 - slot.scaleX) * Math.min(1, dt * 14)
    slot.scaleY += (1 - slot.scaleY) * Math.min(1, dt * 14)
  }

  if (scene.autoFinish && scene.elapsedSec >= OPENING_DURATION_SEC) {
    scene.finished = true
  }
}

function stepClosingScene(scene: SplashScene, dt: number): void {
  for (let i = 0; i < scene.letters.length; i++) {
    const slot = scene.letters[i]
    if (!slot) continue
    if (scene.elapsedSec < slot.enterDelaySec) continue

    if (!slot.entered) {
      slot.entered = true
      slot.vy = 180
      playLullabyNote(i)
    }

    // Soft hanging bunting drop + gentle continuous pendulum sway
    slot.vy += (slot.targetY - slot.y) * 95 * dt
    slot.vy *= Math.exp(-9.5 * dt)
    slot.y += slot.vy * dt
    slot.x += (slot.targetX - slot.x) * Math.min(1, dt * 10)

    slot.swayPhase += dt * (1.8 + (i % 3) * 0.25)
    slot.swayAmp = Math.max(0.06, slot.swayAmp * Math.exp(-dt * 0.45))
    slot.rotation = Math.sin(slot.swayPhase) * slot.swayAmp

    slot.scaleX += (1 - slot.scaleX) * Math.min(1, dt * 10)
    slot.scaleY += (1 - slot.scaleY) * Math.min(1, dt * 10)
  }
}

export function drawSplashScene(
  ctx: CanvasRenderingContext2D,
  scene: SplashScene,
  sprites: SpriteCache
): void {
  const { viewH, viewW } = scene
  ctx.save()

  if (scene.shakeIntensity > 0.2) {
    const sx = (Math.random() - 0.5) * scene.shakeIntensity * 2
    const sy = (Math.random() - 0.5) * scene.shakeIntensity * 2
    ctx.translate(sx, sy)
  }

  if (scene.mode === 'closing') {
    drawClosingBackdrop(ctx, scene)
  } else {
    drawOpeningBackdrop(ctx, scene)
  }

  const letterSize = computeLetterSize(viewW)

  // Draw hanging Rough.js bunting strings & cute pennant flags in closing mode
  if (scene.mode === 'closing') {
    const flagColors = ['#df3b2c', '#f5c423', '#29a3d6', '#4fa444', '#ec88b2'] as const
    ctx.save()
    for (let i = 0; i < scene.letters.length; i++) {
      const slot = scene.letters[i]
      if (!slot?.entered) continue
      const endX = slot.x
      const endY = slot.y - letterSize * 0.42
      const dx = endX - slot.targetX
      const dy = endY
      const len = Math.max(12, Math.hypot(dx, dy))
      const angle = Math.atan2(dy, dx)
      ctx.save()
      ctx.translate(slot.targetX, 0)
      ctx.rotate(angle)
      ctx.scale(len / 100, 1)
      drawRoughCached(ctx, 'splash:bunting-string', (gen) =>
        gen.line(
          0,
          0,
          100,
          0,
          roughOpts(undefined, {
            roughness: 1.1,
            stroke: 'rgba(255, 244, 214, 0.72)',
            strokeWidth: 2.6
          })
        )
      )
      ctx.restore()

      const flagColor = flagColors[i % flagColors.length] ?? '#f5c423'
      ctx.save()
      ctx.translate(slot.targetX, 4)
      drawRoughCached(ctx, `splash:bunting-flag:${flagColor}`, (gen) =>
        gen.polygon(
          [
            [-14, 0],
            [14, 0],
            [0, 22]
          ],
          roughOpts(flagColor, { hachureGap: 3.5, roughness: 1.15, strokeWidth: 2 })
        )
      )
      ctx.restore()
    }
    ctx.restore()
  }

  // Draw each wooden letter sprite (or procedural woodblock fallback)
  for (const slot of scene.letters) {
    if (!slot.entered) continue
    runChaosGuarded(scene.chaos, slot.x, slot.y, `splash:letter:${slot.char}`, () => {
      const sprite = resolveLetterSprite(scene, sprites, slot)
      const ratio = sprite.width > 0 && sprite.height > 0 ? sprite.width / sprite.height : 0.85
      const drawH = letterSize * (slot.variant === 'gag' ? 1.05 : 1)
      const drawW = Math.min(letterSize * 1.25, drawH * ratio)

      ctx.save()
      ctx.translate(slot.x, slot.y)
      ctx.rotate(slot.rotation)
      ctx.scale(slot.scaleX, slot.scaleY)

      // Soft paper-craft drop shadow
      ctx.fillStyle = 'rgba(34, 31, 26, 0.18)'
      ctx.beginPath()
      ctx.ellipse(0, drawH * 0.44, drawW * 0.42, drawH * 0.12, 0, 0, Math.PI * 2)
      ctx.fill()

      ctx.drawImage(sprite, -drawW / 2, -drawH / 2, drawW, drawH)
      ctx.restore()
    })
  }

  // Draw goofy charging tomato or chosen hero during the opening bonk gag
  if (scene.bonker.active) {
    runChaosGuarded(scene.chaos, scene.bonker.x, scene.bonker.y, 'splash:bonker', () => {
      drawBonker(ctx, scene, sprites, letterSize)
    })
  }

  // Draw chaos / star confetti particles on top
  drawChaosParticles(ctx, scene.chaos)

  // Subtle skip hint at bottom during auto-finishing opening splash
  if (scene.autoFinish && scene.mode !== 'closing' && scene.elapsedSec > 0.35) {
    ctx.save()
    ctx.font = `16px ${HAND_FONT}`
    ctx.textAlign = 'center'
    ctx.fillStyle = 'rgba(34, 31, 26, 0.52)'
    ctx.fillText(FR.arcade.splashSkipHint, viewW / 2, viewH - 26)
    ctx.restore()
  }

  ctx.restore()
}

function drawOpeningBackdrop(ctx: CanvasRenderingContext2D, scene: SplashScene): void {
  const { viewH, viewW } = scene
  // Soft warm translucent wash over the gently drifting paper world
  const grad = ctx.createRadialGradient(
    viewW / 2,
    viewH * 0.45,
    40,
    viewW / 2,
    viewH * 0.45,
    Math.max(viewW, viewH) * 0.75
  )
  grad.addColorStop(0, 'rgba(255, 251, 238, 0.88)')
  grad.addColorStop(1, 'rgba(250, 236, 200, 0.72)')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, viewW, viewH)

  // Playful spinning sunburst rays behind the wooden title
  ctx.save()
  ctx.translate(viewW / 2, viewH * 0.45)
  ctx.rotate(scene.elapsedSec * 0.14)
  ctx.fillStyle = 'rgba(245, 183, 0, 0.11)'
  const rayCount = 12
  const maxR = Math.hypot(viewW, viewH) * 0.65
  for (let i = 0; i < rayCount; i++) {
    const a0 = (Math.PI * 2 * i) / rayCount
    const a1 = a0 + Math.PI / rayCount
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.arc(0, 0, maxR, a0, a1)
    ctx.closePath()
    ctx.fill()
  }
  ctx.restore()
}

function drawClosingBackdrop(ctx: CanvasRenderingContext2D, scene: SplashScene): void {
  const { viewH, viewW } = scene
  const grad = ctx.createLinearGradient(0, 0, 0, viewH)
  grad.addColorStop(0, 'rgba(36, 40, 82, 0.88)')
  grad.addColorStop(0.55, 'rgba(130, 78, 122, 0.82)')
  grad.addColorStop(1, 'rgba(244, 152, 92, 0.84)')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, viewW, viewH)

  // Twinkling Rough.js stars
  for (const star of scene.stars) {
    const alpha = 0.35 + 0.65 * Math.abs(Math.sin(scene.elapsedSec * star.speed + star.phase))
    const scale = (star.size * 1.6) / 10
    ctx.save()
    ctx.translate(star.xFrac * viewW, star.yFrac * viewH)
    ctx.scale(scale, scale)
    ctx.globalAlpha = alpha
    drawRoughCached(ctx, 'splash:star', (gen) =>
      gen.polygon(
        [
          [0, -10],
          [3, -3],
          [10, 0],
          [3, 3],
          [0, 10],
          [-3, 3],
          [-10, 0],
          [-3, -3]
        ],
        roughOpts('#fff6c8', { fillStyle: 'solid', roughness: 1.05, stroke: 'none' })
      )
    )
    ctx.restore()
  }

  // Sleepy smiling Rough.js crescent moon in top-right corner
  const moonX = viewW - Math.min(110, viewW * 0.14)
  const moonY = Math.min(96, viewH * 0.16)
  ctx.save()
  ctx.translate(moonX, moonY)
  ctx.rotate(Math.sin(scene.elapsedSec * 0.9) * 0.08)
  drawRoughCached(ctx, 'splash:moon-body', (gen) =>
    gen.path(
      'M32 12 A34 34 0 1 1 16 -30 A26 26 0 1 0 32 12 Z',
      roughOpts('#ffe58f', { hachureGap: 3.8, roughness: 1.25, strokeWidth: 3 })
    )
  )
  drawRoughCached(ctx, 'splash:moon-eye', (gen) =>
    gen.arc(
      -12,
      2,
      9,
      9,
      0.15 * Math.PI,
      0.85 * Math.PI,
      false,
      roughOpts(undefined, { roughness: 0.9, strokeWidth: 2.6 })
    )
  )
  ctx.restore()
}

function drawBonker(
  ctx: CanvasRenderingContext2D,
  scene: SplashScene,
  sprites: SpriteCache,
  letterSize: number
): void {
  const size = letterSize * 1.25
  ctx.save()
  ctx.translate(scene.bonker.x, scene.bonker.y)
  ctx.rotate(scene.bonker.rotation)

  // Rough.js speed lines trailing behind
  for (let i = -1; i <= 1; i++) {
    ctx.save()
    ctx.translate(size * 0.45, i * 18)
    ctx.scale((size * 0.5) / 60, 1)
    drawRoughCached(ctx, 'splash:speed-line', (gen) =>
      gen.line(
        0,
        0,
        60,
        0,
        roughOpts(undefined, {
          roughness: 1.2,
          stroke: 'rgba(230, 57, 70, 0.65)',
          strokeWidth: 4
        })
      )
    )
    ctx.restore()
  }

  if (scene.mode === 'opening-launch' && scene.hero) {
    // When launching a game, Gaspard's chosen hero zooms in to bonk R & D into GASPACHO!
    const heroSprite = getHeroSprite(sprites, scene.hero.assetId, scene.hero.fallbackKey)
    ctx.drawImage(heroSprite, -size / 2, -size / 2, size, size)
  } else {
    // On boot, use Gaspard's uploaded splash tomato sprite when available, or the cartoon fallback.
    const customTomato = scene.tomatoAssetId
      ? getReadyAssetImage(sprites, scene.tomatoAssetId)
      : null
    if (customTomato) {
      const ratio =
        customTomato.naturalHeight > 0 ? customTomato.naturalWidth / customTomato.naturalHeight : 1
      const drawW = ratio >= 1 ? size : size * ratio
      const drawH = ratio >= 1 ? size / ratio : size
      ctx.drawImage(customTomato, -drawW / 2, -drawH / 2, drawW, drawH)
    } else {
      drawCartoonTomato(ctx, size * 0.48)
    }
  }
  ctx.restore()
}

function drawCartoonTomato(ctx: CanvasRenderingContext2D, r: number): void {
  const scale = r / 50
  ctx.save()
  ctx.scale(scale, scale)

  // White sticker rim
  drawRoughCached(ctx, 'splash:tomato-rim', (gen) =>
    gen.circle(0, 0, 110, roughOpts('#faf5e8', { fillStyle: 'solid', stroke: 'none' }))
  )

  // Plump red tomato body
  drawRoughCached(ctx, 'splash:tomato-body', (gen) =>
    gen.ellipse(0, 4, 100, 88, roughOpts('#e53935', { hachureGap: 4, strokeWidth: 4 }))
  )

  // Green leaf crown
  drawRoughCached(ctx, 'splash:tomato-leaf', (gen) =>
    gen.polygon(
      [
        [0, -47.5],
        [-14, -29],
        [-5, -32.5],
        [0, -21],
        [5, -32.5],
        [14, -29]
      ],
      roughOpts('#38a169', { hachureGap: 3.5, strokeWidth: 3.4 })
    )
  )

  // Cheeky googly eyes & grin
  drawRoughCached(ctx, 'splash:tomato-eyes', (gen) =>
    gen.circle(-14, -2, 17, roughOpts('#ffffff', { fillStyle: 'solid', strokeWidth: 3 }))
  )
  ctx.save()
  ctx.translate(25, 0)
  drawRoughCached(ctx, 'splash:tomato-eyes', (gen) =>
    gen.circle(-14, -2, 17, roughOpts('#ffffff', { fillStyle: 'solid', strokeWidth: 3 }))
  )
  ctx.restore()

  ctx.fillStyle = '#221f1a'
  ctx.beginPath()
  ctx.arc(-16, -2, 4, 0, Math.PI * 2)
  ctx.arc(9, -2, 4, 0, Math.PI * 2)
  ctx.fill()

  drawRoughCached(ctx, 'splash:tomato-grin', (gen) =>
    gen.arc(
      -1.5,
      9,
      24,
      24,
      0.15 * Math.PI,
      0.85 * Math.PI,
      false,
      roughOpts(undefined, { roughness: 1, strokeWidth: 3.4 })
    )
  )
  ctx.restore()
}

function resolveLetterSprite(
  scene: SplashScene,
  sprites: SpriteCache,
  slot: LetterSlot
): HTMLCanvasElement | HTMLImageElement {
  if (slot.assetId) {
    const ready = getReadyAssetImage(sprites, slot.assetId)
    if (ready) return ready
  }
  if (slot.staticUrl) {
    const staticImg = getOrLoadStaticLetter(slot.staticUrl)
    if (staticImg?.complete && staticImg.naturalWidth > 0) {
      return staticImg
    }
  }
  const key = `${slot.variant}:${slot.char}`
  const cached = scene.fallbackCanvases.get(key)
  if (cached) return cached
  const created = createWoodenLetterFallback(slot.char, slot.variant === 'gag')
  scene.fallbackCanvases.set(key, created)
  return created
}

function createWoodenLetterFallback(char: string, isGagAccent: boolean): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = 140
  canvas.height = 160
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas

  const code = char.charCodeAt(0)
  const color = isGagAccent
    ? '#e53935'
    : (WOOD_CRAYON_COLORS[code % WOOD_CRAYON_COLORS.length] ?? '#e63946')

  // Paper sticker outer silhouette
  drawRoughCached(ctx, 'splash:letter-rim', (gen) =>
    gen.rectangle(10, 12, 120, 136, roughOpts('#faf5e8', { fillStyle: 'solid', stroke: 'none' }))
  )

  // Warm wooden block tile
  const tileFill = isGagAccent ? '#ffe0d6' : '#f2d3a2'
  drawRoughCached(ctx, `splash:letter-tile:${tileFill}`, (gen) =>
    gen.rectangle(18, 20, 104, 120, roughOpts(tileFill, { hachureGap: 4.5, strokeWidth: 4 }))
  )

  // Subtle wood grain lines
  ctx.strokeStyle = 'rgba(138, 92, 42, 0.22)'
  ctx.lineWidth = 2.5
  for (let y = 38; y <= 122; y += 22) {
    ctx.beginPath()
    ctx.moveTo(26, y)
    ctx.quadraticCurveTo(70, y + (y % 44 === 0 ? 5 : -5), 114, y)
    ctx.stroke()
  }

  // Bold colored letter with hand-drawn ink outline
  ctx.font = `84px ${HAND_FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineWidth = 8
  ctx.lineJoin = 'round'
  ctx.strokeStyle = '#221f1a'
  ctx.strokeText(char, 70, 84)
  ctx.fillStyle = color
  ctx.fillText(char, 70, 84)

  return canvas
}

function computeLetterSize(viewW: number): number {
  return Math.max(LETTER_SIZE_MIN_PX, Math.min(LETTER_SIZE_MAX_PX, Math.floor((viewW - 48) / 8.8)))
}

function computeWordLayout(
  count: number,
  viewW: number,
  centerY: number
): { x: number; y: number }[] {
  const size = computeLetterSize(viewW)
  const stepX = size * 1.02
  const totalW = stepX * (count - 1)
  const startX = viewW / 2 - totalW / 2
  const points: { x: number; y: number }[] = []
  for (let i = 0; i < count; i++) {
    // Gentle joyful rainbow arch across the letters
    const norm = count > 1 ? (i / (count - 1)) * 2 - 1 : 0
    const archOffsetY = norm * norm * 14
    points.push({ x: startX + i * stepX, y: centerY + archOffsetY })
  }
  return points
}

function extractSingleLetter(rawName: string): string | null {
  const cleaned = rawName
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
  if (/^[A-Z]$/.test(cleaned)) {
    return cleaned
  }
  const match = /(?:^|[\s_-])([A-Z])(?:$|[\s_0-9-])/.exec(cleaned)
  return match?.[1] ?? cleaned[0] ?? null
}
