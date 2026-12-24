// Sprite image cache plus Felt-Tip Notebook Craft procedural ground & fallback stickers (doc/art.md).
import {
  type Asset,
  type AssetCatalog,
  type AssetCategory,
  type ChunkBiome,
  type StoryRole
} from '@gaspacho/shared'

import { HAND_FONT } from '../hand-drawn.ts'

export type BuiltinHeroKey = 'chaton' | 'patate' | 'robot'

export type HeroOption = {
  key: string
  name: string
  assetId: string | null
  spriteUrl: string | null
  fallbackKey: BuiltinHeroKey
}

type CachedImageEntry = {
  image: HTMLImageElement
  state: 'error' | 'loading' | 'ready'
  reportedError: boolean
}

export type SpriteCache = {
  assetsById: Map<string, Asset>
  imagesById: Map<string, CachedImageEntry>
  fallbacks: Map<string, HTMLCanvasElement>
  dataUrls: Map<string, string>
  onBrokenAsset: (assetId: string, url: string) => void
}

const STICKER_SIZE_PX = 128
const GROUND_PATCH_SIZE_PX = 256
const INK_COLOR = '#2b292d'
const PAPER_RIM = '#faf5e8'

const MARKER_CONFETTI_COLORS = [
  '#df3b2c',
  '#f28c1b',
  '#f5c423',
  '#4fa444',
  '#29a3d6',
  '#7e3b8c',
  '#ec88b2'
] as const

const BUILTIN_HERO_KEYS: readonly BuiltinHeroKey[] = ['patate', 'chaton', 'robot']

export function createSpriteCache(
  assets: readonly Asset[],
  onBrokenAsset: (assetId: string, url: string) => void
): SpriteCache {
  const cache: SpriteCache = {
    assetsById: new Map(),
    dataUrls: new Map(),
    fallbacks: new Map(),
    imagesById: new Map(),
    onBrokenAsset
  }
  updateSpriteCacheAssets(cache, assets)
  return cache
}

export function updateSpriteCacheAssets(cache: SpriteCache, assets: readonly Asset[]): void {
  cache.assetsById.clear()
  for (const asset of assets) {
    if (asset.deletedAt !== null) continue
    cache.assetsById.set(asset.id, asset)
    ensureImageLoading(cache, asset)
  }
}

export function getHeroOptions(catalog: AssetCatalog, _cache: SpriteCache): HeroOption[] {
  return catalog.characters.map((asset, index) => ({
    assetId: asset.id,
    fallbackKey: BUILTIN_HERO_KEYS[index % BUILTIN_HERO_KEYS.length] ?? 'patate',
    key: `asset:${asset.id}`,
    name: asset.name,
    spriteUrl: asset.spriteUrl
  }))
}

export function isDecorFallbackSolid(variantIndex: number): boolean {
  const mod = Math.abs(variantIndex) % 4
  // Variants 0 (tree) and 3 (rock) block movement; 1 (bush) and 2 (mushroom) rustle on contact.
  return mod === 0 || mod === 3
}

export function getHeroSprite(
  cache: SpriteCache,
  assetId: string | null,
  fallbackKey: BuiltinHeroKey
): HTMLCanvasElement | HTMLImageElement {
  if (assetId) {
    const ready = getReadyAssetImage(cache, assetId)
    if (ready) return ready
  }
  return getOrCreateFallback(cache, `hero:${fallbackKey}`, () => drawHeroDoodle(fallbackKey))
}

export function getAssetSprite(
  cache: SpriteCache,
  assetId: string | null,
  category: AssetCategory,
  variantIndex: number
): HTMLCanvasElement | HTMLImageElement {
  if (assetId) {
    const ready = getReadyAssetImage(cache, assetId)
    if (ready) return ready
  }
  const safeVariant = Math.abs(variantIndex)
  return getFallbackCanvas(cache, category, safeVariant)
}

export function getStorySprite(
  cache: SpriteCache,
  assetId: string | null,
  role: StoryRole
): HTMLCanvasElement | HTMLImageElement {
  if (assetId) {
    const ready = getReadyAssetImage(cache, assetId)
    if (ready) return ready
  }
  return getOrCreateFallback(cache, `story:${role}`, () => drawStoryDoodle(role))
}

export function getThrowableSprite(
  cache: SpriteCache,
  assetId: string | null,
  variantIndex: number
): HTMLCanvasElement | HTMLImageElement {
  if (assetId) {
    const ready = getReadyAssetImage(cache, assetId)
    if (ready) return ready
  }
  const mod = Math.abs(variantIndex) % 3
  return getOrCreateFallback(cache, `throwable:${String(mod)}`, () => drawThrowableDoodle(mod))
}

/**
 * Returns a cached felt-tip marker ground patch sprite tailored to the chunk's biome so the
 * background world feels hand-drawn on sketchbook paper without overpowering foreground sprites.
 */
export function getBiomeGroundSprite(
  cache: SpriteCache,
  biome: ChunkBiome,
  variantIndex: number,
  tint: string
): HTMLCanvasElement {
  const mod = Math.abs(variantIndex) % 3
  return getOrCreateFallback(cache, `biome-ground:${biome}:${String(mod)}:${tint}`, () =>
    drawBiomeGroundPatch(biome, mod, tint)
  )
}

export function getHeroDataUrl(cache: SpriteCache, key: BuiltinHeroKey): string {
  const cacheKey = `hero:${key}`
  const existing = cache.dataUrls.get(cacheKey)
  if (existing) return existing
  const canvas = getOrCreateFallback(cache, cacheKey, () => drawHeroDoodle(key))
  const url = canvas.toDataURL('image/png')
  cache.dataUrls.set(cacheKey, url)
  return url
}

export function getFallbackDataUrl(
  cache: SpriteCache,
  category: AssetCategory,
  variantIndex: number
): string {
  const cacheKey = `${category}:${String(Math.abs(variantIndex))}`
  const existing = cache.dataUrls.get(cacheKey)
  if (existing) return existing
  const canvas = getFallbackCanvas(cache, category, Math.abs(variantIndex))
  const url = canvas.toDataURL('image/png')
  cache.dataUrls.set(cacheKey, url)
  return url
}

function getFallbackCanvas(
  cache: SpriteCache,
  category: AssetCategory,
  variantIndex: number
): HTMLCanvasElement {
  switch (category) {
    case 'animal': {
      const mod = variantIndex % 3
      return getOrCreateFallback(cache, `animal:${String(mod)}`, () => drawEnemyDoodle(mod))
    }
    case 'character': {
      const heroKey = BUILTIN_HERO_KEYS[variantIndex % BUILTIN_HERO_KEYS.length] ?? 'patate'
      return getOrCreateFallback(cache, `hero:${heroKey}`, () => drawHeroDoodle(heroKey))
    }
    case 'mount': {
      const mod = variantIndex % 3
      return getOrCreateFallback(cache, `mount:${String(mod)}`, () => drawEnemyDoodle(mod))
    }
    case 'enemy': {
      const mod = variantIndex % 3
      return getOrCreateFallback(cache, `enemy:${String(mod)}`, () => drawEnemyDoodle(mod))
    }
    case 'weapon': {
      const mod = variantIndex % 3
      return getOrCreateFallback(cache, `weapon:${String(mod)}`, () => drawWeaponDoodle(mod))
    }
    case 'food': {
      const mod = variantIndex % 3
      return getOrCreateFallback(cache, `food:${String(mod)}`, () => drawFoodDoodle(mod))
    }
    case 'decor': {
      const mod = variantIndex % 4
      return getOrCreateFallback(cache, `decor:${String(mod)}`, () => drawDecorDoodle(mod))
    }
    case 'ground': {
      const mod = variantIndex % 2
      return getOrCreateFallback(cache, `ground:${String(mod)}`, () => drawGroundDoodle(mod))
    }
    case 'letter': {
      return getOrCreateFallback(cache, 'letter:fallback', () => drawLetterDoodle('G'))
    }
    case 'story': {
      return getOrCreateFallback(cache, 'story:crystal', () => drawStoryDoodle('crystal'))
    }
  }
}

function ensureImageLoading(cache: SpriteCache, asset: Asset): void {
  const existing = cache.imagesById.get(asset.id)
  if (existing?.image.getAttribute('src') === asset.spriteUrl) return

  const image = new Image()
  image.decoding = 'async'
  const entry: CachedImageEntry = { image, reportedError: false, state: 'loading' }
  cache.imagesById.set(asset.id, entry)

  image.addEventListener('load', () => {
    entry.state = 'ready'
  })
  image.addEventListener('error', () => {
    entry.state = 'error'
    if (!entry.reportedError) {
      entry.reportedError = true
      cache.onBrokenAsset(asset.id, asset.spriteUrl)
    }
  })
  image.src = asset.spriteUrl
}

export function getReadyAssetImage(cache: SpriteCache, assetId: string): HTMLImageElement | null {
  const entry = cache.imagesById.get(assetId)
  if (!entry) {
    const asset = cache.assetsById.get(assetId)
    if (asset) ensureImageLoading(cache, asset)
    return null
  }
  if (entry.state === 'ready' && entry.image.complete && entry.image.naturalWidth > 0) {
    return entry.image
  }
  return null
}

function getOrCreateFallback(
  cache: SpriteCache,
  key: string,
  draw: () => HTMLCanvasElement
): HTMLCanvasElement {
  const existing = cache.fallbacks.get(key)
  if (existing) return existing
  const created = draw()
  cache.fallbacks.set(key, created)
  return created
}

function makeStickerCanvas(
  drawContent: (ctx: CanvasRenderingContext2D) => void,
  includePaperRim = true
): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = STICKER_SIZE_PX
  canvas.height = STICKER_SIZE_PX
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas

  if (!includePaperRim) {
    drawContent(ctx)
    return canvas
  }

  // Paint a thick off-white paper rim behind the doodle for a hand-cut sticker look.
  const scratch = document.createElement('canvas')
  scratch.width = STICKER_SIZE_PX
  scratch.height = STICKER_SIZE_PX
  const sctx = scratch.getContext('2d')
  if (!sctx) return canvas
  drawContent(sctx)

  const rimOffsets = [
    [-7, 0],
    [7, 0],
    [0, -7],
    [0, 7],
    [-5, -5],
    [5, -5],
    [-5, 5],
    [5, 5]
  ] as const

  const silhouette = document.createElement('canvas')
  silhouette.width = STICKER_SIZE_PX
  silhouette.height = STICKER_SIZE_PX
  const mctx = silhouette.getContext('2d')
  if (mctx) {
    mctx.drawImage(scratch, 0, 0)
    mctx.globalCompositeOperation = 'source-in'
    mctx.fillStyle = PAPER_RIM
    mctx.fillRect(0, 0, STICKER_SIZE_PX, STICKER_SIZE_PX)
    for (const [ox, oy] of rimOffsets) {
      ctx.drawImage(silhouette, ox, oy)
    }
  }
  ctx.drawImage(scratch, 0, 0)
  return canvas
}

function drawHeroDoodle(heroKey: BuiltinHeroKey): HTMLCanvasElement {
  return makeStickerCanvas((ctx) => {
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = INK_COLOR
    ctx.lineWidth = 4.5

    if (heroKey === 'patate') {
      // Tiny red cape behind.
      ctx.fillStyle = '#ff6b6b'
      ctx.beginPath()
      ctx.moveTo(36, 56)
      ctx.lineTo(18, 98)
      ctx.lineTo(54, 88)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      // Little boots.
      ctx.fillStyle = '#6c4b2f'
      ctx.beginPath()
      ctx.ellipse(50, 106, 11, 7, 0, 0, Math.PI * 2)
      ctx.ellipse(78, 106, 11, 7, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      // Chubby potato body.
      ctx.fillStyle = '#f2c17d'
      ctx.beginPath()
      ctx.ellipse(64, 66, 33, 38, -0.05, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      // Sprout leaf hat!
      ctx.fillStyle = '#73c859'
      ctx.beginPath()
      ctx.ellipse(64, 24, 15, 8, -0.45, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      drawCuteFace(ctx, 64, 64, '#ff8787')
      return
    }

    if (heroKey === 'chaton') {
      // Tail.
      ctx.strokeStyle = INK_COLOR
      ctx.lineWidth = 11
      ctx.beginPath()
      ctx.moveTo(34, 88)
      ctx.quadraticCurveTo(14, 72, 24, 52)
      ctx.stroke()
      ctx.strokeStyle = '#9be3de'
      ctx.lineWidth = 5
      ctx.stroke()
      ctx.strokeStyle = INK_COLOR
      ctx.lineWidth = 4.5

      // Ears.
      ctx.fillStyle = '#9be3de'
      ctx.beginPath()
      ctx.moveTo(36, 48)
      ctx.lineTo(30, 18)
      ctx.lineTo(58, 34)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(92, 48)
      ctx.lineTo(98, 18)
      ctx.lineTo(70, 34)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      // Body/head blob.
      ctx.fillStyle = '#b9f0ec'
      ctx.beginPath()
      ctx.ellipse(64, 68, 35, 34, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      // Scarf.
      ctx.fillStyle = '#ff922b'
      ctx.beginPath()
      ctx.roundRect(38, 86, 52, 13, 6)
      ctx.fill()
      ctx.stroke()

      // Whiskers.
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.moveTo(28, 66)
      ctx.lineTo(42, 68)
      ctx.moveTo(28, 74)
      ctx.lineTo(42, 72)
      ctx.moveTo(100, 66)
      ctx.lineTo(86, 68)
      ctx.moveTo(100, 74)
      ctx.lineTo(86, 72)
      ctx.stroke()

      ctx.lineWidth = 4.5
      drawCuteFace(ctx, 64, 62, '#ffa8a8')
      return
    }

    // Cardboard Robot hero.
    ctx.strokeStyle = INK_COLOR
    ctx.lineWidth = 4.5
    ctx.beginPath()
    ctx.moveTo(64, 34)
    ctx.lineTo(64, 18)
    ctx.stroke()
    ctx.fillStyle = '#ffd43b'
    ctx.beginPath()
    ctx.arc(64, 16, 7, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()

    // Legs.
    ctx.fillStyle = '#a68c72'
    ctx.fillRect(46, 94, 12, 16)
    ctx.strokeRect(46, 94, 12, 16)
    ctx.fillRect(70, 94, 12, 16)
    ctx.strokeRect(70, 94, 12, 16)

    // Box body.
    ctx.fillStyle = '#d9b382'
    ctx.beginPath()
    ctx.roundRect(31, 34, 66, 62, 10)
    ctx.fill()
    ctx.stroke()

    // Screen visor.
    ctx.fillStyle = '#74c0fc'
    ctx.beginPath()
    ctx.roundRect(41, 45, 46, 26, 6)
    ctx.fill()
    ctx.stroke()

    // Colorful buttons.
    ctx.fillStyle = '#ff6b6b'
    ctx.beginPath()
    ctx.arc(48, 83, 5, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#8ce99a'
    ctx.beginPath()
    ctx.arc(64, 83, 5, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#ffd43b'
    ctx.beginPath()
    ctx.arc(80, 83, 5, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()

    drawCuteFace(ctx, 64, 58, '#a5d8ff')
  })
}

function drawCuteFace(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  cheekColor: string
): void {
  ctx.save()
  ctx.fillStyle = cheekColor
  ctx.beginPath()
  ctx.ellipse(cx - 18, cy + 7, 6.5, 4, 0, 0, Math.PI * 2)
  ctx.ellipse(cx + 18, cy + 7, 6.5, 4, 0, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = INK_COLOR
  ctx.beginPath()
  ctx.arc(cx - 12, cy - 2, 4.5, 0, Math.PI * 2)
  ctx.arc(cx + 12, cy - 2, 4.5, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = PAPER_RIM
  ctx.beginPath()
  ctx.arc(cx - 13.5, cy - 4, 1.7, 0, Math.PI * 2)
  ctx.arc(cx + 10.5, cy - 4, 1.7, 0, Math.PI * 2)
  ctx.fill()

  ctx.strokeStyle = INK_COLOR
  ctx.lineWidth = 3.5
  ctx.beginPath()
  ctx.arc(cx, cy + 4, 8, 0.18 * Math.PI, 0.82 * Math.PI)
  ctx.stroke()
  ctx.restore()
}

function drawEnemyDoodle(variant: number): HTMLCanvasElement {
  return makeStickerCanvas((ctx) => {
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = INK_COLOR
    ctx.lineWidth = 4.5

    if (variant === 0) {
      // Goofy strawberry slime.
      ctx.fillStyle = '#ff6b9d'
      ctx.beginPath()
      ctx.moveTo(26, 94)
      ctx.bezierCurveTo(22, 40, 48, 22, 64, 24)
      ctx.bezierCurveTo(86, 22, 108, 46, 102, 94)
      ctx.quadraticCurveTo(64, 106, 26, 94)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      // Googly eyes.
      ctx.fillStyle = PAPER_RIM
      ctx.beginPath()
      ctx.arc(50, 56, 11, 0, Math.PI * 2)
      ctx.arc(78, 52, 9, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = INK_COLOR
      ctx.beginPath()
      ctx.arc(53, 58, 4.5, 0, Math.PI * 2)
      ctx.arc(76, 54, 4, 0, Math.PI * 2)
      ctx.fill()

      // Silly zig-zag grin.
      ctx.beginPath()
      ctx.moveTo(46, 78)
      ctx.lineTo(56, 84)
      ctx.lineTo(66, 76)
      ctx.lineTo(76, 83)
      ctx.lineTo(84, 76)
      ctx.stroke()
      return
    }

    if (variant === 1) {
      // Grumpy fuzzy purple cloud.
      ctx.fillStyle = '#b197fc'
      const puffs = [
        [40, 74, 22],
        [64, 52, 26],
        [88, 72, 21],
        [64, 78, 24]
      ] as const
      ctx.beginPath()
      for (const [px, py, pr] of puffs) {
        ctx.moveTo(px + pr, py)
        ctx.arc(px, py, pr, 0, Math.PI * 2)
      }
      ctx.fill()
      for (const [px, py, pr] of puffs) {
        ctx.beginPath()
        ctx.arc(px, py, pr, 0, Math.PI * 2)
        ctx.stroke()
      }
      ctx.fillStyle = '#b197fc'
      ctx.beginPath()
      ctx.ellipse(64, 70, 34, 20, 0, 0, Math.PI * 2)
      ctx.fill()

      ctx.strokeStyle = INK_COLOR
      ctx.lineWidth = 4.5
      ctx.beginPath()
      ctx.moveTo(44, 56)
      ctx.lineTo(58, 63)
      ctx.moveTo(84, 56)
      ctx.lineTo(70, 63)
      ctx.stroke()
      ctx.fillStyle = '#ffe066'
      ctx.beginPath()
      ctx.arc(52, 68, 5, 0, Math.PI * 2)
      ctx.arc(76, 68, 5, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      return
    }

    // Wobbly cactus monster.
    ctx.fillStyle = '#69db7c'
    ctx.beginPath()
    ctx.roundRect(42, 26, 44, 76, 22)
    ctx.fill()
    ctx.stroke()
    ctx.beginPath()
    ctx.roundRect(22, 52, 24, 18, 9)
    ctx.fill()
    ctx.stroke()
    ctx.beginPath()
    ctx.roundRect(82, 46, 24, 18, 9)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = '#ff8787'
    ctx.beginPath()
    ctx.arc(64, 24, 8, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = INK_COLOR
    ctx.beginPath()
    ctx.arc(54, 54, 4.5, 0, Math.PI * 2)
    ctx.arc(74, 54, 4.5, 0, Math.PI * 2)
    ctx.fill()
    ctx.beginPath()
    ctx.arc(64, 72, 7, 0, Math.PI, true)
    ctx.stroke()
  })
}

function drawWeaponDoodle(variant: number): HTMLCanvasElement {
  return makeStickerCanvas((ctx) => {
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = INK_COLOR
    ctx.lineWidth = 4.5
    ctx.translate(64, 64)
    ctx.rotate(-0.65)

    if (variant === 0) {
      // Cardboard sword with golden guard.
      ctx.fillStyle = '#dee2e6'
      ctx.beginPath()
      ctx.moveTo(-10, 12)
      ctx.lineTo(-10, -40)
      ctx.lineTo(0, -56)
      ctx.lineTo(10, -40)
      ctx.lineTo(10, 12)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      ctx.fillStyle = '#ffd43b'
      ctx.beginPath()
      ctx.roundRect(-24, 10, 48, 12, 5)
      ctx.fill()
      ctx.stroke()

      ctx.fillStyle = '#a47148'
      ctx.beginPath()
      ctx.roundRect(-7, 22, 14, 26, 4)
      ctx.fill()
      ctx.stroke()
      return
    }

    if (variant === 1) {
      // Giant wooden spatula!
      ctx.fillStyle = '#c89b6c'
      ctx.beginPath()
      ctx.roundRect(-7, -2, 14, 50, 5)
      ctx.fill()
      ctx.stroke()

      ctx.fillStyle = '#e6c39c'
      ctx.beginPath()
      ctx.roundRect(-20, -48, 40, 48, 8)
      ctx.fill()
      ctx.stroke()

      ctx.fillStyle = INK_COLOR
      ctx.fillRect(-10, -36, 4, 22)
      ctx.fillRect(6, -36, 4, 22)
      return
    }

    // Rainbow lollipop hammer.
    ctx.fillStyle = '#fff0d4'
    ctx.beginPath()
    ctx.roundRect(-6, -2, 12, 52, 5)
    ctx.fill()
    ctx.stroke()

    const colors = ['#ff595e', '#ffca3a', '#8ac926', '#1982c4'] as const
    colors.forEach((color, idx) => {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(0, -24, 28 - idx * 6, 0, Math.PI * 2)
      ctx.fill()
      if (idx === 0) ctx.stroke()
    })
  })
}

function drawFoodDoodle(variant: number): HTMLCanvasElement {
  return makeStickerCanvas((ctx) => {
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = INK_COLOR
    ctx.lineWidth = 4.5

    if (variant === 0) {
      // Sprinkled pink donut.
      ctx.fillStyle = '#e8b47b'
      ctx.beginPath()
      ctx.arc(64, 64, 34, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = '#ff85b3'
      ctx.beginPath()
      ctx.arc(64, 60, 29, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = PAPER_RIM
      ctx.beginPath()
      ctx.arc(64, 62, 11, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      const sprinkles: readonly [number, number, string][] = [
        [46, 52, '#ffd43b'],
        [78, 46, '#69db7c'],
        [84, 66, '#4dabf7'],
        [46, 74, '#ffffff'],
        [64, 42, '#ff6b6b']
      ]
      for (const [sx, sy, color] of sprinkles) {
        ctx.fillStyle = color
        ctx.fillRect(sx - 4, sy - 2, 8, 4)
      }
      return
    }

    if (variant === 1) {
      // Sunny pizza slice.
      ctx.fillStyle = '#e09f5a'
      ctx.beginPath()
      ctx.arc(64, 48, 36, 0.72 * Math.PI, 1.38 * Math.PI)
      ctx.stroke()

      ctx.fillStyle = '#ffd43b'
      ctx.beginPath()
      ctx.moveTo(28, 88)
      ctx.lineTo(100, 52)
      ctx.lineTo(54, 24)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      ctx.fillStyle = '#e09f5a'
      ctx.beginPath()
      ctx.ellipse(39, 57, 10, 34, 0.56, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      ctx.fillStyle = '#ff6b6b'
      for (const [px, py] of [
        [56, 52],
        [74, 58],
        [54, 70]
      ] as const) {
        ctx.beginPath()
        ctx.arc(px, py, 6.5, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }
      return
    }

    // Crisp red apple.
    ctx.strokeStyle = '#6c4b2f'
    ctx.lineWidth = 6
    ctx.beginPath()
    ctx.moveTo(64, 34)
    ctx.lineTo(68, 18)
    ctx.stroke()

    ctx.strokeStyle = INK_COLOR
    ctx.lineWidth = 4.5
    ctx.fillStyle = '#73c859'
    ctx.beginPath()
    ctx.ellipse(80, 26, 13, 7, -0.35, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = '#ff595e'
    ctx.beginPath()
    ctx.arc(52, 66, 26, 0, Math.PI * 2)
    ctx.arc(76, 66, 26, 0, Math.PI * 2)
    ctx.fill()
    ctx.beginPath()
    ctx.moveTo(64, 42)
    ctx.bezierCurveTo(32, 26, 18, 86, 64, 102)
    ctx.bezierCurveTo(110, 86, 96, 26, 64, 42)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = '#ffe3e3'
    ctx.beginPath()
    ctx.ellipse(46, 56, 5, 11, -0.2, 0, Math.PI * 2)
    ctx.fill()
  })
}

function drawDecorDoodle(variant: number): HTMLCanvasElement {
  return makeStickerCanvas((ctx) => {
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = INK_COLOR
    ctx.lineWidth = 4.5

    if (variant === 0) {
      // Chunky chestnut-trunk palm-tuft tree (inspired by doc/gaspacho/sprites/151521114, solid).
      ctx.fillStyle = '#704b2c'
      ctx.beginPath()
      ctx.moveTo(52, 108)
      ctx.lineTo(48, 56)
      ctx.lineTo(78, 56)
      ctx.lineTo(76, 108)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      // Energetic marker bark streaks.
      ctx.strokeStyle = '#9b5630'
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.moveTo(58, 66)
      ctx.lineTo(57, 98)
      ctx.moveTo(68, 64)
      ctx.lineTo(69, 94)
      ctx.stroke()

      ctx.strokeStyle = INK_COLOR
      ctx.lineWidth = 4.5
      ctx.fillStyle = '#4fa444'
      ctx.beginPath()
      ctx.ellipse(42, 46, 16, 22, -0.55, 0, Math.PI * 2)
      ctx.ellipse(64, 34, 15, 22, 0.05, 0, Math.PI * 2)
      ctx.ellipse(86, 46, 16, 22, 0.55, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = '#4fa444'
      ctx.beginPath()
      ctx.ellipse(64, 48, 26, 14, 0, 0, Math.PI * 2)
      ctx.fill()
      return
    }

    if (variant === 1) {
      // Tall vertical-stroke marker grass tuft with little blossoms (walk-through).
      ctx.strokeStyle = '#4fa444'
      ctx.lineWidth = 7.5
      const blades: readonly [number, number, number][] = [
        [34, 96, 54],
        [44, 98, 42],
        [55, 98, 36],
        [66, 98, 44],
        [77, 98, 38],
        [88, 96, 50],
        [96, 95, 62]
      ]
      for (const [bx, baseY, topY] of blades) {
        ctx.beginPath()
        ctx.moveTo(bx, baseY)
        ctx.lineTo(bx + (bx > 64 ? 4 : -3), topY)
        ctx.stroke()
      }
      ctx.strokeStyle = '#4fa444'
      ctx.lineWidth = 9
      ctx.beginPath()
      ctx.moveTo(28, 96)
      ctx.lineTo(100, 96)
      ctx.stroke()

      ctx.strokeStyle = INK_COLOR
      ctx.lineWidth = 3
      for (const [fx, fy, color] of [
        [44, 58, '#f5c423'],
        [68, 50, '#ec88b2'],
        [86, 66, '#29a3d6']
      ] as const) {
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.arc(fx, fy, 6.5, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }
      return
    }

    if (variant === 2) {
      // Spotted vermilion toadstool wrapped in Gaspard's putty-gray halo & stem (walk-through).
      ctx.fillStyle = '#a99f95'
      ctx.beginPath()
      ctx.roundRect(48, 58, 32, 48, 13)
      ctx.fill()
      ctx.beginPath()
      ctx.arc(64, 68, 44, Math.PI, 0)
      ctx.closePath()
      ctx.fill()

      ctx.fillStyle = '#df3b2c'
      ctx.beginPath()
      ctx.arc(64, 64, 34, Math.PI, 0)
      ctx.closePath()
      ctx.fill()

      ctx.fillStyle = '#fffdf7'
      ctx.strokeStyle = '#df3b2c'
      ctx.lineWidth = 2.5
      for (const [sx, sy, sr] of [
        [46, 50, 7],
        [66, 42, 7.5],
        [82, 52, 6.5],
        [62, 56, 5]
      ] as const) {
        ctx.beginPath()
        ctx.arc(sx, sy, sr, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }
      return
    }

    // Scribbled pebble slate boulder (solid).
    ctx.fillStyle = '#8d9092'
    ctx.beginPath()
    ctx.moveTo(26, 94)
    ctx.quadraticCurveTo(28, 42, 64, 42)
    ctx.quadraticCurveTo(100, 42, 102, 94)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = INK_COLOR
    ctx.beginPath()
    ctx.arc(54, 70, 4.5, 0, Math.PI * 2)
    ctx.arc(74, 70, 4.5, 0, Math.PI * 2)
    ctx.fill()
    ctx.beginPath()
    ctx.arc(64, 77, 6, 0.1 * Math.PI, 0.9 * Math.PI)
    ctx.stroke()
  })
}

function drawGroundDoodle(variant: number): HTMLCanvasElement {
  return drawBiomeGroundPatch(
    variant === 0 ? 'meadow' : 'sandy',
    variant,
    variant === 0 ? '#dcedc8' : '#f4e3d7'
  )
}

function drawBiomeGroundPatch(biome: ChunkBiome, variant: number, tint: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = GROUND_PATCH_SIZE_PX
  canvas.height = GROUND_PATCH_SIZE_PX
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas

  const size = GROUND_PATCH_SIZE_PX
  const pad = 10
  const r = 42

  // Soft hand-cut organic watercolor-paper wash patch.
  ctx.save()
  ctx.fillStyle = tint
  ctx.beginPath()
  ctx.moveTo(pad + r, pad + (variant === 1 ? 6 : 0))
  ctx.quadraticCurveTo(size * 0.5, pad - 6 + variant * 4, size - pad - r, pad + 4)
  ctx.quadraticCurveTo(size - pad + 4, pad + 6, size - pad - 2, pad + r)
  ctx.quadraticCurveTo(size - pad + 6, size * 0.52, size - pad - 4, size - pad - r)
  ctx.quadraticCurveTo(size - pad - 6, size - pad + 4, size - pad - r, size - pad - 2)
  ctx.quadraticCurveTo(size * 0.48, size - pad + 6, pad + r, size - pad - 4)
  ctx.quadraticCurveTo(pad - 4, size - pad - 6, pad + 2, size - pad - r)
  ctx.quadraticCurveTo(pad - 6, size * 0.48, pad + 4, pad + r)
  ctx.quadraticCurveTo(pad + 6, pad - 2, pad + r, pad + (variant === 1 ? 6 : 0))
  ctx.closePath()
  ctx.fill()

  ctx.strokeStyle = 'rgba(122, 108, 86, 0.14)'
  ctx.lineWidth = 3
  ctx.stroke()

  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  if (biome === 'meadow') {
    // Soft vertical felt-tip grass tuft clusters echoing Gaspard's tall green marker grass.
    ctx.strokeStyle = 'rgba(79, 164, 68, 0.24)'
    ctx.lineWidth = 5.5
    const clusters: readonly [number, number][] =
      variant === 0
        ? [
            [62, 92],
            [170, 128],
            [92, 196]
          ]
        : variant === 1
          ? [
              [84, 84],
              [186, 178]
            ]
          : [
              [126, 98],
              [66, 174],
              [184, 152]
            ]
    for (const [cx, cy] of clusters) {
      for (let b = -2; b <= 2; b++) {
        const bx = cx + b * 9
        const h = 18 + ((Math.abs(b) * 5 + variant * 7) % 14)
        ctx.beginPath()
        ctx.moveTo(bx, cy)
        ctx.lineTo(bx + b * 1.6, cy - h)
        ctx.stroke()
      }
    }
    // Tiny marker clover / wildflower dots.
    const dots: readonly [number, number, string][] = [
      [148, 72, 'rgba(245, 196, 35, 0.36)'],
      [56, 146, 'rgba(223, 59, 44, 0.24)'],
      [182, 206, 'rgba(236, 136, 178, 0.30)']
    ]
    for (const [dx, dy, color] of dots) {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(dx + variant * 6, dy - variant * 4, 5, 0, Math.PI * 2)
      ctx.fill()
    }
  } else if (biome === 'sandy') {
    // Sweeping warm sienna soil strokes + golden savannah grass tufts (Crystal Cave meadow).
    ctx.strokeStyle = 'rgba(155, 86, 48, 0.16)'
    ctx.lineWidth = 7
    for (let row = 0; row < 3; row++) {
      const y = 70 + row * 56 + variant * 6
      const x1 = 44 + ((row * 29 + variant * 17) % 34)
      const x2 = x1 + 92 + (row % 2) * 32
      ctx.beginPath()
      ctx.moveTo(x1, y)
      ctx.lineTo(x2, y + (row % 2 === 0 ? 4 : -4))
      ctx.stroke()
    }

    ctx.strokeStyle = 'rgba(245, 196, 35, 0.34)'
    ctx.lineWidth = 5
    const tufts: readonly [number, number][] = [
      [78, 128],
      [176, 186]
    ]
    for (const [tx, ty] of tufts) {
      for (let b = -1; b <= 2; b++) {
        ctx.beginPath()
        ctx.moveTo(tx + b * 8, ty)
        ctx.lineTo(tx + b * 10, ty - 22 + Math.abs(b) * 3)
        ctx.stroke()
      }
    }

    // Soft slate pebbles.
    ctx.fillStyle = 'rgba(141, 144, 146, 0.22)'
    ctx.beginPath()
    ctx.ellipse(158, 86 + variant * 8, 10, 7, 0.2, 0, Math.PI * 2)
    ctx.ellipse(98, 198 - variant * 6, 8, 6, -0.3, 0, Math.PI * 2)
    ctx.fill()
  } else if (biome === 'berry') {
    // Subtle hand-drawn spiral swirls + pastel crystal confetti dots (inspired by 154102979).
    const swirls: readonly [number, number, string][] = [
      [82, 92, 'rgba(126, 59, 140, 0.20)'],
      [172, 168, 'rgba(236, 136, 178, 0.26)'],
      [112, 190, 'rgba(245, 196, 35, 0.28)']
    ]
    for (let s = 0; s < swirls.length; s++) {
      const entry = swirls[(s + variant) % swirls.length]
      if (!entry) continue
      drawSoftMarkerSpiral(ctx, entry[0], entry[1], 16, entry[2])
    }

    for (let d = 0; d < 6; d++) {
      const angle = d * 1.1 + variant * 0.7
      const dx = 128 + Math.cos(angle) * (46 + (d % 3) * 18)
      const dy = 128 + Math.sin(angle) * (42 + (d % 2) * 20)
      ctx.fillStyle =
        MARKER_CONFETTI_COLORS[(d + variant) % MARKER_CONFETTI_COLORS.length] ?? '#ec88b2'
      ctx.globalAlpha = 0.22
      ctx.beginPath()
      ctx.ellipse(dx, dy, 6, 4, angle, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalAlpha = 1
  } else {
    // Mint / River: sweeping cerulean felt-tip water strokes + river pebbles + teal spiral.
    ctx.strokeStyle = 'rgba(41, 163, 214, 0.22)'
    ctx.lineWidth = 7
    for (let w = 0; w < 4; w++) {
      const y = 66 + w * 40 + variant * 4
      const startX = 46 + (w % 2) * 24
      ctx.beginPath()
      ctx.moveTo(startX, y)
      ctx.quadraticCurveTo(startX + 64, y - 9, startX + 128, y + 3)
      ctx.stroke()
    }
    drawSoftMarkerSpiral(ctx, 178 - variant * 18, 94 + variant * 16, 14, 'rgba(31, 138, 123, 0.22)')
    ctx.fillStyle = 'rgba(169, 159, 149, 0.24)'
    ctx.beginPath()
    ctx.ellipse(76, 186, 11, 8, 0.25, 0, Math.PI * 2)
    ctx.ellipse(104, 198, 8, 6, -0.2, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.restore()
  return canvas
}

function drawSoftMarkerSpiral(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  maxRadius: number,
  strokeStyle: string
): void {
  ctx.save()
  ctx.strokeStyle = strokeStyle
  ctx.lineWidth = 3.5
  ctx.lineCap = 'round'
  ctx.beginPath()
  const turns = 2.4
  const steps = 28
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const angle = t * Math.PI * 2 * turns
    const radius = t * maxRadius
    const x = cx + Math.cos(angle) * radius
    const y = cy + Math.sin(angle) * radius
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.stroke()
  ctx.restore()
}

function drawLetterDoodle(letter: string): HTMLCanvasElement {
  return makeStickerCanvas((ctx) => {
    ctx.fillStyle = '#f2d3a2'
    ctx.strokeStyle = INK_COLOR
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.roundRect(18, 18, 92, 92, 18)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = '#df3b2c'
    ctx.font = `62px ${HAND_FONT}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(letter, 64, 68)
  })
}

function drawThrowableDoodle(variant: number): HTMLCanvasElement {
  return makeStickerCanvas((ctx) => {
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    if (variant === 0) {
      // Scribbled slate pebble rock (inspired by doc/gaspacho/sprites/151358637).
      ctx.fillStyle = '#8d9092'
      ctx.strokeStyle = '#6c7073'
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.moveTo(36, 76)
      ctx.quadraticCurveTo(28, 46, 56, 36)
      ctx.quadraticCurveTo(92, 34, 96, 66)
      ctx.quadraticCurveTo(90, 92, 54, 90)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      return
    }

    if (variant === 1) {
      // Hand-drawn colorful marker spiral (inspired by doc/gaspacho/sprites/154102979).
      ctx.strokeStyle = '#29a3d6'
      ctx.lineWidth = 7
      ctx.beginPath()
      const turns = 2.6
      const steps = 40
      for (let i = 0; i <= steps; i++) {
        const t = i / steps
        const a = t * Math.PI * 2 * turns
        const r = t * 32
        const px = 64 + Math.cos(a) * r
        const py = 64 + Math.sin(a) * r
        if (i === 0) ctx.moveTo(px, py)
        else ctx.lineTo(px, py)
      }
      ctx.stroke()
      return
    }

    // Sunlit yellow star pellet!
    ctx.strokeStyle = INK_COLOR
    ctx.lineWidth = 4
    ctx.fillStyle = '#f5c423'
    ctx.beginPath()
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? 32 : 15
      const a = (i * Math.PI) / 5 - Math.PI / 2
      const px = 64 + Math.cos(a) * r
      const py = 64 + Math.sin(a) * r
      if (i === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  })
}

function drawStoryDoodle(role: StoryRole): HTMLCanvasElement {
  return makeStickerCanvas((ctx) => {
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    if (role === 'fairy') {
      // Apricot-outlined fairy with giant sunlit yellow butterfly wings (echoing 154147037).
      ctx.fillStyle = 'rgba(245, 196, 35, 0.78)'
      ctx.strokeStyle = '#f5c423'
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.ellipse(34, 64, 24, 18, -0.3, 0, Math.PI * 2)
      ctx.ellipse(94, 64, 24, 18, 0.3, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      // Little yellow slippers.
      ctx.fillStyle = '#f5c423'
      ctx.beginPath()
      ctx.arc(50, 108, 7, 0, Math.PI * 2)
      ctx.arc(78, 108, 7, 0, Math.PI * 2)
      ctx.fill()

      // Apricot body, legs, arms, and head.
      ctx.strokeStyle = '#f29f74'
      ctx.fillStyle = '#fffdf7'
      ctx.lineWidth = 5
      ctx.beginPath()
      ctx.moveTo(58, 86)
      ctx.lineTo(50, 106)
      ctx.moveTo(70, 86)
      ctx.lineTo(78, 106)
      ctx.stroke()

      ctx.beginPath()
      ctx.ellipse(64, 70, 12, 18, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      ctx.beginPath()
      ctx.ellipse(64, 38, 16, 19, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      ctx.fillStyle = '#f29f74'
      ctx.beginPath()
      ctx.ellipse(58, 37, 3, 5, 0, 0, Math.PI * 2)
      ctx.ellipse(70, 37, 3, 5, 0, 0, Math.PI * 2)
      ctx.fill()
      return
    }

    if (role === 'magician') {
      // Apricot face, plum-purple hat/cape/legs, golden yellow boots (echoing 154151222).
      ctx.fillStyle = '#f5c423'
      ctx.beginPath()
      ctx.ellipse(50, 108, 10, 7, 0, 0, Math.PI * 2)
      ctx.ellipse(78, 108, 10, 7, 0, 0, Math.PI * 2)
      ctx.fill()

      // Purple legs & wide cape.
      ctx.strokeStyle = '#7e3b8c'
      ctx.lineWidth = 8
      ctx.beginPath()
      ctx.moveTo(56, 76)
      ctx.lineTo(52, 104)
      ctx.moveTo(72, 76)
      ctx.lineTo(76, 104)
      ctx.stroke()

      ctx.fillStyle = '#fffdf7'
      ctx.lineWidth = 4.5
      ctx.beginPath()
      ctx.roundRect(30, 56, 68, 28, 8)
      ctx.fill()
      ctx.stroke()

      // Apricot face.
      ctx.strokeStyle = '#f29f74'
      ctx.lineWidth = 5
      ctx.beginPath()
      ctx.arc(64, 42, 17, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = '#f29f74'
      ctx.beginPath()
      ctx.ellipse(58, 41, 3, 5, 0, 0, Math.PI * 2)
      ctx.ellipse(70, 41, 3, 5, 0, 0, Math.PI * 2)
      ctx.fill()

      // Plum wizard cap.
      ctx.strokeStyle = '#7e3b8c'
      ctx.fillStyle = '#fffdf7'
      ctx.lineWidth = 4.5
      ctx.beginPath()
      ctx.roundRect(50, 14, 28, 12, 6)
      ctx.fill()
      ctx.stroke()
      return
    }

    if (role === 'crystal_cave') {
      // Giant teardrop cave packed with colorful rainbow confetti crystals (echoing 151521114).
      ctx.fillStyle = '#fffdf7'
      ctx.strokeStyle = INK_COLOR
      ctx.lineWidth = 5
      ctx.beginPath()
      ctx.moveTo(58, 14)
      ctx.bezierCurveTo(22, 48, 20, 108, 66, 112)
      ctx.bezierCurveTo(108, 112, 102, 48, 58, 14)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      const dots: readonly [number, number, number][] = [
        [58, 32, 0],
        [48, 46, 2],
        [68, 48, 4],
        [42, 64, 3],
        [58, 62, 1],
        [76, 66, 5],
        [38, 82, 4],
        [54, 80, 6],
        [72, 82, 0],
        [86, 86, 2],
        [48, 96, 1],
        [66, 98, 3],
        [82, 100, 5]
      ]
      for (const [dx, dy, ci] of dots) {
        ctx.fillStyle = MARKER_CONFETTI_COLORS[ci % MARKER_CONFETTI_COLORS.length] ?? '#29a3d6'
        ctx.beginPath()
        ctx.ellipse(dx, dy, 5.5, 8, (ci - 3) * 0.14, 0, Math.PI * 2)
        ctx.fill()
      }
      return
    }

    if (role === 'splash_tomato') {
      // Cheeky vermilion splash tomato fallback!
      ctx.fillStyle = '#df3b2c'
      ctx.strokeStyle = INK_COLOR
      ctx.lineWidth = 4.5
      ctx.beginPath()
      ctx.ellipse(64, 68, 36, 32, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      ctx.fillStyle = '#4fa444'
      ctx.beginPath()
      ctx.moveTo(64, 26)
      ctx.lineTo(50, 42)
      ctx.lineTo(64, 48)
      ctx.lineTo(78, 42)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      drawCuteFace(ctx, 64, 68, '#ec88b2')
      return
    }

    if (role === 'chest') {
      // Hand-drawn wooden treasure chest with golden bands & keyhole!
      ctx.fillStyle = '#9b5630'
      ctx.strokeStyle = INK_COLOR
      ctx.lineWidth = 4.5
      ctx.beginPath()
      ctx.roundRect(22, 54, 84, 52, 10)
      ctx.fill()
      ctx.stroke()

      // Curved chest lid.
      ctx.fillStyle = '#b86b3a'
      ctx.beginPath()
      ctx.moveTo(22, 56)
      ctx.quadraticCurveTo(22, 26, 64, 26)
      ctx.quadraticCurveTo(106, 26, 106, 56)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      // Golden trim straps & seam.
      ctx.fillStyle = '#f5c423'
      ctx.beginPath()
      ctx.roundRect(22, 52, 84, 10, 4)
      ctx.fill()
      ctx.stroke()
      ctx.fillRect(36, 28, 10, 76)
      ctx.strokeRect(36, 28, 10, 76)
      ctx.fillRect(82, 28, 10, 76)
      ctx.strokeRect(82, 28, 10, 76)

      // Golden lock plate & keyhole.
      ctx.fillStyle = '#f5c423'
      ctx.beginPath()
      ctx.roundRect(54, 48, 20, 22, 6)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = INK_COLOR
      ctx.beginPath()
      ctx.arc(64, 57, 3.5, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillRect(62.5, 58, 3, 7)
      return
    }

    if (role === 'arcade_coin') {
      // Sunlit golden arcade coin fallback!
      ctx.fillStyle = '#f5c423'
      ctx.strokeStyle = '#7a3b28'
      ctx.lineWidth = 5
      ctx.beginPath()
      ctx.arc(64, 64, 38, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      ctx.strokeStyle = '#f28c1b'
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.arc(64, 64, 28, 0, Math.PI * 2)
      ctx.stroke()

      ctx.fillStyle = '#7a3b28'
      ctx.font = `36px ${HAND_FONT}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('★', 64, 66)
      return
    }

    // Radiant emerald-teal & cerulean crystal!
    ctx.strokeStyle = INK_COLOR
    ctx.lineWidth = 4
    ctx.fillStyle = '#1f8a7b'
    ctx.beginPath()
    ctx.moveTo(64, 14)
    ctx.lineTo(96, 52)
    ctx.lineTo(80, 112)
    ctx.lineTo(48, 112)
    ctx.lineTo(32, 52)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = '#29a3d6'
    ctx.beginPath()
    ctx.moveTo(64, 14)
    ctx.lineTo(78, 54)
    ctx.lineTo(64, 112)
    ctx.lineTo(50, 54)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  })
}
