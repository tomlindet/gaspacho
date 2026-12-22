// Entry point for the arcade sandbox client (/, opening & closing wooden-letter splashes).
import { type Asset, partitionAssetCatalog } from '@gaspacho/shared'

import './game.css'
import { type ArcadeLaunchPayload, createArcadeUi } from './arcade-ui.ts'
import { unlockAudio } from './audio.ts'
import { triggerChaos } from './chaos.ts'
import { createMusicController } from './music.ts'
import { createGameRenderer } from './renderer.ts'
import {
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

  function beginActivePlay(payload: ArcadeLaunchPayload): void {
    isPlaying = true
    finaleTriggered = false
    farewellShown = false
    activeHero = payload.hero
    input.heldCodes.clear()
    input.swingQueued = false
    input.swapQueued = false
    input.honkQueued = false
    input.chaosQueued = false

    const worldSeed = payload.session?.worldSeed ?? Math.floor(Math.random() * 1_000_000)
    activeSim = createGameSimulation({
      assets: loadedAssets,
      catalog: partitionAssetCatalog(loadedAssets),
      heroAssetId: payload.hero.assetId,
      heroFallbackKey: payload.hero.fallbackKey,
      worldSeed
    })

    // Start the visual timer right as gameplay begins so the 3-second splash never eats play time.
    activeTimer =
      payload.isFreePlay || !payload.session
        ? createFreePlayTimer()
        : createVisualTimer(payload.session)

    timerHud.show()
    arcadeUi.hide()
    music.setMode('world')
  }

  function returnToArcade(): void {
    isPlaying = false
    activeSim = null
    activeTimer = null
    activeHero = null
    activeSplash = null
    pendingLaunchPayload = null
    finaleTriggered = false
    farewellShown = false
    input.heldCodes.clear()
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

  // Unlock Web Audio cleanly on any first user gesture and handle splash taps.
  window.addEventListener(
    'pointerdown',
    (event) => {
      unlockAudio()
      music.unlock()
      if (!activeSplash) return
      const rect = canvas.getBoundingClientRect()
      const x = event.clientX - rect.left
      const y = event.clientY - rect.top
      const hitLetter = tapSplashAt(activeSplash, x, y)
      // Tapping empty space during an opening splash skips right ahead; letters just boing!
      if (!hitLetter && activeSplash.mode !== 'closing' && activeSplash.elapsedSec > 0.25) {
        finishOpeningSplash()
      }
    },
    { passive: true }
  )

  window.addEventListener('resize', () => {
    renderer.resize()
    if (activeSplash) {
      const { viewH, viewW } = getViewportSize()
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
    }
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
        music.setMode('silent')
        triggerFinale(activeSim)
      }

      stepSimulation(activeSim, input, rawDtSec)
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
