// Sprite image cache plus charming procedural paper-cutout fallback stickers for all categories.
import { type Asset, type AssetCatalog, type AssetCategory, FR } from '@gaspacho/shared'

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
const INK_COLOR = '#26211c'
const PAPER_RIM = '#fffdf7'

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

export function getHeroOptions(catalog: AssetCatalog, cache: SpriteCache): HeroOption[] {
  const scanned: HeroOption[] = catalog.characters.map((asset, index) => ({
    assetId: asset.id,
    fallbackKey: BUILTIN_HERO_KEYS[index % BUILTIN_HERO_KEYS.length] ?? 'patate',
    key: `asset:${asset.id}`,
    name: asset.name,
    spriteUrl: asset.spriteUrl
  }))

  const builtins: HeroOption[] = [
    {
      assetId: null,
      fallbackKey: 'patate',
      key: 'builtin:patate',
      name: FR.arcade.defaultHeroes.patate,
      spriteUrl: getHeroDataUrl(cache, 'patate')
    },
    {
      assetId: null,
      fallbackKey: 'chaton',
      key: 'builtin:chaton',
      name: FR.arcade.defaultHeroes.chaton,
      spriteUrl: getHeroDataUrl(cache, 'chaton')
    },
    {
      assetId: null,
      fallbackKey: 'robot',
      key: 'builtin:robot',
      name: FR.arcade.defaultHeroes.robot,
      spriteUrl: getHeroDataUrl(cache, 'robot')
    }
  ]

  return [...scanned, ...builtins]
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
    case 'character': {
      const heroKey = BUILTIN_HERO_KEYS[variantIndex % BUILTIN_HERO_KEYS.length] ?? 'patate'
      return getOrCreateFallback(cache, `hero:${heroKey}`, () => drawHeroDoodle(heroKey))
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

function getReadyAssetImage(cache: SpriteCache, assetId: string): HTMLImageElement | null {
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
    [-5, 0],
    [5, 0],
    [0, -5],
    [0, 5],
    [-4, -4],
    [4, -4],
    [-4, 4],
    [4, 4]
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
      // Fluffy crayon tree (solid).
      ctx.fillStyle = '#a47148'
      ctx.beginPath()
      ctx.roundRect(52, 68, 24, 42, 6)
      ctx.fill()
      ctx.stroke()

      ctx.fillStyle = '#74c668'
      ctx.beginPath()
      ctx.arc(44, 58, 22, 0, Math.PI * 2)
      ctx.arc(84, 58, 22, 0, Math.PI * 2)
      ctx.arc(64, 38, 26, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = '#8ce99a'
      ctx.beginPath()
      ctx.arc(64, 48, 28, 0, Math.PI * 2)
      ctx.fill()
      // Little apples.
      ctx.fillStyle = '#ff6b6b'
      ctx.beginPath()
      ctx.arc(48, 52, 5, 0, Math.PI * 2)
      ctx.arc(78, 44, 5, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      return
    }

    if (variant === 1) {
      // Soft flowery bush (walk-through).
      ctx.fillStyle = '#8ce99a'
      ctx.beginPath()
      ctx.arc(42, 78, 22, 0, Math.PI * 2)
      ctx.arc(64, 66, 26, 0, Math.PI * 2)
      ctx.arc(86, 78, 22, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = '#8ce99a'
      ctx.beginPath()
      ctx.ellipse(64, 78, 36, 18, 0, 0, Math.PI * 2)
      ctx.fill()

      for (const [fx, fy, color] of [
        [46, 70, '#ffd43b'],
        [72, 64, '#ff85b3'],
        [82, 82, '#74c0fc']
      ] as const) {
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.arc(fx, fy, 6, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }
      return
    }

    if (variant === 2) {
      // Spotted mushroom (walk-through).
      ctx.fillStyle = '#fff0d4'
      ctx.beginPath()
      ctx.roundRect(50, 62, 28, 42, 10)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = '#ff6b6b'
      ctx.beginPath()
      ctx.arc(64, 66, 36, Math.PI, 0)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = PAPER_RIM
      ctx.beginPath()
      ctx.arc(48, 50, 7, 0, Math.PI * 2)
      ctx.arc(74, 46, 8, 0, Math.PI * 2)
      ctx.arc(66, 58, 5, 0, Math.PI * 2)
      ctx.fill()
      return
    }

    // Smiley rock (solid).
    ctx.fillStyle = '#ced4da'
    ctx.beginPath()
    ctx.moveTo(26, 94)
    ctx.quadraticCurveTo(28, 44, 64, 44)
    ctx.quadraticCurveTo(100, 44, 102, 94)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = INK_COLOR
    ctx.beginPath()
    ctx.arc(54, 72, 4, 0, Math.PI * 2)
    ctx.arc(74, 72, 4, 0, Math.PI * 2)
    ctx.fill()
    ctx.beginPath()
    ctx.arc(64, 78, 6, 0.1 * Math.PI, 0.9 * Math.PI)
    ctx.stroke()
  })
}

function drawGroundDoodle(variant: number): HTMLCanvasElement {
  return makeStickerCanvas((ctx) => {
    ctx.globalAlpha = 0.52
    ctx.fillStyle = variant === 0 ? '#cbe5b5' : '#f3dfc1'
    ctx.beginPath()
    ctx.roundRect(10, 14, 108, 100, 28)
    ctx.fill()

    ctx.globalAlpha = 0.65
    ctx.strokeStyle = variant === 0 ? '#8eb970' : '#d6b481'
    ctx.lineWidth = 4
    ctx.lineCap = 'round'
    for (let i = 0; i < 4; i++) {
      const gx = 28 + i * 22
      const gy = 38 + (i % 2) * 38
      ctx.beginPath()
      ctx.moveTo(gx, gy)
      ctx.lineTo(gx - 4, gy - 10)
      ctx.moveTo(gx, gy)
      ctx.lineTo(gx + 5, gy - 9)
      ctx.stroke()
    }
  }, false)
}
