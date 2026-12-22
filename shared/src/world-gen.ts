import type { Asset } from './schemas.ts'

// Deterministic chunk generation contract for the infinite 2D paper world.
import { CHUNK_SIZE_PX, CHUNK_TILES, TILE_SIZE_PX } from './constants.ts'
import { createPrng, hashCoords } from './prng.ts'

export type ChunkBiome = 'meadow' | 'sandy' | 'berry' | 'mint'

export type SpawnKind = 'decor' | 'enemy' | 'food' | 'weapon'

export type WorldSpawn = {
  spawnId: string
  kind: SpawnKind
  assetId: string | null
  x: number
  y: number
  scale: number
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
  characters: Asset[]
  enemies: Asset[]
  weapons: Asset[]
  foods: Asset[]
  decors: Asset[]
  grounds: Asset[]
}

const CHUNK_BIOMES: readonly ChunkBiome[] = ['meadow', 'sandy', 'berry', 'mint']
const BIOME_REGION_CHUNKS = 3
const BIOME_SEED_SALT = 0x4b1d2e3f
const GROUND_PATCH_COUNT = 4
const ORIGIN_CLEAR_RADIUS_PX = 160
const STARTER_WEAPON_DISTANCE_PX = 96
const SPAWN_MIN_SPACING_PX = 96
const SPAWN_ATTEMPTS_PER_ITEM_MAX = 12

const BIOME_TINTS: Record<ChunkBiome, readonly string[]> = {
  meadow: ['#e8f2d6', '#dcedc8', '#eef6df', '#e2eed0'],
  sandy: ['#f6edd9', '#f4e3d7', '#f8f0df', '#efe2c9'],
  berry: ['#f4e4ea', '#eddce6', '#f7ebf0', '#f1e1dc'],
  mint: ['#dff0ea', '#d6ece7', '#e6f4ef', '#dceee4']
}

export function partitionAssetCatalog(assets: readonly Asset[]): AssetCatalog {
  const catalog: AssetCatalog = {
    characters: [],
    decors: [],
    enemies: [],
    foods: [],
    grounds: [],
    weapons: []
  }
  for (const asset of assets) {
    if (asset.deletedAt !== null) continue
    switch (asset.category) {
      case 'character':
        catalog.characters.push(asset)
        break
      case 'enemy':
        catalog.enemies.push(asset)
        break
      case 'weapon':
        catalog.weapons.push(asset)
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
    }
  }
  return catalog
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
  for (let i = 0; i < GROUND_PATCH_COUNT; i++) {
    const patchTileW = 3 + Math.floor(rng() * 4)
    const patchTileH = 3 + Math.floor(rng() * 4)
    const groundAsset = pickRandom(catalog.grounds, rng)
    const tint = biomeTints[Math.floor(rng() * biomeTints.length)] ?? biomeTints[0] ?? '#e8f2d6'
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
  const isOriginChunk = chunkX === 0 && chunkY === 0
  const centerX = CHUNK_SIZE_PX / 2
  const centerY = CHUNK_SIZE_PX / 2

  // Guarantee one reachable starter weapon near the player spawn in chunk (0, 0).
  if (isOriginChunk) {
    const angle = rng() * Math.PI * 2
    const starterWeapon = pickRandom(catalog.weapons, rng)
    spawns.push({
      assetId: starterWeapon?.id ?? null,
      kind: 'weapon',
      scale: 1,
      spawnId: '0:0:weapon:starter',
      x: centerX + Math.cos(angle) * STARTER_WEAPON_DISTANCE_PX,
      y: centerY + Math.sin(angle) * STARTER_WEAPON_DISTANCE_PX
    })
  }

  const addSpawns = (kind: SpawnKind, pool: readonly Asset[], count: number) => {
    for (let i = 0; i < count; i++) {
      const position = findSpawnPosition(
        originX,
        originY,
        isOriginChunk,
        centerX,
        centerY,
        spawns,
        rng
      )
      if (!position) continue
      const asset = pickRandom(pool, rng)
      spawns.push({
        assetId: asset?.id ?? null,
        kind,
        scale: 0.85 + rng() * 0.3,
        spawnId: `${String(chunkX)}:${String(chunkY)}:${kind}:${String(i)}`,
        x: position.x,
        y: position.y
      })
    }
  }

  addSpawns('decor', catalog.decors, 6)
  addSpawns('food', catalog.foods, 3)
  addSpawns('weapon', catalog.weapons, 1)
  addSpawns('enemy', catalog.enemies, isOriginChunk ? 2 : 3)

  return { chunkX, chunkY, biome, groundPatches, spawns }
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
  existingSpawns: readonly WorldSpawn[],
  rng: () => number
): { x: number; y: number } | null {
  for (let attempt = 0; attempt < SPAWN_ATTEMPTS_PER_ITEM_MAX; attempt++) {
    const localX = TILE_SIZE_PX + rng() * (CHUNK_SIZE_PX - TILE_SIZE_PX * 2)
    const localY = TILE_SIZE_PX + rng() * (CHUNK_SIZE_PX - TILE_SIZE_PX * 2)
    const x = originX + localX
    const y = originY + localY
    // Keep the center of the starting chunk clear for the player spawn.
    if (isOriginChunk && Math.hypot(x - centerX, y - centerY) < ORIGIN_CLEAR_RADIUS_PX) {
      continue
    }
    if (!isFarEnoughFromSpawns(x, y, existingSpawns, SPAWN_MIN_SPACING_PX)) {
      continue
    }
    return { x, y }
  }
  return null
}

function isFarEnoughFromSpawns(
  x: number,
  y: number,
  spawns: readonly WorldSpawn[],
  minSpacingPx: number
): boolean {
  for (const spawn of spawns) {
    if (Math.hypot(x - spawn.x, y - spawn.y) < minSpacingPx) {
      return false
    }
  }
  return true
}

function pickRandom<T>(items: readonly T[], rng: () => number): T | undefined {
  if (items.length === 0) return undefined
  return items[Math.floor(rng() * items.length)]
}
