import type { DecorAmountHint, DecorScaleHint, StoryRole } from './constants.ts'
import type { Asset } from './schemas.ts'

// Deterministic chunk generation contract for the infinite 2D paper world.
import { CHUNK_SIZE_PX, CHUNK_TILES, TILE_SIZE_PX } from './constants.ts'
import { createPrng, hashCoords } from './prng.ts'

export type ChunkBiome = 'meadow' | 'sandy' | 'berry' | 'mint'

export type SpawnKind = 'animal' | 'chest' | 'decor' | 'enemy' | 'food' | 'mount' | 'weapon'

export type WorldSpawn = {
  spawnId: string
  kind: SpawnKind
  assetId: string | null
  x: number
  y: number
  scale: number
  parentSpawnId?: string
}

export type GroundPatch = {
  x: number
  y: number
  w: number
  h: number
  assetId: string | null
  tint: string
}

export type ChunkData = {
  chunkX: number
  chunkY: number
  biome: ChunkBiome
  groundPatches: GroundPatch[]
  spawns: WorldSpawn[]
}

export type AssetCatalog = {
  animals: Asset[]
  characters: Asset[]
  enemies: Asset[]
  mounts: Asset[]
  weapons: Asset[]
  throwables: Asset[]
  foods: Asset[]
  decors: Asset[]
  grounds: Asset[]
  letters: Asset[]
  stories: Asset[]
}

export type StoryLandmarkPlacement = {
  role: 'crystal_cave' | 'fairy' | 'magician'
  assetId: string | null
  x: number
  y: number
}

export type StoryWorldPlan = {
  fairy: StoryLandmarkPlacement
  magician: StoryLandmarkPlacement
  crystalCave: StoryLandmarkPlacement
  pedestal: { x: number; y: number }
  crystalAssetId: string | null
}

const CHUNK_BIOMES: readonly ChunkBiome[] = ['meadow', 'sandy', 'berry', 'mint']
const BIOME_REGION_CHUNKS = 4
const BIOME_SEED_SALT = 0x4b1d2e3f
const UNIQUE_DECOR_SEED_SALT = 0x7a31c905
const UNIQUE_DECOR_CHUNK_RADIUS = 2
const GROUND_BASE_COLS = 3
const GROUND_BASE_ROWS = 2
const GROUND_ACCENT_PATCH_COUNT = 4
const ORIGIN_CLEAR_RADIUS_PX = 160
const STARTER_WEAPON_DISTANCE_PX = 96
const SPAWN_MIN_SPACING_PX = 96
const BASE_SPAWN_RADIUS_PX = SPAWN_MIN_SPACING_PX / 2
const SPAWN_ATTEMPTS_PER_ITEM_MAX = 18
export const ANIMAL_CLUSTER_CHANCE = 0.15
export const ANIMAL_PARADE_CHANCE = 0.1
export const ANIMAL_PARADE_MINI_COUNT = 12

type PlacedSpawn = {
  x: number
  y: number
  radiusPx: number
}

const DECOR_SCALE_MULTIPLIER: Record<DecorScaleHint, number> = {
  large: 1.65,
  medium: 1,
  small: 0.62
}

const DECOR_AMOUNT_WEIGHT: Record<Exclude<DecorAmountHint, 'unique'>, number> = {
  few: 1,
  lots: 5
}
const DECOR_DEFAULT_WEIGHT = 2

const BIOME_TINTS: Record<ChunkBiome, readonly string[]> = {
  meadow: ['#dfecc7', '#d1e6b6', '#e7f2d2', '#d7e8be'],
  sandy: ['#f3e5c7', '#f0d9c6', '#f6ebd2', '#ead7b6'],
  berry: ['#f0dae3', '#e7cfe0', '#f4e3ea', '#ecd6cf'],
  mint: ['#d2ebe2', '#c8e5de', '#ddf0e9', '#cfe8db']
}

export function partitionAssetCatalog(assets: readonly Asset[]): AssetCatalog {
  const catalog: AssetCatalog = {
    animals: [],
    characters: [],
    decors: [],
    enemies: [],
    foods: [],
    grounds: [],
    letters: [],
    mounts: [],
    stories: [],
    throwables: [],
    weapons: []
  }
  for (const asset of assets) {
    if (asset.deletedAt !== null) continue
    switch (asset.category) {
      case 'animal':
        catalog.animals.push(asset)
        break
      case 'character':
        catalog.characters.push(asset)
        break
      case 'enemy':
        catalog.enemies.push(asset)
        break
      case 'mount':
        catalog.mounts.push(asset)
        break
      case 'weapon':
        // Throwables are ammo for shooting weapons and never spawn as floor pickups.
        if (asset.meta.weaponKind === 'throwable') {
          catalog.throwables.push(asset)
        } else {
          catalog.weapons.push(asset)
        }
        break
      case 'food':
        catalog.foods.push(asset)
        break
      case 'decor':
        catalog.decors.push(asset)
        break
      case 'ground':
        catalog.grounds.push(asset)
        break
      case 'letter':
        catalog.letters.push(asset)
        break
      case 'story':
        catalog.stories.push(asset)
        break
    }
  }
  return catalog
}

const STORY_LANDMARK_SEED_SALT = 0x51a9c37d

function findStoryAssetId(stories: readonly Asset[], role: StoryRole): string | null {
  // Pick the most recently added active sprite for each story role.
  let best: Asset | null = null
  for (const asset of stories) {
    if (asset.deletedAt !== null || asset.meta.storyRole !== role) continue
    if (!best || asset.createdAt >= best.createdAt) {
      best = asset
    }
  }
  return best?.id ?? null
}

/**
 * Deterministically places the 3 unique world story landmarks (Fairy, Magician, Crystal Cave)
 * once per seeded world in 3 well-separated directions within fun walking distance of origin.
 */
export function generateStoryWorldPlan(worldSeed: number, catalog: AssetCatalog): StoryWorldPlan {
  const rng = createPrng(hashCoords(worldSeed ^ STORY_LANDMARK_SEED_SALT, 0, 0))
  const centerX = CHUNK_SIZE_PX / 2
  const centerY = CHUNK_SIZE_PX / 2
  const baseAngle = rng() * Math.PI * 2
  const roles: readonly ('fairy' | 'magician' | 'crystal_cave')[] = [
    'fairy',
    'magician',
    'crystal_cave'
  ]

  const place = (
    role: 'fairy' | 'magician' | 'crystal_cave',
    slotIndex: number
  ): StoryLandmarkPlacement => {
    const angle = baseAngle + (Math.PI * 2 * slotIndex) / roles.length + (rng() - 0.5) * 0.45
    // Place the Crystal Cave ~2.5-3 chunks away so it feels like a real expedition, not the first stop.
    const dist = role === 'crystal_cave' ? 2400 + rng() * 700 : 880 + rng() * 460
    return {
      assetId: findStoryAssetId(catalog.stories, role),
      role,
      x: Math.round(centerX + Math.cos(angle) * dist),
      y: Math.round(centerY + Math.sin(angle) * dist)
    }
  }

  const crystalCave = place('crystal_cave', 2)
  // Place the Crystal Pedestal in a distinct quadrant a fun walk away from spawn and the cave.
  const pedestalAngle = baseAngle + Math.PI + (rng() - 0.5) * 0.4
  const pedestalDist = 1100 + rng() * 420

  return {
    crystalAssetId: findStoryAssetId(catalog.stories, 'crystal'),
    crystalCave,
    fairy: place('fairy', 0),
    magician: place('magician', 1),
    pedestal: {
      x: Math.round(centerX + Math.cos(pedestalAngle) * pedestalDist),
      y: Math.round(centerY + Math.sin(pedestalAngle) * pedestalDist)
    }
  }
}

export function generateChunk(
  worldSeed: number,
  chunkX: number,
  chunkY: number,
  catalog: AssetCatalog
): ChunkData {
  const rng = createPrng(hashCoords(worldSeed, chunkX, chunkY))
  const originX = chunkX * CHUNK_SIZE_PX
  const originY = chunkY * CHUNK_SIZE_PX
  const biome = pickChunkBiome(worldSeed, chunkX, chunkY)
  const biomeTints = BIOME_TINTS[biome]

  const groundPatches: GroundPatch[] = []
  // Broad jittered-grid base washes fill most of the chunk floor while leaving organic paper seams.
  const cellW = CHUNK_TILES / GROUND_BASE_COLS
  const cellH = CHUNK_TILES / GROUND_BASE_ROWS
  for (let row = 0; row < GROUND_BASE_ROWS; row++) {
    for (let col = 0; col < GROUND_BASE_COLS; col++) {
      const patchTileW = 6 + Math.floor(rng() * 4)
      const patchTileH = 6 + Math.floor(rng() * 4)
      const groundAsset = pickRandom(catalog.grounds, rng)
      const tint = biomeTints[Math.floor(rng() * biomeTints.length)] ?? biomeTints[0] ?? '#dfecc7'
      const baseCenterX = (col + 0.5) * cellW + (rng() - 0.5) * 2.2
      const baseCenterY = (row + 0.5) * cellH + (rng() - 0.5) * 2.2
      const tileX = Math.max(0, Math.min(CHUNK_TILES - patchTileW, baseCenterX - patchTileW / 2))
      const tileY = Math.max(0, Math.min(CHUNK_TILES - patchTileH, baseCenterY - patchTileH / 2))
      groundPatches.push({
        assetId: groundAsset?.id ?? null,
        h: patchTileH * TILE_SIZE_PX,
        tint,
        w: patchTileW * TILE_SIZE_PX,
        x: originX + Math.round(tileX * TILE_SIZE_PX),
        y: originY + Math.round(tileY * TILE_SIZE_PX)
      })
    }
  }
  // Medium layered accent patches add hand-drawn tonal variety on top of the base floor.
  for (let i = 0; i < GROUND_ACCENT_PATCH_COUNT; i++) {
    const patchTileW = 4 + Math.floor(rng() * 3)
    const patchTileH = 4 + Math.floor(rng() * 3)
    const groundAsset = pickRandom(catalog.grounds, rng)
    const tint = biomeTints[Math.floor(rng() * biomeTints.length)] ?? biomeTints[0] ?? '#dfecc7'
    groundPatches.push({
      assetId: groundAsset?.id ?? null,
      h: patchTileH * TILE_SIZE_PX,
      tint,
      w: patchTileW * TILE_SIZE_PX,
      x: originX + Math.floor(rng() * (CHUNK_TILES - patchTileW)) * TILE_SIZE_PX,
      y: originY + Math.floor(rng() * (CHUNK_TILES - patchTileH)) * TILE_SIZE_PX
    })
  }

  const spawns: WorldSpawn[] = []
  const placed: PlacedSpawn[] = []
  const isOriginChunk = chunkX === 0 && chunkY === 0
  const centerX = CHUNK_SIZE_PX / 2
  const centerY = CHUNK_SIZE_PX / 2
  const chestAssets = catalog.stories.filter(
    (asset) => asset.deletedAt === null && asset.meta.storyRole === 'chest'
  )

  // Guarantee one reachable starter chest near the player spawn when weapons exist.
  if (isOriginChunk && catalog.weapons.length > 0) {
    const angle = rng() * Math.PI * 2
    const starterChest = pickRandom(chestAssets, rng)
    const sx = centerX + Math.cos(angle) * STARTER_WEAPON_DISTANCE_PX
    const sy = centerY + Math.sin(angle) * STARTER_WEAPON_DISTANCE_PX
    spawns.push({
      assetId: starterChest?.id ?? null,
      kind: 'chest',
      scale: 1,
      spawnId: '0:0:chest:starter',
      x: sx,
      y: sy
    })
    placed.push({ radiusPx: BASE_SPAWN_RADIUS_PX, x: sx, y: sy })
  }

  const addSpawns = (kind: SpawnKind, pool: readonly Asset[], count: number) => {
    if (pool.length === 0) return
    for (let i = 0; i < count; i++) {
      const position = findSpawnPosition(
        originX,
        originY,
        isOriginChunk,
        centerX,
        centerY,
        placed,
        BASE_SPAWN_RADIUS_PX,
        rng
      )
      if (!position) continue
      const asset = pickRandom(pool, rng)
      if (!asset) continue
      const spawnId = `${String(chunkX)}:${String(chunkY)}:${kind}:${String(i)}`
      const scale = 0.85 + rng() * 0.3
      spawns.push({
        assetId: asset.id,
        kind,
        scale,
        spawnId,
        x: position.x,
        y: position.y
      })
      placed.push({ radiusPx: BASE_SPAWN_RADIUS_PX, x: position.x, y: position.y })

      if (kind === 'animal' && asset.meta.animalCluster && rng() < ANIMAL_CLUSTER_CHANCE) {
        addAnimalFamilyMinis(originX, originY, spawnId, asset.id, position, scale, spawns, rng)
      }
    }
  }

  const addChestSpawn = (index: number) => {
    if (catalog.weapons.length === 0) return
    const position = findSpawnPosition(
      originX,
      originY,
      isOriginChunk,
      centerX,
      centerY,
      placed,
      BASE_SPAWN_RADIUS_PX,
      rng
    )
    if (!position) return
    const chestAsset = pickRandom(chestAssets, rng)
    spawns.push({
      assetId: chestAsset?.id ?? null,
      kind: 'chest',
      scale: 0.92 + rng() * 0.16,
      spawnId: `${String(chunkX)}:${String(chunkY)}:chest:${String(index)}`,
      x: position.x,
      y: position.y
    })
    placed.push({ radiusPx: BASE_SPAWN_RADIUS_PX, x: position.x, y: position.y })
  }

  addDecorSpawns(
    worldSeed,
    chunkX,
    chunkY,
    originX,
    originY,
    isOriginChunk,
    centerX,
    centerY,
    catalog.decors,
    spawns,
    placed,
    rng
  )
  addSpawns('food', catalog.foods, 2)
  addChestSpawn(0)
  addSpawns('enemy', catalog.enemies, isOriginChunk ? 2 : 3)
  addSpawns('animal', catalog.animals, isOriginChunk || rng() < 0.7 ? 1 : 0)
  addSpawns('mount', catalog.mounts, isOriginChunk || rng() < 0.3 ? 1 : 0)

  return { chunkX, chunkY, biome, groundPatches, spawns }
}

function addAnimalFamilyMinis(
  originX: number,
  originY: number,
  parentSpawnId: string,
  assetId: string,
  parentPos: { x: number; y: number },
  parentScale: number,
  spawns: WorldSpawn[],
  rng: () => number
): void {
  const isParade = rng() < ANIMAL_PARADE_CHANCE
  const miniCount = isParade ? ANIMAL_PARADE_MINI_COUNT : rng() < 0.5 ? 1 : 2
  const baseAngle = rng() * Math.PI * 2
  const margin = TILE_SIZE_PX * 0.5

  for (let i = 0; i < miniCount; i++) {
    const angle = isParade
      ? baseAngle + (i - (miniCount - 1) / 2) * 0.42 + (rng() - 0.5) * 0.15
      : baseAngle + (Math.PI * 2 * i) / miniCount + (rng() - 0.5) * 0.5
    const dist = isParade ? 54 + Math.floor(i / 2) * 28 + rng() * 14 : 52 + rng() * 24
    const x = Math.max(
      originX + margin,
      Math.min(originX + CHUNK_SIZE_PX - margin, Math.round(parentPos.x + Math.cos(angle) * dist))
    )
    const y = Math.max(
      originY + margin,
      Math.min(originY + CHUNK_SIZE_PX - margin, Math.round(parentPos.y + Math.sin(angle) * dist))
    )
    spawns.push({
      assetId,
      kind: 'animal',
      parentSpawnId,
      scale: parentScale * (0.52 + rng() * 0.1),
      spawnId: `${parentSpawnId}:b${String(i)}`,
      x,
      y
    })
  }
}

/**
 * Deterministically assigns a single home chunk within [-UNIQUE_DECOR_CHUNK_RADIUS..+radius]
 * for a decor asset tagged with `decorAmount: 'unique'`.
 */
export function getUniqueDecorHomeChunk(
  worldSeed: number,
  assetId: string
): { chunkX: number; chunkY: number } {
  const span = UNIQUE_DECOR_CHUNK_RADIUS * 2 + 1
  const idHash = hashString(assetId)
  const h1 = hashCoords(worldSeed ^ UNIQUE_DECOR_SEED_SALT, idHash, 1)
  const h2 = hashCoords(worldSeed ^ UNIQUE_DECOR_SEED_SALT, idHash, 2)
  return {
    chunkX: (h1 % span) - UNIQUE_DECOR_CHUNK_RADIUS,
    chunkY: (h2 % span) - UNIQUE_DECOR_CHUNK_RADIUS
  }
}

const DECOR_CLUSTER_CHANCE = 0.35
const DECOR_CLUSTER_SIZE_MIN = 3
const DECOR_CLUSTER_SIZE_MAX = 10
const DECOR_CLUSTER_ATTEMPTS_PER_MEMBER = 20
const DECOR_CLUSTER_SCALE_MIN = 0.52
const DECOR_CLUSTER_SCALE_SPAN = 0.36

function addDecorSpawns(
  worldSeed: number,
  chunkX: number,
  chunkY: number,
  originX: number,
  originY: number,
  isOriginChunk: boolean,
  centerX: number,
  centerY: number,
  decors: readonly Asset[],
  spawns: WorldSpawn[],
  placed: PlacedSpawn[],
  rng: () => number
): void {
  const uniqueDecors: Asset[] = []
  const repeatableDecors: Asset[] = []
  for (const asset of decors) {
    if (asset.meta.decorAmount === 'unique') {
      uniqueDecors.push(asset)
    } else {
      repeatableDecors.push(asset)
    }
  }

  // Spawn each unique decor strictly once in the entire world (inside its seeded home chunk).
  for (const asset of uniqueDecors) {
    const home = getUniqueDecorHomeChunk(worldSeed, asset.id)
    if (home.chunkX !== chunkX || home.chunkY !== chunkY) {
      continue
    }
    const radiusPx = computeDecorFootprintRadius(asset)
    const position = findSpawnPosition(
      originX,
      originY,
      isOriginChunk,
      centerX,
      centerY,
      placed,
      radiusPx,
      rng
    )
    if (!position) continue
    spawns.push({
      assetId: asset.id,
      kind: 'decor',
      scale: computeDecorScale(asset, rng),
      spawnId: `${String(chunkX)}:${String(chunkY)}:decor:unique:${asset.id}`,
      x: position.x,
      y: position.y
    })
    placed.push({ radiusPx, x: position.x, y: position.y })
  }

  // Only spawn user-uploaded decor elements; never spawn procedural fallback decor.
  if (repeatableDecors.length === 0) {
    return
  }

  const decorCount = computeChunkDecorCount(repeatableDecors)
  for (let i = 0; i < decorCount; i++) {
    const asset = pickWeightedDecor(repeatableDecors, rng)
    const radiusPx = computeDecorFootprintRadius(asset)
    const position = findSpawnPosition(
      originX,
      originY,
      isOriginChunk,
      centerX,
      centerY,
      placed,
      radiusPx,
      rng
    )
    if (!position) continue
    const isCluster = Boolean(asset?.meta.decorCluster && rng() < DECOR_CLUSTER_CHANCE)
    spawns.push({
      assetId: asset?.id ?? null,
      kind: 'decor',
      scale:
        isCluster && asset ? computeClusterDecorScale(asset, rng) : computeDecorScale(asset, rng),
      spawnId: `${String(chunkX)}:${String(chunkY)}:decor:${String(i)}`,
      x: position.x,
      y: position.y
    })
    placed.push({ radiusPx, x: position.x, y: position.y })

    if (isCluster && asset) {
      addDecorClusterMembers(
        chunkX,
        chunkY,
        i,
        originX,
        originY,
        isOriginChunk,
        centerX,
        centerY,
        asset,
        position,
        radiusPx,
        spawns,
        placed,
        rng
      )
    }
  }
}

function addDecorClusterMembers(
  chunkX: number,
  chunkY: number,
  anchorIndex: number,
  originX: number,
  originY: number,
  isOriginChunk: boolean,
  centerX: number,
  centerY: number,
  asset: Asset,
  anchor: { x: number; y: number },
  anchorRadiusPx: number,
  spawns: WorldSpawn[],
  placed: PlacedSpawn[],
  rng: () => number
): void {
  const clusterSize =
    DECOR_CLUSTER_SIZE_MIN +
    Math.floor(rng() * (DECOR_CLUSTER_SIZE_MAX - DECOR_CLUSTER_SIZE_MIN + 1))
  const extraCount = clusterSize - 1
  const scaleFactor = asset.meta.decorScale === 'small' ? 0.52 : 0.65
  const memberRadiusPx = Math.max(26, Math.round(anchorRadiusPx * scaleFactor))
  const margin = Math.max(TILE_SIZE_PX * 0.75, memberRadiusPx)
  const minDist = memberRadiusPx * 1.9
  const maxDist = memberRadiusPx * (2.6 + Math.sqrt(clusterSize) * 1.15)

  for (let c = 0; c < extraCount; c++) {
    for (let attempt = 0; attempt < DECOR_CLUSTER_ATTEMPTS_PER_MEMBER; attempt++) {
      const angle = rng() * Math.PI * 2
      const dist = minDist + rng() * (maxDist - minDist)
      const x = Math.round(anchor.x + Math.cos(angle) * dist)
      const y = Math.round(anchor.y + Math.sin(angle) * dist)
      if (
        x < originX + margin ||
        x > originX + CHUNK_SIZE_PX - margin ||
        y < originY + margin ||
        y > originY + CHUNK_SIZE_PX - margin
      ) {
        continue
      }
      if (isOriginChunk && Math.hypot(x - centerX, y - centerY) < ORIGIN_CLEAR_RADIUS_PX) {
        continue
      }
      if (!isFarEnoughFromSpawns(x, y, placed, memberRadiusPx)) {
        continue
      }
      spawns.push({
        assetId: asset.id,
        kind: 'decor',
        scale: computeClusterDecorScale(asset, rng),
        spawnId: `${String(chunkX)}:${String(chunkY)}:decor:${String(anchorIndex)}:c${String(c)}`,
        x,
        y
      })
      placed.push({ radiusPx: memberRadiusPx, x, y })
      break
    }
  }
}

function computeDecorFootprintRadius(asset: Asset | undefined): number {
  const isLarge = asset?.meta.decorScale === 'large'
  const isWide = asset?.meta.wide === true
  if (isLarge && isWide) return 125
  if (isLarge || isWide) return 95
  return BASE_SPAWN_RADIUS_PX
}

function computeDecorScale(asset: Asset | undefined, rng: () => number): number {
  const jitter = 0.85 + rng() * 0.3
  const hint = asset?.meta.decorScale
  const multiplier = hint ? DECOR_SCALE_MULTIPLIER[hint] : 1
  return jitter * multiplier
}

function computeClusterDecorScale(asset: Asset, rng: () => number): number {
  const jitter = DECOR_CLUSTER_SCALE_MIN + rng() * DECOR_CLUSTER_SCALE_SPAN
  const hint = asset.meta.decorScale
  const multiplier = hint ? DECOR_SCALE_MULTIPLIER[hint] : 1
  return jitter * multiplier
}

function getDecorWeight(asset: Asset): number {
  const hint = asset.meta.decorAmount
  if (hint === 'few' || hint === 'lots') {
    return DECOR_AMOUNT_WEIGHT[hint]
  }
  return DECOR_DEFAULT_WEIGHT
}

function computeChunkDecorCount(repeatableDecors: readonly Asset[]): number {
  if (repeatableDecors.length === 0) {
    return 6
  }
  let totalWeight = 0
  for (const asset of repeatableDecors) {
    totalWeight += getDecorWeight(asset)
  }
  const avgWeight = totalWeight / repeatableDecors.length
  if (avgWeight <= 1.2) return 4
  if (avgWeight >= 3.5) return 9
  return 6
}

function pickWeightedDecor(items: readonly Asset[], rng: () => number): Asset | undefined {
  if (items.length === 0) return undefined
  let totalWeight = 0
  for (const item of items) {
    totalWeight += getDecorWeight(item)
  }
  let roll = rng() * totalWeight
  for (const item of items) {
    roll -= getDecorWeight(item)
    if (roll <= 0) {
      return item
    }
  }
  return items[items.length - 1]
}

function hashString(input: string): number {
  let hash = 2166136261
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function pickChunkBiome(worldSeed: number, chunkX: number, chunkY: number): ChunkBiome {
  const regionX = Math.floor(chunkX / BIOME_REGION_CHUNKS)
  const regionY = Math.floor(chunkY / BIOME_REGION_CHUNKS)
  const hash = hashCoords(worldSeed ^ BIOME_SEED_SALT, regionX, regionY)
  return CHUNK_BIOMES[hash % CHUNK_BIOMES.length] ?? 'meadow'
}

function findSpawnPosition(
  originX: number,
  originY: number,
  isOriginChunk: boolean,
  centerX: number,
  centerY: number,
  existingSpawns: readonly PlacedSpawn[],
  radiusPx: number,
  rng: () => number
): { x: number; y: number } | null {
  const margin = Math.max(TILE_SIZE_PX, Math.min(140, radiusPx))
  for (let attempt = 0; attempt < SPAWN_ATTEMPTS_PER_ITEM_MAX; attempt++) {
    const localX = margin + rng() * (CHUNK_SIZE_PX - margin * 2)
    const localY = margin + rng() * (CHUNK_SIZE_PX - margin * 2)
    const x = originX + localX
    const y = originY + localY
    // Keep the center of the starting chunk clear for the player spawn.
    if (isOriginChunk && Math.hypot(x - centerX, y - centerY) < ORIGIN_CLEAR_RADIUS_PX) {
      continue
    }
    if (!isFarEnoughFromSpawns(x, y, existingSpawns, radiusPx)) {
      continue
    }
    return { x, y }
  }
  return null
}

function isFarEnoughFromSpawns(
  x: number,
  y: number,
  spawns: readonly PlacedSpawn[],
  radiusPx: number
): boolean {
  for (const spawn of spawns) {
    if (Math.hypot(x - spawn.x, y - spawn.y) < radiusPx + spawn.radiusPx) {
      return false
    }
  }
  return true
}

function pickRandom<T>(items: readonly T[], rng: () => number): T | undefined {
  if (items.length === 0) return undefined
  return items[Math.floor(rng() * items.length)]
}
