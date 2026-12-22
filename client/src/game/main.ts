// Entry point for the arcade sandbox client (/, Track F).
import { type Asset, partitionAssetCatalog } from '@gaspacho/shared'

import './game.css'
import { type ArcadeLaunchPayload, createArcadeUi } from './arcade-ui.ts'
import { unlockAudio } from './audio.ts'
import { triggerChaos } from './chaos.ts'
import { createGameRenderer } from './renderer.ts'
import {
  createGameSimulation,
  createInputState,
  type GameSimulation,
  stepSimulation,
  triggerFinale
} from './simulation.ts'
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
  let isPlaying = false
  let finaleTriggered = false
  let farewellShown = false

  const input = createInputState()
  const timerHud = createTimerHud(timerContainer)

  const sprites = createSpriteCache(loadedAssets, (assetId, url) => {
    if (activeSim) {
      triggerChaos(activeSim.chaos, activeSim.player.x, activeSim.player.y, `sprite:${assetId}`)
    } else {
      console.warn('[gaspacho:sprite] Failed to load', { assetId, url })
    }
  })

  // Render a lively paper world behind the arcade start screen right away.
  let backdropSim = createGameSimulation({
    assets: loadedAssets,
    catalog: partitionAssetCatalog(loadedAssets),
    heroAssetId: null,
    heroFallbackKey: 'patate',
    worldSeed: 1337
  })

  const renderer = createGameRenderer(canvas, sprites)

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
      launchSession(payload)
    },
    onReturnToArcade: () => {
      returnToArcade()
    }
  })

  function launchSession(payload: ArcadeLaunchPayload): void {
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

    activeTimer =
      payload.isFreePlay || !payload.session
        ? createFreePlayTimer()
        : createVisualTimer(payload.session)

    timerHud.show()
    arcadeUi.hide()
  }

  function returnToArcade(): void {
    isPlaying = false
    activeSim = null
    activeTimer = null
    activeHero = null
    finaleTriggered = false
    farewellShown = false
    input.heldCodes.clear()
    timerHud.hide()
    void arcadeUi.openHome()
  }

  // Unlock Web Audio cleanly on any first user gesture.
  window.addEventListener('pointerdown', unlockAudio, { passive: true })
  window.addEventListener('resize', () => {
    renderer.resize()
  })

  // Physical event.code bindings support French AZERTY (ZQSD) and QWERTY (WASD) natively.
  window.addEventListener('keydown', (event) => {
    unlockAudio()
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
        triggerFinale(activeSim)
      }

      stepSimulation(activeSim, input, rawDtSec)
      renderer.render(activeSim, snapshot.sunsetAlpha, !finaleTriggered)

      if (finaleTriggered && activeSim.finaleElapsedSec >= 2.6 && !farewellShown && activeHero) {
        farewellShown = true
        timerHud.hide()
        arcadeUi.showFarewell(activeHero, sprites)
      }
    } else {
      // Gentle living world drift behind the arcade overlay.
      backdropSim.elapsedSec += Math.min(0.05, Math.max(0, rawDtSec))
      backdropSim.cameraX = 512 + Math.sin(backdropSim.elapsedSec * 0.14) * 180
      backdropSim.cameraY = 512 + Math.cos(backdropSim.elapsedSec * 0.11) * 110
      renderer.render(backdropSim, 0, false)
    }

    window.requestAnimationFrame(loop)
  }

  void arcadeUi.openHome()
  window.requestAnimationFrame(loop)
}
