// Entry point for the arcade sandbox client (/, opening & closing wooden-letter splashes).
import {
  type Asset,
  partitionAssetCatalog,
  SESSION_STATS_COUNT_DELTA_MAX,
  SESSION_STATS_FLUSH_INTERVAL_MS,
  SESSION_STATS_TIME_DELTA_MS_MAX,
  type SessionStatsDelta
} from '@gaspacho/shared'

import { reportSessionStats } from '../api/client.ts'
import './game.css'
import { type ArcadeLaunchPayload, createArcadeUi } from './arcade-ui.ts'
import { unlockAudio } from './audio.ts'
import { triggerChaos } from './chaos.ts'
import { createMusicController } from './music.ts'
import { createGameRenderer } from './renderer.ts'
import {
  clampPointerToCircle,
  createGameSimulation,
  createInputState,
  type GameSimulation,
  stepSimulation,
  triggerFinale
} from './simulation.ts'
import {
  createSplashScene,
  drawSplashScene,
  preloadBuiltinLetterImages,
  resizeSplashScene,
  type SplashScene,
  stepSplashScene,
  tapSplashAt
} from './splash.ts'
import {
  createSpriteCache,
  getHeroOptions,
  type HeroOption,
  updateSpriteCacheAssets
} from './sprites.ts'
import {
  createFreePlayTimer,
  createTimerHud,
  createVisualTimer,
  getTimerSnapshot,
  type VisualTimerState
} from './timer.ts'

const POINTER_LOCK_SENSITIVITY = 0.55

const MOVEMENT_CODES = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD'
])

const canvasElement = document.querySelector<HTMLCanvasElement>('#game-canvas')
const overlayElement = document.querySelector<HTMLElement>('#arcade-overlay')
const timerElement = document.querySelector<HTMLElement>('#timer-hud')

if (canvasElement && overlayElement && timerElement) {
  bootArcade(canvasElement, overlayElement, timerElement)
}

function bootArcade(
  canvas: HTMLCanvasElement,
  overlay: HTMLElement,
  timerContainer: HTMLElement
): void {
  let loadedAssets: Asset[] = []
  let activeSim: GameSimulation | null = null
  let activeTimer: VisualTimerState | null = null
  let activeHero: HeroOption | null = null
  let activeSplash: SplashScene | null = null
  let pendingLaunchPayload: ArcadeLaunchPayload | null = null
  let isPlaying = false
  let finaleTriggered = false
  let farewellShown = false
  let activeSessionMeta: { sessionId: string; playerId: string; heroName: string } | null = null
  let lastReportedStats = {
    boonsCollected: 0,
    bossKilled: 0,
    chaosTriggered: 0,
    crystalsCollected: 0,
    enemiesKilled: 0,
    foodEaten: 0,
    geodeTimeMs: 0,
    mountsRidden: 0,
    playTimeMs: 0,
    randomEventsSeen: 0,
    weaponsPicked: 0,
    weatherEventsSeen: 0
  }
  let heroNameReported = false
  let lastStatsFlushMs = 0
  let statsFlushInFlight = false

  function resetReportedStats(): void {
    lastReportedStats = {
      boonsCollected: 0,
      bossKilled: 0,
      chaosTriggered: 0,
      crystalsCollected: 0,
      enemiesKilled: 0,
      foodEaten: 0,
      geodeTimeMs: 0,
      mountsRidden: 0,
      playTimeMs: 0,
      randomEventsSeen: 0,
      weaponsPicked: 0,
      weatherEventsSeen: 0
    }
    heroNameReported = false
    lastStatsFlushMs = performance.now()
    statsFlushInFlight = false
  }

  function flushSessionStats(options?: { ended?: boolean; keepalive?: boolean }): void {
    if (!activeSim || !activeSessionMeta) return
    const keepalive = options?.keepalive ?? false
    const ended = options?.ended ?? false
    if (statsFlushInFlight && !keepalive && !ended) return

    const sim = activeSim
    const current = {
      boonsCollected: sim.stats.boonsCollected,
      bossKilled: sim.stats.bossKilled,
      chaosTriggered: sim.chaos.totalTriggered,
      crystalsCollected: sim.stats.crystalsCollected,
      enemiesKilled: sim.stats.enemiesKilled,
      foodEaten: sim.stats.foodEaten,
      geodeTimeMs: Math.floor(sim.stats.geodeTimeSec * 1000),
      mountsRidden: sim.stats.mountsRidden,
      playTimeMs: Math.floor(sim.stats.playTimeSec * 1000),
      randomEventsSeen: sim.stats.randomEventsSeen,
      weaponsPicked: sim.stats.weaponsPicked,
      weatherEventsSeen: sim.stats.weatherEventsSeen
    }

    const rawPlayDelta = Math.max(0, current.playTimeMs - lastReportedStats.playTimeMs)
    const playTimeMsDelta = Math.min(SESSION_STATS_TIME_DELTA_MS_MAX, rawPlayDelta)
    const rawGeodeDelta = Math.max(0, current.geodeTimeMs - lastReportedStats.geodeTimeMs)
    const geodeTimeMsDelta = Math.min(playTimeMsDelta, rawGeodeDelta)

    const delta: SessionStatsDelta = {
      boonsCollectedDelta: Math.min(
        10,
        Math.max(0, current.boonsCollected - lastReportedStats.boonsCollected)
      ),
      bossKilledDelta: Math.min(10, Math.max(0, current.bossKilled - lastReportedStats.bossKilled)),
      chaosTriggeredDelta: Math.min(
        SESSION_STATS_COUNT_DELTA_MAX,
        Math.max(0, current.chaosTriggered - lastReportedStats.chaosTriggered)
      ),
      crystalsCollectedDelta: Math.min(
        10,
        Math.max(0, current.crystalsCollected - lastReportedStats.crystalsCollected)
      ),
      ended: ended ? true : undefined,
      enemiesKilledDelta: Math.min(
        SESSION_STATS_COUNT_DELTA_MAX,
        Math.max(0, current.enemiesKilled - lastReportedStats.enemiesKilled)
      ),
      foodEatenDelta: Math.min(
        SESSION_STATS_COUNT_DELTA_MAX,
        Math.max(0, current.foodEaten - lastReportedStats.foodEaten)
      ),
      geodeTimeMsDelta,
      heroName:
        !heroNameReported && activeSessionMeta.heroName ? activeSessionMeta.heroName : undefined,
      mountsRiddenDelta: Math.min(
        SESSION_STATS_COUNT_DELTA_MAX,
        Math.max(0, current.mountsRidden - lastReportedStats.mountsRidden)
      ),
      playTimeMsDelta,
      playerId: activeSessionMeta.playerId,
      randomEventsSeenDelta: Math.min(
        50,
        Math.max(0, current.randomEventsSeen - lastReportedStats.randomEventsSeen)
      ),
      weaponsPickedDelta: Math.min(
        SESSION_STATS_COUNT_DELTA_MAX,
        Math.max(0, current.weaponsPicked - lastReportedStats.weaponsPicked)
      ),
      weatherEventsSeenDelta: Math.min(
        50,
        Math.max(0, current.weatherEventsSeen - lastReportedStats.weatherEventsSeen)
      )
    }

    const hasChange =
      delta.playTimeMsDelta > 0 ||
      delta.geodeTimeMsDelta > 0 ||
      delta.enemiesKilledDelta > 0 ||
      delta.bossKilledDelta > 0 ||
      delta.foodEatenDelta > 0 ||
      delta.randomEventsSeenDelta > 0 ||
      delta.weatherEventsSeenDelta > 0 ||
      delta.boonsCollectedDelta > 0 ||
      delta.crystalsCollectedDelta > 0 ||
      delta.weaponsPickedDelta > 0 ||
      delta.mountsRiddenDelta > 0 ||
      delta.chaosTriggeredDelta > 0 ||
      delta.heroName !== undefined ||
      delta.ended === true

    if (!hasChange) return

    const prevReported = { ...lastReportedStats }
    const prevHeroReported = heroNameReported
    lastReportedStats = {
      boonsCollected: lastReportedStats.boonsCollected + delta.boonsCollectedDelta,
      bossKilled: lastReportedStats.bossKilled + delta.bossKilledDelta,
      chaosTriggered: lastReportedStats.chaosTriggered + delta.chaosTriggeredDelta,
      crystalsCollected: lastReportedStats.crystalsCollected + delta.crystalsCollectedDelta,
      enemiesKilled: lastReportedStats.enemiesKilled + delta.enemiesKilledDelta,
      foodEaten: lastReportedStats.foodEaten + delta.foodEatenDelta,
      geodeTimeMs: lastReportedStats.geodeTimeMs + delta.geodeTimeMsDelta,
      mountsRidden: lastReportedStats.mountsRidden + delta.mountsRiddenDelta,
      playTimeMs: lastReportedStats.playTimeMs + delta.playTimeMsDelta,
      randomEventsSeen: lastReportedStats.randomEventsSeen + delta.randomEventsSeenDelta,
      weaponsPicked: lastReportedStats.weaponsPicked + delta.weaponsPickedDelta,
      weatherEventsSeen: lastReportedStats.weatherEventsSeen + delta.weatherEventsSeenDelta
    }
    if (delta.heroName !== undefined) {
      heroNameReported = true
    }
    lastStatsFlushMs = performance.now()

    const sessionId = activeSessionMeta.sessionId
    statsFlushInFlight = true
    void reportSessionStats(sessionId, delta, { keepalive }).then((result) => {
      statsFlushInFlight = false
      // If a normal periodic flush failed while still on the same session, roll back so the next
      // flush retries without losing counts.
      if (!result.ok && !keepalive && activeSessionMeta?.sessionId === sessionId) {
        lastReportedStats = prevReported
        heroNameReported = prevHeroReported
      }
    })
  }

  const ctx = canvas.getContext('2d')
  const input = createInputState()
  const music = createMusicController()
  const timerHud = createTimerHud(timerContainer)
  timerHud.hide()

  const sprites = createSpriteCache(loadedAssets, (assetId, url) => {
    if (activeSim) {
      triggerChaos(activeSim.chaos, activeSim.player.x, activeSim.player.y, `sprite:${assetId}`)
    } else {
      console.warn('[gaspacho:sprite] Failed to load', { assetId, url })
    }
  })

  // Render a lively paper world behind the arcade start screen and splash curtains.
  let backdropSim = createGameSimulation({
    assets: loadedAssets,
    catalog: partitionAssetCatalog(loadedAssets),
    heroAssetId: null,
    heroFallbackKey: 'patate',
    worldSeed: 1337
  })

  const renderer = createGameRenderer(canvas, sprites)

  const getViewportSize = (): { viewW: number; viewH: number } => ({
    viewH: Math.max(240, window.innerHeight),
    viewW: Math.max(320, window.innerWidth)
  })

  function startOpeningSplash(
    mode: 'opening-boot' | 'opening-launch',
    hero: HeroOption | null
  ): void {
    const { viewH, viewW } = getViewportSize()
    activeSplash = createSplashScene({
      assets: loadedAssets,
      hero,
      mode,
      viewH,
      viewW
    })
  }

  function finishOpeningSplash(): void {
    const finishedMode = activeSplash?.mode
    activeSplash = null

    if (finishedMode === 'opening-boot') {
      arcadeUi.reveal()
      return
    }

    if (finishedMode === 'opening-launch' && pendingLaunchPayload) {
      const payload = pendingLaunchPayload
      pendingLaunchPayload = null
      beginActivePlay(payload)
    }
  }

  function requestCursorCapture(): void {
    if (document.pointerLockElement === canvas) return
    try {
      const maybePromise: unknown = canvas.requestPointerLock()
      if (maybePromise instanceof Promise) {
        void maybePromise.catch(() => undefined)
      }
    } catch {
      // Browsers without Pointer Lock or non-gesture calls fall back cleanly to normal pointer steering.
    }
  }

  function releaseCursorCapture(): void {
    if (document.pointerLockElement === canvas) {
      try {
        document.exitPointerLock()
      } catch {
        // Ignore browser exit errors.
      }
    }
  }

  function beginActivePlay(payload: ArcadeLaunchPayload): void {
    isPlaying = true
    finaleTriggered = false
    farewellShown = false
    activeHero = payload.hero
    input.heldCodes.clear()
    input.pointerActive = false
    input.pointerAnchorAngle = null
    input.pointerIdleSec = 0
    input.pointerOffsetX = 0
    input.pointerOffsetY = 0
    input.swingQueued = false
    input.swapQueued = false
    input.honkQueued = false
    input.chaosQueued = false

    const { viewH, viewW } = getViewportSize()
    const worldSeed = payload.session?.worldSeed ?? Math.floor(Math.random() * 1_000_000)
    activeSim = createGameSimulation({
      assets: loadedAssets,
      catalog: partitionAssetCatalog(loadedAssets),
      easyMode: payload.player?.easyMode ?? false,
      heroAssetId: payload.hero.assetId,
      heroFallbackKey: payload.hero.fallbackKey,
      viewH,
      viewW,
      worldSeed
    })

    // Start the visual timer right as gameplay begins so the 3-second splash never eats play time.
    activeTimer =
      payload.isFreePlay || !payload.session
        ? createFreePlayTimer()
        : createVisualTimer(payload.session)

    activeSessionMeta =
      !payload.isFreePlay && payload.session
        ? {
            heroName: payload.hero.name,
            playerId: payload.session.playerId,
            sessionId: payload.session.sessionId
          }
        : null
    resetReportedStats()

    timerHud.show()
    arcadeUi.hide()
    music.setMode('world')
  }

  function returnToArcade(): void {
    flushSessionStats({ keepalive: true })
    releaseCursorCapture()
    isPlaying = false
    activeSim = null
    activeTimer = null
    activeHero = null
    activeSessionMeta = null
    activeSplash = null
    pendingLaunchPayload = null
    finaleTriggered = false
    farewellShown = false
    input.heldCodes.clear()
    input.pointerActive = false
    input.pointerLocked = false
    timerHud.hide()
    music.setMode('silent')
    void arcadeUi.openHome()
  }

  const arcadeUi = createArcadeUi({
    container: overlay,
    getHeroOptions: () => getHeroOptions(partitionAssetCatalog(loadedAssets), sprites),
    getSprites: () => sprites,
    onAssetsLoaded: (assets) => {
      loadedAssets = assets
      updateSpriteCacheAssets(sprites, assets)
      if (!isPlaying) {
        backdropSim = createGameSimulation({
          assets: loadedAssets,
          catalog: partitionAssetCatalog(loadedAssets),
          heroAssetId: null,
          heroFallbackKey: 'patate',
          worldSeed: 1337
        })
      }
    },
    onLaunchGame: (payload) => {
      // Play the GASPARD -> GASPACHO splash curtain starring Gaspard's chosen hero!
      pendingLaunchPayload = payload
      arcadeUi.hide()
      timerHud.hide()
      startOpeningSplash('opening-launch', payload.hero)
    },
    onReturnToArcade: () => {
      returnToArcade()
    }
  })

  const updatePointerFromEvent = (event: PointerEvent): void => {
    const rect = canvas.getBoundingClientRect()
    input.pointerOffsetX = event.clientX - rect.left - rect.width / 2
    input.pointerOffsetY = event.clientY - rect.top - rect.height / 2
    input.pointerActive = true
  }

  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === canvas
    input.pointerLocked = locked
    input.pointerIdleSec = 0
    input.pointerAnchorAngle = null
    if (locked) {
      // Center virtual cursor inside the hero deadzone when entering capture so there is no sudden lunge.
      input.pointerOffsetX = 0
      input.pointerOffsetY = 0
      input.pointerActive = true
    } else {
      input.pointerActive = false
    }
  })

  // Unlock Web Audio cleanly on any first user gesture, handle splash taps, and click-to-swing.
  window.addEventListener(
    'pointerdown',
    (event) => {
      unlockAudio()
      music.unlock()
      if (activeSplash) {
        const rect = canvas.getBoundingClientRect()
        const x = event.clientX - rect.left
        const y = event.clientY - rect.top
        const hitLetter = tapSplashAt(activeSplash, x, y)
        // Tapping empty space during an opening splash skips right ahead; letters just boing!
        if (!hitLetter && activeSplash.mode !== 'closing' && activeSplash.elapsedSec > 0.25) {
          finishOpeningSplash()
        }
        return
      }
      if (!isPlaying || finaleTriggered || event.target !== canvas) return
      const inCave = activeSim?.story.location === 'cave'
      if (event.pointerType !== 'touch') {
        if (!inCave && !input.pointerLocked) {
          updatePointerFromEvent(event)
          requestCursorCapture()
        }
        if (event.button === 0) {
          input.swingQueued = true
        }
      } else if (!inCave) {
        updatePointerFromEvent(event)
      }
    },
    { passive: true }
  )

  window.addEventListener(
    'pointermove',
    (event) => {
      if (!isPlaying || activeSplash || finaleTriggered) return
      if (input.pointerLocked) {
        const clamped = clampPointerToCircle(
          input.pointerOffsetX + event.movementX * POINTER_LOCK_SENSITIVITY,
          input.pointerOffsetY + event.movementY * POINTER_LOCK_SENSITIVITY
        )
        input.pointerOffsetX = clamped.x
        input.pointerOffsetY = clamped.y
        input.pointerActive = true
        return
      }
      // On touchscreens, only steer while a finger is actively pressed.
      if (event.pointerType === 'touch' && event.buttons === 0) return
      updatePointerFromEvent(event)
    },
    { passive: true }
  )

  window.addEventListener(
    'pointerup',
    (event) => {
      if (event.pointerType === 'touch') {
        input.pointerActive = false
      }
    },
    { passive: true }
  )

  document.documentElement.addEventListener('pointerleave', () => {
    input.pointerActive = false
  })

  window.addEventListener('blur', () => {
    input.heldCodes.clear()
    input.pointerActive = false
  })

  window.addEventListener('resize', () => {
    renderer.resize()
    const { viewH, viewW } = getViewportSize()
    if (activeSim) {
      activeSim.viewW = viewW
      activeSim.viewH = viewH
    }
    if (activeSplash) {
      resizeSplashScene(activeSplash, viewW, viewH)
    }
  })

  // Physical event.code bindings support French AZERTY (ZQSD) and QWERTY (WASD) natively.
  window.addEventListener('keydown', (event) => {
    unlockAudio()
    music.unlock()

    if (activeSplash && activeSplash.mode !== 'closing') {
      if (event.code === 'Space' || event.code === 'Enter' || event.code === 'Escape') {
        event.preventDefault()
        finishOpeningSplash()
      }
      return
    }

    if (!isPlaying) return

    if (MOVEMENT_CODES.has(event.code) || event.code === 'Space' || event.code === 'Enter') {
      event.preventDefault()
    }

    if (MOVEMENT_CODES.has(event.code)) {
      input.pointerActive = false
    }

    input.heldCodes.add(event.code)

    if (!event.repeat) {
      if (event.code === 'Space' || event.code === 'Enter') {
        input.swingQueued = true
      } else if (
        event.code === 'KeyE' ||
        event.code === 'ShiftLeft' ||
        event.code === 'ShiftRight'
      ) {
        input.swapQueued = true
      } else if (event.code === 'KeyF') {
        input.honkQueued = true
      } else if (event.code === 'KeyC') {
        input.chaosQueued = true
      }
    }
  })

  window.addEventListener('keyup', (event) => {
    input.heldCodes.delete(event.code)
  })

  // Clear held keys on tab switch so the hero never keeps walking unattended.
  document.addEventListener('visibilitychange', () => {
    music.setHidden(document.hidden)
    if (document.hidden) {
      input.heldCodes.clear()
      input.pointerActive = false
      flushSessionStats({ keepalive: true })
    }
  })

  window.addEventListener('pagehide', () => {
    flushSessionStats({ keepalive: true })
  })

  let lastFrameMs = performance.now()
  function loop(nowMs: number): void {
    const rawDtSec = (nowMs - lastFrameMs) / 1000
    lastFrameMs = nowMs

    if (isPlaying && activeSim && activeTimer) {
      const snapshot = getTimerSnapshot(activeTimer, nowMs)
      timerHud.update(activeTimer, snapshot)

      if (snapshot.phase === 'ended' && !finaleTriggered) {
        finaleTriggered = true
        releaseCursorCapture()
        music.setMode('silent')
        triggerFinale(activeSim)
        flushSessionStats({ ended: true, keepalive: true })
      }

      stepSimulation(activeSim, input, rawDtSec)
      if (activeSim.story.location === 'cave' && input.pointerLocked) {
        releaseCursorCapture()
      }
      if (!finaleTriggered && nowMs - lastStatsFlushMs >= SESSION_STATS_FLUSH_INTERVAL_MS) {
        flushSessionStats()
      }
      if (!finaleTriggered) {
        music.setMode(
          activeSim.story.location === 'cave'
            ? 'cave'
            : activeSim.story.pedestal.bossActive
              ? 'boss'
              : 'world'
        )
      }
      renderer.render(activeSim, snapshot.sunsetAlpha, !finaleTriggered)

      if (finaleTriggered && activeSim.finaleElapsedSec >= 2.2 && !farewellShown && activeHero) {
        farewellShown = true
        timerHud.hide()
        const { viewH, viewW } = getViewportSize()
        activeSplash = createSplashScene({
          assets: loadedAssets,
          hero: activeHero,
          mode: 'closing',
          viewH,
          viewW
        })
        arcadeUi.showFarewell(activeHero, sprites)
      }

      if (activeSplash && ctx) {
        stepSplashScene(activeSplash, rawDtSec)
        drawSplashScene(ctx, activeSplash, sprites)
      }
    } else {
      // Gentle living world drift behind the opening splash and arcade overlay.
      backdropSim.elapsedSec += Math.min(0.05, Math.max(0, rawDtSec))
      backdropSim.cameraX = 512 + Math.sin(backdropSim.elapsedSec * 0.14) * 180
      backdropSim.cameraY = 512 + Math.cos(backdropSim.elapsedSec * 0.11) * 110
      renderer.render(backdropSim, 0, false)

      if (activeSplash && ctx) {
        stepSplashScene(activeSplash, rawDtSec)
        drawSplashScene(ctx, activeSplash, sprites)
        if (activeSplash.finished && activeSplash.mode !== 'closing') {
          finishOpeningSplash()
        }
      }
    }

    music.update(rawDtSec)
    window.requestAnimationFrame(loop)
  }

  // Preload Gaspard's static wooden letters + DB assets (capped at 600ms) before dropping the boot splash!
  overlay.hidden = true
  void Promise.race([
    Promise.all([arcadeUi.openHome({ keepHidden: true }), preloadBuiltinLetterImages()]),
    new Promise<void>((resolve) => {
      window.setTimeout(resolve, 600)
    })
  ]).then(() => {
    startOpeningSplash('opening-boot', null)
  })

  window.requestAnimationFrame(loop)
}
