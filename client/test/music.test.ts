// Unit tests for the shuffled medieval soundtrack playlist helper.
import { describe, expect, it } from 'vitest'

import { buildShuffledPlaylist, CAVE_TRACK_URL, WORLD_TRACK_URLS } from '../src/game/music.ts'

describe('background music playlist shuffle', () => {
  it('keeps Myst on the Moor strictly in the cave slot and out of the world rotation', () => {
    expect(CAVE_TRACK_URL).toBe('/music/myst-on-the-moor.mp3')
    expect(WORLD_TRACK_URLS).not.toContain(CAVE_TRACK_URL)
    expect(WORLD_TRACK_URLS).toHaveLength(4)
  })

  it('includes every world track once and avoids repeating the previous track first', () => {
    const firstTrack = WORLD_TRACK_URLS[0]
    for (let seed = 0; seed < 8; seed++) {
      let state = seed + 1
      const rng = () => {
        state = (state * 48271) % 2147483647
        return state / 2147483647
      }
      const shuffled = buildShuffledPlaylist(WORLD_TRACK_URLS, firstTrack, rng)
      expect(shuffled).toHaveLength(WORLD_TRACK_URLS.length)
      expect(new Set(shuffled)).toEqual(new Set(WORLD_TRACK_URLS))
      expect(shuffled[0]).not.toBe(firstTrack)
    }
  })
})
