// Dedicated teaser page (/splash/) showcasing Gaspard's colored wooden-letter splash animations.
import { type Asset, FR, partitionAssetCatalog } from '@gaspacho/shared'

import { fetchAssets } from '../api/client.ts'
import { isMuted, toggleMuted, unlockAudio } from '../game/audio.ts'
import { createGameRenderer } from '../game/renderer.ts'
import { createGameSimulation } from '../game/simulation.ts'
import {
  createSplashScene,
  drawSplashScene,
  preloadBuiltinLetterImages,
  resizeSplashScene,
  type SplashMode,
  type SplashScene,
  stepSplashScene,
  tapSplashAt
} from '../game/splash.ts'
import { createSpriteCache, updateSpriteCacheAssets } from '../game/sprites.ts'
import { setIconLabel } from '../hand-drawn.ts'
import './splash-page.css'

const canvasEl = document.querySelector<HTMLCanvasElement>('#splash-canvas')
const controlsEl = document.querySelector<HTMLElement>('#splash-controls')

if (canvasEl && controlsEl) {
  document.title = FR.arcade.teaserTitle
  bootTeaserPage(canvasEl, controlsEl)
}

function bootTeaserPage(canvas: HTMLCanvasElement, controlsHost: HTMLElement): void {
  const ctx = canvas.getContext('2d')
  const sprites = createSpriteCache([], () => {
    // Static letters fall back cleanly inside splash.ts if an image fails to load.
  })

  const backdropSim = createGameSimulation({
    assets: [],
    catalog: partitionAssetCatalog([]),
    heroAssetId: null,
    heroFallbackKey: 'patate',
    worldSeed: 2026
  })

  const renderer = createGameRenderer(canvas, sprites)

  let loadedAssets: Asset[] = []
  let mode: Extract<SplashMode, 'closing' | 'opening-boot'> = 'opening-boot'
  let scene: SplashScene | null = null

  const getViewport = (): { viewW: number; viewH: number } => ({
    viewH: Math.max(240, window.innerHeight),
    viewW: Math.max(320, window.innerWidth)
  })

  const launchScene = (nextMode: Extract<SplashMode, 'closing' | 'opening-boot'>): void => {
    mode = nextMode
    const { viewH, viewW } = getViewport()
    scene = createSplashScene({
      assets: loadedAssets,
      autoFinish: false,
      hero: null,
      mode: nextMode,
      viewH,
      viewW
    })
    syncButtons()
  }

  // Build simple tactile controls at bottom of teaser screen.
  const hint = document.createElement('p')
  hint.className = 'splash-teaser-hint'
  hint.textContent = FR.arcade.teaserSubtitle

  const bar = document.createElement('div')
  bar.className = 'splash-bar'

  const replayBtn = document.createElement('button')
  replayBtn.type = 'button'
  replayBtn.className = 'splash-btn splash-btn-gold'
  setIconLabel(replayBtn, 'replay', FR.arcade.teaserReplay)
  replayBtn.addEventListener('click', () => {
    unlockAudio()
    launchScene(mode)
  })

  const modeBtn = document.createElement('button')
  modeBtn.type = 'button'
  modeBtn.className = 'splash-btn'
  modeBtn.addEventListener('click', () => {
    unlockAudio()
    launchScene(mode === 'opening-boot' ? 'closing' : 'opening-boot')
  })

  const soundBtn = document.createElement('button')
  soundBtn.type = 'button'
  soundBtn.className = 'splash-btn'
  soundBtn.addEventListener('click', () => {
    toggleMuted()
    syncButtons()
  })

  const syncButtons = (): void => {
    if (mode === 'opening-boot') setIconLabel(modeBtn, 'moon', FR.arcade.teaserClosingMode)
    else setIconLabel(modeBtn, 'sun', FR.arcade.teaserOpeningMode)
    const muted = isMuted()
    if (muted) setIconLabel(soundBtn, 'soundOff', FR.arcade.soundMuted)
    else setIconLabel(soundBtn, 'soundOn', FR.arcade.soundToggle)
    soundBtn.setAttribute('aria-pressed', String(!muted))
  }

  bar.append(replayBtn, modeBtn, soundBtn)
  controlsHost.append(hint, bar)
  syncButtons()

  // Tapping any wooden letter makes it doink, spin, and puff rainbows/stars!
  canvas.addEventListener('pointerdown', (event) => {
    unlockAudio()
    if (!scene) return
    const rect = canvas.getBoundingClientRect()
    tapSplashAt(scene, event.clientX - rect.left, event.clientY - rect.top)
  })

  window.addEventListener('keydown', (event) => {
    unlockAudio()
    if (event.code === 'Space' || event.code === 'Enter') {
      event.preventDefault()
      launchScene(mode)
    }
  })

  window.addEventListener('resize', () => {
    renderer.resize()
    if (scene) {
      const { viewH, viewW } = getViewport()
      resizeSplashScene(scene, viewW, viewH)
    }
  })

  let lastFrameMs = performance.now()
  function loop(nowMs: number): void {
    const rawDtSec = (nowMs - lastFrameMs) / 1000
    lastFrameMs = nowMs

    backdropSim.elapsedSec += Math.min(0.05, Math.max(0, rawDtSec))
    backdropSim.cameraX = 512 + Math.sin(backdropSim.elapsedSec * 0.12) * 180
    backdropSim.cameraY = 512 + Math.cos(backdropSim.elapsedSec * 0.1) * 110
    renderer.render(backdropSim, 0, false)

    if (scene && ctx) {
      stepSplashScene(scene, rawDtSec)
      drawSplashScene(ctx, scene, sprites)
    }

    window.requestAnimationFrame(loop)
  }

  // Preload Gaspard's 10 wooden letters + custom splash tomato / letter assets before dropping in!
  const loadAssetsPromise = fetchAssets().then((res) => {
    if (res.ok) {
      loadedAssets = res.value.assets
      updateSpriteCacheAssets(sprites, loadedAssets)
    }
  })

  void Promise.race([
    Promise.all([preloadBuiltinLetterImages(), loadAssetsPromise]),
    new Promise<void>((resolve) => {
      window.setTimeout(resolve, 900)
    })
  ]).then(() => {
    launchScene('opening-boot')
  })

  window.requestAnimationFrame(loop)
}
