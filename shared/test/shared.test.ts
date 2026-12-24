// Unit tests for shared deterministic math, chunk generation, and zod boundary schemas.
import { describe, expect, it } from 'vitest'

import type { Asset } from '../src/index.ts'

import {
  ANIMAL_PARADE_MINI_COUNT,
  applyKnockbackAndDamping,
  assetMetaSchema,
  CHUNK_SIZE_PX,
  clampDt,
  computeSwingHitbox,
  createPlayerInputSchema,
  createPrng,
  DT_SECONDS_MAX,
  FOOD_EFFECTS,
  generateChunk,
  generateRandomAssetName,
  generateStoryWorldPlan,
  getUniqueDecorHomeChunk,
  grantCoinsInputSchema,
  hashCoords,
  partitionAssetCatalog,
  pickRandomFoodEffect,
  rectsOverlap,
  resolveAabbOverlap,
  worldToChunkCoords
} from '../src/index.ts'

function makeAsset(id: string, category: Asset['category']): Asset {
  return {
    id,
    name: id,
    category,
    spriteUrl: `/media/sprites/${id}.webp`,
    rawUrl: `/media/raw/${id}.webp`,
    widthPx: 64,
    heightPx: 64,
    meta: {},
    createdAt: 0,
    deletedAt: null
  }
}

describe('prng & world-gen determinism', () => {
  it('produces identical chunks for the same worldSeed and negative or large coordinates', () => {
    const emptyCatalog = partitionAssetCatalog([])
    const cases: readonly [number, number][] = [
      [0, 0],
      [-3, -2],
      [-10000, 99999]
    ]
    for (const [chunkX, chunkY] of cases) {
      const first = generateChunk(42, chunkX, chunkY, emptyCatalog)
      const second = generateChunk(42, chunkX, chunkY, emptyCatalog)
      expect(first).toEqual(second)
    }
  })

  it('produces distinct streams for distinct coordinates', () => {
    const a = createPrng(hashCoords(99, 0, 0))()
    const b = createPrng(hashCoords(99, 1, 0))()
    expect(a).not.toBe(b)
  })

  it('varies biome deterministically across chunk regions', () => {
    const emptyCatalog = partitionAssetCatalog([])
    const biomes = new Set<string>()
    for (let x = -8; x <= 8; x += 4) {
      for (let y = -8; y <= 8; y += 4) {
        const chunk = generateChunk(1234, x, y, emptyCatalog)
        biomes.add(chunk.biome)
        // Neighboring chunk inside the same 4x4 region shares the same biome.
        const neighbor = generateChunk(1234, x + 1, y + 1, emptyCatalog)
        expect(neighbor.biome).toBe(chunk.biome)
      }
    }
    expect(biomes.size).toBeGreaterThan(1)
  })

  it('keeps origin spawn clear of hazards and guarantees a reachable starter chest when weapons exist', () => {
    const catalog = partitionAssetCatalog([
      makeAsset('tree-1', 'decor'),
      makeAsset('blob-1', 'enemy'),
      makeAsset('sword-1', 'weapon'),
      makeAsset('apple-1', 'food'),
      makeAsset('grass-1', 'ground')
    ])
    const centerX = CHUNK_SIZE_PX / 2
    const centerY = CHUNK_SIZE_PX / 2

    for (const seed of [1, 7, 42, 999]) {
      const chunk = generateChunk(seed, 0, 0, catalog)
      const starterChests = chunk.spawns.filter(
        (spawn) => spawn.kind === 'chest' && spawn.spawnId === '0:0:chest:starter'
      )
      expect(starterChests).toHaveLength(1)
      expect(chunk.spawns.filter((spawn) => spawn.kind === 'weapon')).toHaveLength(0)
      const starter = starterChests[0]
      expect(starter).toBeDefined()
      if (starter) {
        const distance = Math.hypot(starter.x - centerX, starter.y - centerY)
        expect(distance).toBeGreaterThan(40)
        expect(distance).toBeLessThan(160)
      }

      const otherSpawns = chunk.spawns.filter((spawn) => spawn.spawnId !== '0:0:chest:starter')
      for (const spawn of otherSpawns) {
        expect(Math.hypot(spawn.x - centerX, spawn.y - centerY)).toBeGreaterThanOrEqual(160)
      }
    }
  })

  it('prevents spawns from stacking on top of each other', () => {
    const catalog = partitionAssetCatalog([
      makeAsset('tree-1', 'decor'),
      makeAsset('blob-1', 'enemy'),
      makeAsset('sword-1', 'weapon'),
      makeAsset('apple-1', 'food')
    ])
    for (const [chunkX, chunkY] of [
      [0, 0],
      [2, -3],
      [-5, 4]
    ] as const) {
      const chunk = generateChunk(31415, chunkX, chunkY, catalog)
      expect(chunk.spawns.length).toBeGreaterThan(0)
      for (let i = 0; i < chunk.spawns.length; i++) {
        for (let j = i + 1; j < chunk.spawns.length; j++) {
          const a = chunk.spawns[i]
          const b = chunk.spawns[j]
          if (!a || !b) continue
          expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(96)
        }
      }
    }
  })

  it('spawns zero foreground entities when catalog categories are empty while keeping biome ground washes', () => {
    const emptyCatalog = partitionAssetCatalog([])
    const chunk = generateChunk(7, 1, -1, emptyCatalog)
    expect(chunk.groundPatches.every((patch) => patch.assetId === null)).toBe(true)
    expect(chunk.spawns).toHaveLength(0)
  })
})

describe('AABB geometry & dt clamping', () => {
  it('clamps huge, negative, and non-finite dt values safely', () => {
    expect(clampDt(0.016)).toBeCloseTo(0.016)
    expect(clampDt(5)).toBe(DT_SECONDS_MAX)
    expect(clampDt(-1)).toBe(0)
    expect(clampDt(Number.NaN)).toBe(0)
  })

  it('detects overlapping rectangles and returns minimum push vector', () => {
    const mover = { h: 20, w: 20, x: 15, y: 10 }
    const wall = { h: 20, w: 20, x: 30, y: 10 }
    expect(rectsOverlap(mover, wall)).toBe(true)
    expect(resolveAabbOverlap(mover, wall)).toEqual({ x: -5, y: 0 })
  })

  it('returns null when rectangles do not overlap', () => {
    const mover = { h: 20, w: 20, x: 0, y: 0 }
    const wall = { h: 20, w: 20, x: 25, y: 0 }
    expect(rectsOverlap(mover, wall)).toBe(false)
    expect(resolveAabbOverlap(mover, wall)).toBeNull()
  })

  it('computes directional swing hitboxes and defaults zero facing to right', () => {
    expect(computeSwingHitbox(100, 100, 1, 0, 60, 40)).toEqual({
      x: 100,
      y: 80,
      w: 60,
      h: 40
    })
    expect(computeSwingHitbox(100, 100, 0, 0, 60, 40)).toEqual({
      x: 100,
      y: 80,
      w: 60,
      h: 40
    })
    expect(computeSwingHitbox(100, 100, 0, -2, 60, 40)).toEqual({
      x: 80,
      y: 40,
      w: 40,
      h: 60
    })
    const negativeBox = computeSwingHitbox(Number.NaN, 50, -1, 0, -10, Number.POSITIVE_INFINITY)
    expect(negativeBox).toEqual({ x: 0, y: 50, w: 0, h: 0 })
  })

  it('applies knockback damping safely across clamped and non-finite inputs', () => {
    const damped = applyKnockbackAndDamping(200, -100, 10, 0.05)
    expect(damped.x).toBeGreaterThan(0)
    expect(damped.x).toBeLessThan(200)
    expect(damped.y).toBeLessThan(0)
    expect(damped.y).toBeGreaterThan(-100)

    // Huge dt is clamped to DT_SECONDS_MAX so output matches DT_SECONDS_MAX step.
    expect(applyKnockbackAndDamping(200, 0, 10, 999)).toEqual(
      applyKnockbackAndDamping(200, 0, 10, DT_SECONDS_MAX)
    )

    // Non-finite velocity, damping, or dt never produces NaN/Infinity.
    const invalid = applyKnockbackAndDamping(Number.NaN, Number.POSITIVE_INFINITY, Number.NaN, -5)
    expect(invalid).toEqual({ x: 0, y: 0 })
  })

  it('converts positive, negative, and non-finite world coords to chunk coords', () => {
    expect(worldToChunkCoords(0, 0)).toEqual({ chunkX: 0, chunkY: 0 })
    expect(worldToChunkCoords(CHUNK_SIZE_PX - 1, CHUNK_SIZE_PX)).toEqual({ chunkX: 0, chunkY: 1 })
    expect(worldToChunkCoords(-1, -CHUNK_SIZE_PX - 1)).toEqual({ chunkX: -1, chunkY: -2 })
    expect(worldToChunkCoords(Number.NaN, Number.POSITIVE_INFINITY)).toEqual({
      chunkX: 0,
      chunkY: 0
    })
  })
})

describe('zod boundary schemas', () => {
  it('applies safe defaults for player creation', () => {
    const parsed = createPlayerInputSchema.safeParse({ name: 'Leo' })
    expect(parsed.success).toBe(true)
    if (parsed.success) {
      expect(parsed.data.coins).toBe(0)
      expect(parsed.data.sessionMinutes).toBe(12)
    }
  })

  it('rejects out-of-range session durations and zero coin deltas', () => {
    expect(createPlayerInputSchema.safeParse({ name: 'Leo', sessionMinutes: 3 }).success).toBe(true)
    expect(createPlayerInputSchema.safeParse({ name: 'Leo', sessionMinutes: 2 }).success).toBe(
      false
    )
    expect(createPlayerInputSchema.safeParse({ name: 'Leo', sessionMinutes: 99 }).success).toBe(
      false
    )
    expect(grantCoinsInputSchema.safeParse({ delta: 0 }).success).toBe(false)
  })

  it('validates weaponKind, ammoAssetId, storyRole, and decor hint metadata', () => {
    expect(
      assetMetaSchema.safeParse({ ammoAssetId: 'rock-1', weaponKind: 'shooting' }).success
    ).toBe(true)
    expect(assetMetaSchema.safeParse({ storyRole: 'crystal_cave' }).success).toBe(true)
    expect(assetMetaSchema.safeParse({ storyRole: 'chest' }).success).toBe(true)
    expect(assetMetaSchema.safeParse({ storyRole: 'splash_tomato' }).success).toBe(true)
    expect(assetMetaSchema.safeParse({ storyRole: 'arcade_coin' }).success).toBe(true)
    expect(assetMetaSchema.safeParse({ enemyTall: true, animalCluster: true }).success).toBe(true)
    expect(assetMetaSchema.safeParse({ enemyTall: 'huge' }).success).toBe(false)
    expect(assetMetaSchema.safeParse({ animalCluster: 'many' }).success).toBe(false)
    expect(
      assetMetaSchema.safeParse({
        decorAmount: 'unique',
        decorCluster: true,
        decorScale: 'large',
        solid: true,
        wide: true
      }).success
    ).toBe(true)
    expect(assetMetaSchema.safeParse({ weaponKind: 'laser_bazooka' }).success).toBe(false)
    expect(assetMetaSchema.safeParse({ storyRole: 'dragon_king' }).success).toBe(false)
    expect(assetMetaSchema.safeParse({ decorScale: 'colossal' }).success).toBe(false)
    expect(assetMetaSchema.safeParse({ decorAmount: 'infinite' }).success).toBe(false)
  })
})

describe('decor scale & amount generator hints', () => {
  const makeDecor = (id: string, meta: Asset['meta']): Asset => ({
    category: 'decor',
    createdAt: 1,
    deletedAt: null,
    heightPx: 64,
    id,
    meta,
    name: id,
    rawUrl: `/media/raw/${id}.jpg`,
    spriteUrl: `/media/sprites/${id}.webp`,
    widthPx: 64
  })

  it('nudges decor spawn scale according to small / medium / large hint', () => {
    const smallCatalog = partitionAssetCatalog([makeDecor('flower', { decorScale: 'small' })])
    const mediumCatalog = partitionAssetCatalog([makeDecor('bush', { decorScale: 'medium' })])
    const largeCatalog = partitionAssetCatalog([makeDecor('castle', { decorScale: 'large' })])

    const avgScale = (catalog: ReturnType<typeof partitionAssetCatalog>) => {
      const chunk = generateChunk(101, 1, 1, catalog)
      const scales = chunk.spawns.filter((s) => s.kind === 'decor').map((s) => s.scale)
      return scales.reduce((acc, value) => acc + value, 0) / scales.length
    }

    expect(avgScale(smallCatalog)).toBeLessThan(0.8)
    expect(avgScale(mediumCatalog)).toBeGreaterThan(0.85)
    expect(avgScale(mediumCatalog)).toBeLessThan(1.15)
    expect(avgScale(largeCatalog)).toBeGreaterThan(1.4)
  })

  it('spawns unique decor strictly once in its deterministic home chunk and weights lots > few', () => {
    const catalog = partitionAssetCatalog([
      makeDecor('unique-volcano', { decorAmount: 'unique', decorScale: 'large' }),
      makeDecor('few-pond', { decorAmount: 'few' }),
      makeDecor('lots-grass', { decorAmount: 'lots' })
    ])

    const home = getUniqueDecorHomeChunk(4242, 'unique-volcano')
    let uniqueCount = 0
    let fewCount = 0
    let lotsCount = 0

    for (let cx = -2; cx <= 2; cx++) {
      for (let cy = -2; cy <= 2; cy++) {
        const chunk = generateChunk(4242, cx, cy, catalog)
        for (const spawn of chunk.spawns) {
          if (spawn.assetId === 'unique-volcano') {
            expect(cx).toBe(home.chunkX)
            expect(cy).toBe(home.chunkY)
            uniqueCount += 1
          }
          if (spawn.assetId === 'few-pond') fewCount += 1
          if (spawn.assetId === 'lots-grass') lotsCount += 1
        }
      }
    }

    expect(uniqueCount).toBe(1)
    expect(lotsCount).toBeGreaterThan(fewCount * 2)
  })

  it('gives large and wide decor extra clearance so big drawings do not crowd each other', () => {
    const catalog = partitionAssetCatalog([
      makeDecor('wide-castle', { decorScale: 'large', solid: true, wide: true })
    ])
    const chunk = generateChunk(888, 1, 2, catalog)
    const decors = chunk.spawns.filter((s) => s.kind === 'decor')
    expect(decors.length).toBeGreaterThan(1)
    for (let i = 0; i < decors.length; i++) {
      for (let j = i + 1; j < decors.length; j++) {
        const a = decors[i]
        const b = decors[j]
        if (!a || !b) continue
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(249)
      }
    }
  })

  it('spawns decorCluster elements in deterministic clusters of 3 to 10 when enabled', () => {
    const clusterCatalog = partitionAssetCatalog([
      makeDecor('mushroom', { decorCluster: true, decorScale: 'small', solid: false })
    ])
    const plainCatalog = partitionAssetCatalog([
      makeDecor('mushroom', { decorCluster: false, decorScale: 'small', solid: false })
    ])

    let clusterFound = false
    const clusterScales: number[] = []
    const singleScales: number[] = []
    for (let cx = 1; cx <= 5; cx++) {
      const chunkA = generateChunk(777, cx, 1, clusterCatalog)
      const chunkB = generateChunk(777, cx, 1, clusterCatalog)
      expect(chunkA).toEqual(chunkB)

      const plainChunk = generateChunk(777, cx, 1, plainCatalog)
      const plainClusterSpawns = plainChunk.spawns.filter((s) => s.spawnId.includes(':c'))
      expect(plainClusterSpawns).toHaveLength(0)

      // Group clustered spawns by their anchor prefix (`cx:cy:decor:i`).
      const groups = new Map<string, number[]>()
      for (const spawn of chunkA.spawns) {
        if (spawn.kind !== 'decor') continue
        const match = /^([^:]+:[^:]+:decor:\d+)(?::c\d+)?$/.exec(spawn.spawnId)
        const groupKey = match?.[1]
        if (!groupKey) continue
        const list = groups.get(groupKey) ?? []
        list.push(spawn.scale)
        groups.set(groupKey, list)
      }
      for (const scales of groups.values()) {
        expect(scales.length).toBeLessThanOrEqual(10)
        if (scales.length >= 3) {
          clusterFound = true
          clusterScales.push(...scales)
        } else {
          singleScales.push(...scales)
        }
      }
    }

    expect(clusterFound).toBe(true)
    expect(singleScales.length).toBeGreaterThan(0)
    const avgClusterScale = clusterScales.reduce((a, b) => a + b, 0) / clusterScales.length
    const avgSingleScale = singleScales.reduce((a, b) => a + b, 0) / singleScales.length
    expect(avgClusterScale).toBeLessThan(avgSingleScale)
    expect(Math.max(...clusterScales) - Math.min(...clusterScales)).toBeGreaterThan(0.1)
  })
})

describe('weapon partitioning & unique story landmarks', () => {
  const makeAsset = (
    id: string,
    category: Asset['category'],
    meta: Asset['meta'],
    createdAt = 1
  ): Asset => ({
    category,
    createdAt,
    deletedAt: null,
    heightPx: 64,
    id,
    meta,
    name: id,
    rawUrl: `/media/raw/${id}.jpg`,
    spriteUrl: `/media/sprites/${id}.webp`,
    widthPx: 64
  })

  it('keeps throwable weapons out of map weapon spawns and isolates story assets', () => {
    const assets: Asset[] = [
      makeAsset('sword', 'weapon', { weaponKind: 'blunt', weaponReachPx: 72 }),
      makeAsset('slingshot', 'weapon', { ammoAssetId: 'pebble', weaponKind: 'shooting' }),
      makeAsset('pebble', 'weapon', { weaponKind: 'throwable' }),
      makeAsset('my-fairy', 'story', { storyRole: 'fairy' }, 10),
      makeAsset('my-cave', 'story', { storyRole: 'crystal_cave' }, 20),
      makeAsset('my-crystal', 'story', { storyRole: 'crystal' }, 30)
    ]

    const catalog = partitionAssetCatalog(assets)
    expect(catalog.weapons.map((w) => w.id)).toEqual(['sword', 'slingshot'])
    expect(catalog.throwables.map((t) => t.id)).toEqual(['pebble'])
    expect(catalog.stories.map((s) => s.id)).toEqual(['my-fairy', 'my-cave', 'my-crystal'])

    const plan = generateStoryWorldPlan(777, catalog)
    expect(plan).toEqual(generateStoryWorldPlan(777, catalog))
    expect(plan.fairy.assetId).toBe('my-fairy')
    expect(plan.magician.assetId).toBeNull()
    expect(plan.crystalCave.assetId).toBe('my-cave')
    expect(plan.crystalAssetId).toBe('my-crystal')
  })
  it('partitions animal and mount assets and spawns them deterministically when present', () => {
    const catalog = partitionAssetCatalog([
      makeAsset('bunny-1', 'animal', {}),
      makeAsset('dino-1', 'mount', {})
    ])

    expect(catalog.animals.map((a) => a.id)).toEqual(['bunny-1'])
    expect(catalog.mounts.map((m) => m.id)).toEqual(['dino-1'])

    const chunk = generateChunk(55, 0, 0, catalog)
    expect(chunk.spawns.filter((s) => s.kind === 'animal')).toHaveLength(1)
    expect(chunk.spawns.filter((s) => s.kind === 'mount')).toHaveLength(1)
  })

  it('spawns animal family clusters (~15% chance) with 1–2 minis or a rare 12-mini parade', () => {
    const familyAnimal = makeAsset('duck-mom', 'animal', { animalCluster: true })
    const catalog = partitionAssetCatalog([familyAnimal])
    let parentCount = 0
    let clusterCount = 0
    let paradeCount = 0

    for (let seed = 1; seed <= 400; seed++) {
      const chunk = generateChunk(seed, 0, 0, catalog)
      const parents = chunk.spawns.filter((s) => s.kind === 'animal' && !s.parentSpawnId)
      const minis = chunk.spawns.filter((s) => s.kind === 'animal' && Boolean(s.parentSpawnId))
      for (const parent of parents) {
        parentCount += 1
        const children = minis.filter((m) => m.parentSpawnId === parent.spawnId)
        if (children.length > 0) {
          clusterCount += 1
          if (children.length === ANIMAL_PARADE_MINI_COUNT) {
            paradeCount += 1
          } else {
            expect(children.length).toBeGreaterThanOrEqual(1)
            expect(children.length).toBeLessThanOrEqual(2)
          }
          for (const child of children) {
            expect(child.scale).toBeGreaterThanOrEqual(parent.scale * 0.51)
            expect(child.scale).toBeLessThanOrEqual(parent.scale * 0.63)
          }
        }
      }
    }

    expect(parentCount).toBe(400)
    // Expect ~15% cluster rate across 400 trials (loose statistical bounds).
    expect(clusterCount).toBeGreaterThan(30)
    expect(clusterCount).toBeLessThan(100)
    // Expect at least one rare 12-mini parade across 400 trials (~6 expected).
    expect(paradeCount).toBeGreaterThanOrEqual(1)
  })

  it('replaces floor weapons with chest spawns picking from uploaded chest story assets', () => {
    const catalog = partitionAssetCatalog([
      makeAsset('sword-1', 'weapon', { weaponKind: 'blunt', weaponReachPx: 72 }),
      makeAsset('chest-1', 'story', { storyRole: 'chest' }, 1),
      makeAsset('chest-2', 'story', { storyRole: 'chest' }, 2)
    ])
    const seenAssetIds = new Set<string>()
    for (let seed = 1; seed <= 20; seed++) {
      const chunk = generateChunk(seed, 0, 0, catalog)
      expect(chunk.spawns.filter((s) => s.kind === 'weapon')).toHaveLength(0)
      const chests = chunk.spawns.filter((s) => s.kind === 'chest')
      expect(chests.length).toBeGreaterThanOrEqual(1)
      for (const chest of chests) {
        if (chest.assetId) seenAssetIds.add(chest.assetId)
      }
    }
    expect(seenAssetIds.size).toBe(2)
  })
})

describe('random asset name generator & food effect picker', () => {
  it('generates distinct type-geared French names and avoids immediate repeats when requested', () => {
    const firstChar = generateRandomAssetName('character', undefined, () => 0)
    const nextChar = generateRandomAssetName('character', { avoid: firstChar }, () => 0)
    expect(firstChar.length).toBeGreaterThan(0)
    expect(nextChar).not.toBe(firstChar)

    const blunt = generateRandomAssetName('weapon', { weaponKind: 'blunt' }, () => 0.1)
    const shooting = generateRandomAssetName('weapon', { weaponKind: 'shooting' }, () => 0.1)
    const throwable = generateRandomAssetName('weapon', { weaponKind: 'throwable' }, () => 0.1)
    expect(new Set([blunt, shooting, throwable]).size).toBe(3)

    expect(generateRandomAssetName('story', { storyRole: 'splash_tomato' })).toBe(
      'Tomate du générique'
    )
    expect(generateRandomAssetName('story', { storyRole: 'chest' })).toBe('Coffre')
    expect(generateRandomAssetName('story', { storyRole: 'arcade_coin' })).toBe('Pièce de jeu')
    expect(generateRandomAssetName('animal', undefined, () => 0).length).toBeGreaterThan(0)
    expect(generateRandomAssetName('mount', undefined, () => 0).length).toBeGreaterThan(0)
  })

  it('picks a valid FoodEffect from FOOD_EFFECTS and validates fantasy effects', () => {
    expect(FOOD_EFFECTS).toEqual([
      'giant',
      'turbo',
      'rainbow',
      'bouncy',
      'tiny',
      'fire',
      'freeze',
      'ghost'
    ])
    for (const effect of ['fire', 'freeze', 'ghost'] as const) {
      expect(assetMetaSchema.safeParse({ foodEffect: effect }).success).toBe(true)
    }
    expect(FOOD_EFFECTS).toContain(pickRandomFoodEffect(() => 0))
    expect(FOOD_EFFECTS).toContain(pickRandomFoodEffect(() => 0.99))
  })
})
