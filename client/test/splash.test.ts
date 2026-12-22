// Unit tests for wooden-letter matching in the GASPARD / GASPACHO splash animation.
import type { Asset } from '@gaspacho/shared'

import { describe, expect, it } from 'vitest'

import { findSplashTomatoAssetId, matchWordLetterAssets } from '../src/game/splash.ts'

function makeLetterAsset(
  id: string,
  name: string,
  createdAt: number,
  deletedAt: number | null = null
): Asset {
  return {
    category: 'letter',
    createdAt,
    deletedAt,
    heightPx: 128,
    id,
    meta: {},
    name,
    rawUrl: `/media/raw/${id}.jpg`,
    spriteUrl: `/media/sprites/${id}.webp`,
    widthPx: 128
  }
}

describe('matchWordLetterAssets', () => {
  it('matches distinct letter scans including two separate A sprites in GASPARD', () => {
    const assets: Asset[] = [
      makeLetterAsset('g1', 'g', 1),
      makeLetterAsset('a1', 'A', 2),
      makeLetterAsset('s1', 'Lettre S', 3),
      makeLetterAsset('p1', 'P', 4),
      makeLetterAsset('a2', 'A', 5),
      makeLetterAsset('r1', 'r', 6),
      makeLetterAsset('d1', 'D', 7),
      makeLetterAsset('d-archived', 'D', 8, 999)
    ]

    expect(matchWordLetterAssets('GASPARD', assets)).toEqual([
      'g1',
      'a1',
      's1',
      'p1',
      'a2',
      'r1',
      'd1'
    ])
  })

  it('reuses a single A sprite if only one A was scanned and falls back to null for missing letters', () => {
    const assets: Asset[] = [makeLetterAsset('g1', 'G', 1), makeLetterAsset('a1', 'A', 2)]

    expect(matchWordLetterAssets('GASPARD', assets)).toEqual([
      'g1',
      'a1',
      null,
      null,
      'a1',
      null,
      null
    ])
    expect(matchWordLetterAssets('CHO', assets)).toEqual([null, null, null])
  })
})

describe('findSplashTomatoAssetId', () => {
  it('picks the latest active splash_tomato story asset and ignores archived or other roles', () => {
    const makeStory = (
      id: string,
      storyRole: Asset['meta']['storyRole'],
      createdAt: number,
      deletedAt: number | null = null
    ): Asset => ({
      category: 'story',
      createdAt,
      deletedAt,
      heightPx: 128,
      id,
      meta: { storyRole },
      name: id,
      rawUrl: `/media/raw/${id}.jpg`,
      spriteUrl: `/media/sprites/${id}.webp`,
      widthPx: 128
    })

    expect(findSplashTomatoAssetId([])).toBeNull()
    expect(
      findSplashTomatoAssetId([
        makeStory('coin-1', 'arcade_coin', 10),
        makeStory('tom-old', 'splash_tomato', 20),
        makeStory('tom-new', 'splash_tomato', 30),
        makeStory('tom-archived', 'splash_tomato', 40, 999)
      ])
    ).toBe('tom-new')
  })
})
