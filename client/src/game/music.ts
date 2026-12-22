// Shuffled crossfading medieval background soundtrack + Crystal Cave & Giga-Boss music controller.
import { isMuted, onMuteChange } from './audio.ts'

export type MusicMode = 'boss' | 'cave' | 'silent' | 'world'

export const WORLD_TRACK_URLS = [
  '/music/lord-of-the-land.mp3',
  '/music/pippin-the-hunchback.mp3',
  '/music/the-britons.mp3'
] as const

export const CAVE_TRACK_URL = '/music/myst-on-the-moor.mp3'
export const BOSS_TRACK_URL = '/music/heavy-interlude.mp3'

const MUSIC_VOLUME_MAX = 0.28
const WORLD_CROSSFADE_SEC = 4
const MODE_FADE_SEC = 1.8

type AudioChannel = {
  audio: HTMLAudioElement
  currentVol: number
  targetVol: number
  fadeDurationSec: number
  trackUrl: string | null
  crossfadeTriggered: boolean
}

/**
 * Returns a Fisher-Yates shuffled copy of `tracks`, avoiding `avoidFirst` at index 0 when possible
 * so consecutive shuffles never play the exact same track twice in a row.
 */
export function buildShuffledPlaylist(
  tracks: readonly string[],
  avoidFirst?: string,
  rng: () => number = Math.random
): string[] {
  const list = [...tracks]
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = list[i]
    const swap = list[j]
    if (tmp !== undefined && swap !== undefined) {
      list[i] = swap
      list[j] = tmp
    }
  }
  if (avoidFirst && list.length > 1 && list[0] === avoidFirst) {
    const swapIdx = 1 + Math.floor(rng() * (list.length - 1))
    const other = list[swapIdx]
    if (other !== undefined) {
      list[0] = other
      list[swapIdx] = avoidFirst
    }
  }
  return list
}

export type MusicController = {
  setMode: (mode: MusicMode) => void
  update: (rawDtSec: number) => void
  unlock: () => void
  setHidden: (hidden: boolean) => void
  dispose: () => void
}

function createChannel(loop: boolean): AudioChannel {
  const audio = new Audio()
  audio.preload = 'auto'
  audio.loop = loop
  audio.volume = 0
  return {
    audio,
    crossfadeTriggered: false,
    currentVol: 0,
    fadeDurationSec: MODE_FADE_SEC,
    targetVol: 0,
    trackUrl: null
  }
}

function safePlay(audio: HTMLAudioElement): void {
  if (!audio.paused) return
  void audio.play().catch(() => {
    // Autoplay may be blocked until the next pointer/key gesture; unlock() retries cleanly.
  })
}

export function createMusicController(): MusicController {
  const worldChannels: [AudioChannel, AudioChannel] = [createChannel(false), createChannel(false)]
  const caveChannel = createChannel(true)
  caveChannel.audio.src = CAVE_TRACK_URL
  caveChannel.trackUrl = CAVE_TRACK_URL

  const bossChannel = createChannel(true)
  bossChannel.audio.src = BOSS_TRACK_URL
  bossChannel.trackUrl = BOSS_TRACK_URL

  let mode: MusicMode = 'silent'
  let activeWorldIdx: 0 | 1 = 0
  let playlist: string[] = []
  let lastPickedTrack: string | undefined
  let hidden = false

  const nextTrackUrl = (): string => {
    if (playlist.length === 0) {
      playlist = buildShuffledPlaylist(WORLD_TRACK_URLS, lastPickedTrack)
    }
    const next = playlist.shift() ?? WORLD_TRACK_URLS[0]
    lastPickedTrack = next
    return next
  }

  const startWorldChannel = (channel: AudioChannel, url: string, fadeSec: number): void => {
    channel.trackUrl = url
    channel.audio.src = url
    channel.audio.currentTime = 0
    channel.currentVol = 0
    channel.targetVol = 1
    channel.fadeDurationSec = fadeSec
    channel.crossfadeTriggered = false
    if (!hidden && !isMuted()) {
      safePlay(channel.audio)
    }
  }

  const allChannels = (): readonly AudioChannel[] => [
    worldChannels[0],
    worldChannels[1],
    caveChannel,
    bossChannel
  ]

  const applyVolumes = (): void => {
    const silenced = hidden || isMuted()
    for (const ch of allChannels()) {
      ch.audio.volume = silenced ? 0 : Math.max(0, Math.min(1, ch.currentVol)) * MUSIC_VOLUME_MAX
    }
  }

  const resumeWantedChannels = (): void => {
    if (hidden || isMuted()) return
    for (const ch of allChannels()) {
      if (ch.targetVol > 0 && ch.trackUrl) {
        safePlay(ch.audio)
      }
    }
  }

  const unsubscribeMute = onMuteChange((mutedNow) => {
    applyVolumes()
    if (!mutedNow) {
      resumeWantedChannels()
    }
  })

  return {
    dispose() {
      unsubscribeMute()
      for (const ch of allChannels()) {
        ch.audio.pause()
        ch.audio.src = ''
      }
    },

    setHidden(isHidden) {
      hidden = isHidden
      if (hidden) {
        for (const ch of allChannels()) {
          ch.audio.pause()
        }
      } else {
        applyVolumes()
        resumeWantedChannels()
      }
    },

    setMode(nextMode) {
      if (nextMode === mode) return
      const previousMode = mode
      mode = nextMode

      if (nextMode === 'silent') {
        for (const ch of allChannels()) {
          ch.targetVol = 0
          ch.fadeDurationSec = MODE_FADE_SEC
        }
        return
      }

      if (nextMode === 'cave') {
        for (const ch of worldChannels) {
          ch.targetVol = 0
          ch.fadeDurationSec = MODE_FADE_SEC
        }
        bossChannel.targetVol = 0
        bossChannel.fadeDurationSec = MODE_FADE_SEC
        caveChannel.targetVol = 1
        caveChannel.fadeDurationSec = MODE_FADE_SEC
        if (!hidden && !isMuted()) {
          safePlay(caveChannel.audio)
        }
        return
      }

      if (nextMode === 'boss') {
        for (const ch of worldChannels) {
          ch.targetVol = 0
          ch.fadeDurationSec = MODE_FADE_SEC
        }
        caveChannel.targetVol = 0
        caveChannel.fadeDurationSec = MODE_FADE_SEC
        bossChannel.audio.currentTime = 0
        bossChannel.targetVol = 1
        bossChannel.fadeDurationSec = 1.1
        if (!hidden && !isMuted()) {
          safePlay(bossChannel.audio)
        }
        return
      }

      // nextMode === 'world'
      caveChannel.targetVol = 0
      caveChannel.fadeDurationSec = MODE_FADE_SEC
      bossChannel.targetVol = 0
      bossChannel.fadeDurationSec = MODE_FADE_SEC

      const active = worldChannels[activeWorldIdx]
      const standby = worldChannels[activeWorldIdx === 0 ? 1 : 0]
      standby.targetVol = 0
      standby.fadeDurationSec = MODE_FADE_SEC

      if (
        (previousMode === 'cave' || previousMode === 'boss') &&
        active.trackUrl &&
        !active.audio.ended
      ) {
        active.targetVol = 1
        active.fadeDurationSec = MODE_FADE_SEC
        if (!hidden && !isMuted()) {
          safePlay(active.audio)
        }
      } else {
        startWorldChannel(active, nextTrackUrl(), MODE_FADE_SEC)
      }
    },

    unlock() {
      resumeWantedChannels()
    },

    update(rawDtSec) {
      const dt = Math.min(0.1, Math.max(0, rawDtSec))

      // Trigger smooth crossfade to the next shuffled world track near the end of the current one.
      if (mode === 'world' && !hidden && !isMuted()) {
        const active = worldChannels[activeWorldIdx]
        if (active.trackUrl && !active.crossfadeTriggered) {
          const duration = active.audio.duration
          const remaining =
            Number.isFinite(duration) && duration > WORLD_CROSSFADE_SEC * 2
              ? duration - active.audio.currentTime
              : Number.POSITIVE_INFINITY
          if (active.audio.ended || remaining <= WORLD_CROSSFADE_SEC) {
            active.crossfadeTriggered = true
            active.targetVol = 0
            active.fadeDurationSec = WORLD_CROSSFADE_SEC
            activeWorldIdx = activeWorldIdx === 0 ? 1 : 0
            startWorldChannel(worldChannels[activeWorldIdx], nextTrackUrl(), WORLD_CROSSFADE_SEC)
          }
        }
      }

      const silenced = hidden || isMuted()
      for (const ch of allChannels()) {
        const step = dt / Math.max(0.1, ch.fadeDurationSec)
        if (ch.currentVol < ch.targetVol) {
          ch.currentVol = Math.min(ch.targetVol, ch.currentVol + step)
        } else if (ch.currentVol > ch.targetVol) {
          ch.currentVol = Math.max(ch.targetVol, ch.currentVol - step)
        }

        ch.audio.volume = silenced ? 0 : Math.max(0, Math.min(1, ch.currentVol)) * MUSIC_VOLUME_MAX

        if (ch.targetVol === 0 && ch.currentVol <= 0.001 && !ch.audio.paused) {
          ch.audio.pause()
          if (ch.crossfadeTriggered) {
            ch.trackUrl = null
            ch.crossfadeTriggered = false
          }
        }
      }
    }
  }
}
