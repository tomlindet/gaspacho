import type { Asset } from './schemas.ts'

// Deterministic chunk generation contract for the infinite 2D paper world.
import { CHUNK_SIZE_PX, CHUNK_TILES, TILE_SIZE_PX } from './constants.ts'
import { createPrng, hashCoords } from './prng.ts'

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

const FALLBACK_TINTS = ['#e8f2d6', '#f6edd9', '#dff0ea', '#f4e3d7'] as const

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

  const groundPatches: GroundPatch[] = []
  for (let i = 0; i < 4; i++) {
    const patchTileW = 3 + Math.floor(rng() * 4)
    const patchTileH = 3 + Math.floor(rng() * 4)
    const groundAsset = pickRandom(catalog.grounds, rng)
    const tint = FALLBACK_TINTS[Math.floor(rng() * FALLBACK_TINTS.length)] ?? FALLBACK_TINTS[0]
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

  const addSpawns = (kind: SpawnKind, pool: readonly Asset[], count: number) => {
    for (let i = 0; i < count; i++) {
      const localX = TILE_SIZE_PX + rng() * (CHUNK_SIZE_PX - TILE_SIZE_PX * 2)
      const localY = TILE_SIZE_PX + rng() * (CHUNK_SIZE_PX - TILE_SIZE_PX * 2)
      const x = originX + localX
      const y = originY + localY
      // Keep the very center of the starting chunk clear for the player spawn.
      if (isOriginChunk && Math.hypot(x - CHUNK_SIZE_PX / 2, y - CHUNK_SIZE_PX / 2) < 160) {
        continue
      }
      const asset = pickRandom(pool, rng)
      spawns.push({
        assetId: asset?.id ?? null,
        kind,
        scale: 0.85 + rng() * 0.3,
        spawnId: `${String(chunkX)}:${String(chunkY)}:${kind}:${String(i)}`,
        x,
        y
      })
    }
  }

  addSpawns('decor', catalog.decors, 6)
  addSpawns('food', catalog.foods, 3)
  addSpawns('weapon', catalog.weapons, isOriginChunk ? 2 : 1)
  addSpawns('enemy', catalog.enemies, isOriginChunk ? 2 : 3)

  return { chunkX, chunkY, groundPatches, spawns }
}

function pickRandom<T>(items: readonly T[], rng: () => number): T | undefined {
  if (items.length === 0) return undefined
  return items[Math.floor(rng() * items.length)]
}
