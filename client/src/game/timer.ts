// Server-driven visual arcade timer anchored to performance.now() so local clock edits cannot cheat.
import { FR } from '@gaspacho/shared'
import rough from 'roughjs'

import { playSound } from './audio.ts'
import { GASPACHO_ROUGH_OPTIONS, roughOpts } from './rough-style.ts'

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
  sun.append(createRoughSunSvg())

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

function createRoughSunSvg(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 48 48')
  svg.setAttribute('width', '42')
  svg.setAttribute('height', '42')
  svg.setAttribute('aria-hidden', 'true')

  const rs = rough.svg(svg)
  const opts = roughOpts('#ffd43b', {
    hachureGap: 2.8,
    roughness: Math.min(1.1, GASPACHO_ROUGH_OPTIONS.roughness ?? 1.3),
    strokeWidth: 2.2
  })
  svg.append(rs.circle(24, 24, 24, opts))

  const rayOpts = roughOpts(undefined, { roughness: 1, strokeWidth: 2.2 })
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI * 2) / 8
    svg.append(
      rs.line(
        24 + Math.cos(a) * 15,
        24 + Math.sin(a) * 15,
        24 + Math.cos(a) * 20,
        24 + Math.sin(a) * 20,
        rayOpts
      )
    )
  }

  for (const cx of [20, 28]) {
    const eye = document.createElementNS(ns, 'circle')
    eye.setAttribute('cx', String(cx))
    eye.setAttribute('cy', '22')
    eye.setAttribute('r', '2')
    eye.setAttribute('fill', '#2b292d')
    svg.append(eye)
  }

  const smile = document.createElementNS(ns, 'path')
  smile.setAttribute('d', 'M19 27q5 4 10 0')
  smile.setAttribute('fill', 'none')
  smile.setAttribute('stroke', '#2b292d')
  smile.setAttribute('stroke-width', '2.3')
  smile.setAttribute('stroke-linecap', 'round')
  svg.append(smile)

  return svg
}
