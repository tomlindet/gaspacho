// Server-driven visual arcade timer anchored to performance.now() so local clock edits cannot cheat.
import { FR } from '@gaspacho/shared'

import { playSound } from './audio.ts'

export type TimerPhase = 'calm' | 'ended' | 'urgent' | 'warm'

export type VisualTimerState = {
  durationMs: number
  startRemainingMs: number
  anchorPerfMs: number
  isFreePlay: boolean
  lastWarningSec: number
}

export type TimerSnapshot = {
  remainingMs: number
  progress: number
  phase: TimerPhase
  sunsetAlpha: number
  urgency: number
  isFreePlay: boolean
}

const WARM_THRESHOLD_MS = 3 * 60 * 1000
const WARM_THRESHOLD_RATIO = 0.25
const URGENT_THRESHOLD_MS = 60 * 1000
const WARNING_MARKS_SEC = [60, 45, 30, 15, 10, 5, 4, 3, 2, 1] as const

export function createVisualTimer(session: {
  remainingMs: number
  durationMs: number
}): VisualTimerState {
  const safeDuration = Math.max(1000, session.durationMs)
  const safeRemaining = Math.max(0, Math.min(safeDuration, session.remainingMs))
  return {
    anchorPerfMs: performance.now(),
    durationMs: safeDuration,
    isFreePlay: false,
    lastWarningSec: Number.POSITIVE_INFINITY,
    startRemainingMs: safeRemaining
  }
}

export function createFreePlayTimer(): VisualTimerState {
  return {
    anchorPerfMs: performance.now(),
    durationMs: 12 * 60 * 1000,
    isFreePlay: true,
    lastWarningSec: Number.POSITIVE_INFINITY,
    startRemainingMs: 12 * 60 * 1000
  }
}

export function getTimerSnapshot(
  timer: VisualTimerState,
  nowPerfMs = performance.now()
): TimerSnapshot {
  if (timer.isFreePlay) {
    return {
      isFreePlay: true,
      phase: 'calm',
      progress: 1,
      remainingMs: timer.durationMs,
      sunsetAlpha: 0,
      urgency: 0
    }
  }
  const elapsedMs = Math.max(0, nowPerfMs - timer.anchorPerfMs)
  const remainingMs = Math.max(0, timer.startRemainingMs - elapsedMs)
  const progress = Math.max(0, Math.min(1, remainingMs / timer.durationMs))

  if (remainingMs <= 0) {
    return {
      isFreePlay: false,
      phase: 'ended',
      progress: 0,
      remainingMs: 0,
      sunsetAlpha: 0.42,
      urgency: 1
    }
  }

  if (remainingMs <= URGENT_THRESHOLD_MS) {
    const urgency = 1 - remainingMs / URGENT_THRESHOLD_MS
    return {
      isFreePlay: false,
      phase: 'urgent',
      progress,
      remainingMs,
      sunsetAlpha: 0.08 + urgency * 0.3,
      urgency
    }
  }

  if (remainingMs <= WARM_THRESHOLD_MS || progress < WARM_THRESHOLD_RATIO) {
    const warmRatio =
      remainingMs <= WARM_THRESHOLD_MS
        ? 1 - (remainingMs - URGENT_THRESHOLD_MS) / (WARM_THRESHOLD_MS - URGENT_THRESHOLD_MS)
        : 0.25
    return {
      isFreePlay: false,
      phase: 'warm',
      progress,
      remainingMs,
      sunsetAlpha: Math.max(0, Math.min(0.08, warmRatio * 0.08)),
      urgency: 0
    }
  }

  return {
    isFreePlay: false,
    phase: 'calm',
    progress,
    remainingMs,
    sunsetAlpha: 0,
    urgency: 0
  }
}

export type TimerHud = {
  show: () => void
  hide: () => void
  update: (timer: VisualTimerState, snapshot: TimerSnapshot) => void
}

export function createTimerHud(container: HTMLElement): TimerHud {
  container.innerHTML = ''
  container.setAttribute('role', 'progressbar')
  container.setAttribute('aria-label', FR.arcade.timerLabel)
  container.setAttribute('aria-valuemin', '0')
  container.setAttribute('aria-valuemax', '100')
  container.setAttribute('aria-valuenow', '100')

  const track = document.createElement('div')
  track.className = 'timer-track'

  const fill = document.createElement('div')
  fill.className = 'timer-fill'

  const sun = document.createElement('div')
  sun.className = 'timer-sun'
  sun.setAttribute('aria-hidden', 'true')
  sun.innerHTML = createSunSvg()

  track.append(fill)
  container.append(track, sun)

  return {
    hide() {
      container.hidden = true
      container.classList.remove('is-warm', 'is-urgent', 'is-ended', 'is-free-play')
    },
    show() {
      container.hidden = false
    },
    update(timer, snapshot) {
      const percent = Math.round(snapshot.progress * 100)
      container.setAttribute('aria-valuenow', String(percent))
      fill.style.width = `${String(Math.max(0, snapshot.progress * 100))}%`
      sun.style.left = `${String(Math.max(4, Math.min(96, snapshot.progress * 100)))}%`
      container.style.setProperty('--timer-urgency', snapshot.urgency.toFixed(3))

      container.classList.toggle('is-free-play', snapshot.isFreePlay)
      container.classList.toggle('is-warm', snapshot.phase === 'warm')
      container.classList.toggle('is-urgent', snapshot.phase === 'urgent')
      container.classList.toggle('is-ended', snapshot.phase === 'ended')

      if (snapshot.phase === 'urgent') {
        const wholeSec = Math.ceil(snapshot.remainingMs / 1000)
        for (const mark of WARNING_MARKS_SEC) {
          if (wholeSec <= mark && timer.lastWarningSec > mark) {
            timer.lastWarningSec = mark
            playSound('timerWarn')
            break
          }
        }
      }
    }
  }
}

function createSunSvg(): string {
  return [
    '<svg viewBox="0 0 48 48" width="38" height="38" aria-hidden="true">',
    '<g stroke="#221f1a" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">',
    '<circle cx="24" cy="24" r="12" fill="#ffd43b" />',
    '<path d="M24 4v5M24 39v5M4 24h5M39 24h5M10 10l3.5 3.5M34.5 34.5L38 38M38 10l-3.5 3.5M13.5 34.5L10 38" />',
    '<circle cx="20" cy="22" r="1.8" fill="#221f1a" stroke="none" />',
    '<circle cx="28" cy="22" r="1.8" fill="#221f1a" stroke="none" />',
    '<path d="M19 27q5 4 10 0" fill="none" stroke-width="2.4" />',
    '</g></svg>'
  ].join('')
}
