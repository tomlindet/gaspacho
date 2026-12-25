// Entry point for the arcade sandbox client (/, opening & closing wooden-letter splashes).
import {
  type ActiveRoomSummary,
  type Asset,
  CHUNK_SIZE_PX,
  FR,
  partitionAssetCatalog,
  PUBLIC_GUEST_SESSION_MINUTES,
  type RemotePlayerState,
  type RoomMode,
  SESSION_STATS_COUNT_DELTA_MAX,
  SESSION_STATS_FLUSH_INTERVAL_MS,
  SESSION_STATS_TIME_DELTA_MS_MAX,
  type SessionStatsDelta
} from '@gaspacho/shared'

import { reportSessionStats } from '../api/client.ts'
import './game.css'
import { type ArcadeLaunchPayload, createArcadeUi } from './arcade-ui.ts'
import { playSound, unlockAudio } from './audio.ts'
import { triggerChaos } from './chaos.ts'
import { createDuelRenderer, hitTestDuelRematchButton } from './duel-renderer.ts'
import {
  addRemoteDuelProjectile,
  applyDuelSnapshot,
  computeDuelArenaZoom,
  createDuelSimulation,
  DUEL_SWING_DURATION_SEC,
  type DuelSimulation,
  getDuelSpawnForSlot,
  isMatchActive,
  stepDuelSimulation
} from './duel-simulation.ts'
import { createMusicController } from './music.ts'
import { createMultiplayerClient, createRoom, type MultiplayerClient } from './net-client.ts'
import { createRemotePlayerStore, type RemotePlayerEntry } from './remote-players.ts'
import { computeWorldZoom, createGameRenderer } from './renderer.ts'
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
  createOvertimeState,
  createTimerHud,
  createVisualTimer,
  getTimerSnapshot,
  stepOvertimeState,
  type VisualTimerState
} from './timer.ts'
import {
  clearCaveDpad,
  computeJoystickVector,
  computeTouchControlsLayout,
  createCaveDpadState,
  createTouchOverlayState,
  hitTestCircle,
  hitTestDpad,
  pressDpadPointer,
  releaseDpadPointer,
  stepCaveDpad
} from './touch-controls.ts'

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
  let activeDuel: DuelSimulation | null = null
  let activeNetClient: MultiplayerClient | null = null
  let netConnectSeq = 0
  let showPlayerBadges = true
  let rematchHovered = false
  let overtime = createOvertimeState()
  let activeTimer: VisualTimerState | null = null
  let activeHero: HeroOption | null = null
  let activeSplash: SplashScene | null = null
  let pendingLaunchPayload: ArcadeLaunchPayload | null = null
  let pendingHostedRoom: { promise: Promise<ActiveRoomSummary | null>; sessionId: string } | null =
    null
  let isPlaying = false
  let finaleTriggered = false
  let farewellShown = false
  const remotePlayers = createRemotePlayerStore()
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
  const duelRenderer = createDuelRenderer(canvas, sprites)

  const hasCoarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
  const touchOverlay = createTouchOverlayState(hasCoarsePointer)
  const caveDpad = createCaveDpadState()
  let joystickPointerId: number | null = null
  let attackPointerId: number | null = null
  let mountPointerId: number | null = null
  let lastLocation: 'cave' | 'world' = 'world'

  const resetTouchInputs = (): void => {
    joystickPointerId = null
    attackPointerId = null
    mountPointerId = null
    touchOverlay.joystickActive = false
    touchOverlay.attackPressed = false
    touchOverlay.mountPressed = false
    touchOverlay.activeDpadDir = null
    clearCaveDpad(caveDpad)
    input.touchJoystickActive = false
    input.touchMoveX = 0
    input.touchMoveY = 0
    input.touchDpadDir = null
  }

  const getViewportSize = (): { viewW: number; viewH: number } => ({
    viewH: Math.max(240, window.innerHeight),
    viewW: Math.max(320, window.innerWidth)
  })

  const getWorldViewportSize = (): { viewW: number; viewH: number } => {
    const raw = getViewportSize()
    const zoom = computeWorldZoom(raw.viewW, raw.viewH)
    return {
      viewH: raw.viewH / zoom,
      viewW: raw.viewW / zoom
    }
  }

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

  function disconnectMultiplayer(): void {
    netConnectSeq += 1
    if (activeNetClient) {
      activeNetClient.disconnect()
      activeNetClient = null
    }
    remotePlayers.clear()
  }

  function showClosingFarewell(hero: HeroOption): void {
    farewellShown = true
    timerHud.hide()
    const { viewH, viewW } = getViewportSize()
    activeSplash = createSplashScene({
      assets: loadedAssets,
      hero,
      mode: 'closing',
      viewH,
      viewW
    })
    arcadeUi.showFarewell(hero, sprites)
  }

  function buildInterpolatedRemoteStates(
    entries: readonly RemotePlayerEntry[]
  ): RemotePlayerState[] {
    return entries.map((entry) => ({
      clientId: entry.clientId,
      color: entry.color,
      facingX: entry.facingX,
      foodEffect: entry.foodEffect,
      hasCrown: entry.hasCrown,
      heroAssetId: entry.heroAssetId,
      hopHeight: entry.displayHopHeight,
      location: entry.location,
      mountAssetId: entry.mountAssetId,
      playerId: entry.playerId,
      playerName: entry.playerName,
      slotIndex: entry.slotIndex,
      swingPhase: entry.swingPhase,
      vx: entry.vx,
      vy: entry.vy,
      weaponAssetId: entry.weaponAssetId,
      x: entry.displayX,
      y: entry.displayY
    }))
  }

  const DUEL_MEET_RADIUS_PX = 115
  const DUEL_JOIN_COOLDOWN_SEC = 6
  const DUEL_POST_MATCH_COOLDOWN_SEC = 25

  let localClientId = 'local'
  let localSlotIndex = 0
  let localSlotColor = '#f5c423'
  let activeRoomCode: string | null = null
  let duelMeetCooldownSec = DUEL_JOIN_COOLDOWN_SEC
  const dueledPlayerIds = new Set<string>()

  function enterInlineDuel(payload: ArcadeLaunchPayload, roomCode: string): DuelSimulation {
    const duelCatalog = partitionAssetCatalog(loadedAssets)
    const duel = createDuelSimulation({
      assets: loadedAssets,
      callbacks: {
        onLocalHit: (targetClientId, damage, knockX, knockY) => {
          activeNetClient?.sendDuelHit(targetClientId, damage, knockX, knockY)
        },
        onLocalPickup: (pickupId) => {
          activeNetClient?.sendDuelPickup(pickupId)
        },
        onLocalProjectile: (x, y, vx, vy, projectileKind, assetId) => {
          activeNetClient?.sendEvent({
            assetId,
            kind: 'projectile',
            projectileKind,
            vx,
            vy,
            x,
            y
          })
        }
      },
      catalog: duelCatalog,
      clientId: localClientId,
      easyMode: payload.player?.easyMode ?? false,
      heroAssetId: payload.hero.assetId,
      heroFallbackKey: payload.hero.fallbackKey,
      online: true,
      playerName: payload.player?.name ?? payload.hero.name,
      roomCode,
      slotIndex: localSlotIndex
    })
    duel.localPlayer.color = localSlotColor
    activeDuel = duel
    timerHud.hide()
    resetTouchInputs()
    playSound('eventFanfare')
    return duel
  }

  function connectMultiplayerRoom(
    code: string,
    payload: ArcadeLaunchPayload,
    duel: DuelSimulation | null,
    seq: number
  ): void {
    if (seq !== netConnectSeq || !payload.session || !payload.player) return
    const session = payload.session
    const player = payload.player
    activeRoomCode = code
    duelMeetCooldownSec = DUEL_JOIN_COOLDOWN_SEC
    const client = createMultiplayerClient({
      code,
      endsAt: session.endsAt,
      heroAssetId: payload.hero.assetId,
      onDuelEnded: (message) => {
        if (seq !== netConnectSeq || !activeDuel || !activeSim) return
        for (const rp of remotePlayers.getPlayers()) {
          dueledPlayerIds.add(rp.playerId)
        }
        if (message.winnerClientId && message.winnerClientId === localClientId) {
          activeSim.player.hasBossCrown = true
          playSound('magicChime')
        }
        activeDuel = null
        duelMeetCooldownSec = DUEL_POST_MATCH_COOLDOWN_SEC
        if (!finaleTriggered && !farewellShown) {
          timerHud.show()
        }
        resetTouchInputs()
      },
      onDuelSnapshot: (message) => {
        if (seq !== netConnectSeq) return
        let targetDuel = activeDuel ?? duel
        if (!targetDuel && activeSim && message.duel.phase !== 'waiting') {
          targetDuel = enterInlineDuel(payload, activeRoomCode ?? code)
        }
        if (!targetDuel) return
        applyDuelSnapshot(targetDuel, message.duel, message.lastHit)
      },
      onEvent: (message) => {
        if (seq !== netConnectSeq) return
        const targetDuel = activeDuel ?? duel
        if (!targetDuel) return
        if (message.event.kind === 'projectile') {
          addRemoteDuelProjectile(
            targetDuel,
            message.fromClientId,
            message.event.x,
            message.event.y,
            message.event.vx,
            message.event.vy,
            message.event.projectileKind,
            message.event.assetId
          )
        }
      },
      onPlayerLeft: (message) => {
        if (seq !== netConnectSeq) return
        remotePlayers.removePlayer(message.clientId)
      },
      onRoomSnapshot: (message) => {
        if (seq !== netConnectSeq) return
        remotePlayers.applySnapshot(message.players, client.getClientId())
      },
      onWelcome: (message) => {
        if (seq !== netConnectSeq) return
        localClientId = message.clientId
        localSlotIndex = message.slotIndex
        localSlotColor = message.color
        activeRoomCode = message.code
        const targetDuel = activeDuel ?? duel
        if (targetDuel) {
          targetDuel.roomCode = message.code
          targetDuel.localPlayer.clientId = message.clientId
          targetDuel.localPlayer.slotIndex = message.slotIndex
          targetDuel.localPlayer.color = message.color
          if (targetDuel.phase === 'waiting') {
            const spawn = getDuelSpawnForSlot(message.slotIndex)
            targetDuel.localPlayer.x = spawn.x
            targetDuel.localPlayer.y = spawn.y
            targetDuel.localPlayer.lastValidX = spawn.x
            targetDuel.localPlayer.lastValidY = spawn.y
            targetDuel.localPlayer.facingX = spawn.facingX
            targetDuel.localPlayer.facingAngle = spawn.facingX === 1 ? 0 : Math.PI
          }
          if (message.duel) {
            applyDuelSnapshot(targetDuel, message.duel)
          }
        } else if (activeSim && message.duel && message.duel.phase !== 'waiting') {
          const inlineDuel = enterInlineDuel(payload, message.code)
          applyDuelSnapshot(inlineDuel, message.duel)
        }
        remotePlayers.applySnapshot(message.players, message.clientId)
      },
      playerId: player.id,
      playerName: player.name
    })
    activeNetClient = client
  }

  function hostRoomInBackground(
    mode: RoomMode,
    payload: ArcadeLaunchPayload,
    worldSeed: number,
    duel: DuelSimulation | null,
    seq: number
  ): void {
    if (!payload.session || !payload.player || payload.isFreePlay || payload.isPublicGuest) return
    const session = payload.session
    const player = payload.player
    const precreated =
      pendingHostedRoom?.sessionId === session.sessionId ? pendingHostedRoom.promise : null
    pendingHostedRoom = null

    const roomPromise =
      precreated ??
      createRoom({
        avatarUrl: player.avatarUrl,
        endsAt: session.endsAt,
        mode,
        playerId: player.id,
        playerName: player.name,
        sessionId: session.sessionId,
        worldSeed
      })

    void roomPromise.then((room) => {
      if (!room || seq !== netConnectSeq) return
      if (duel) {
        duel.roomCode = room.code
      }
      connectMultiplayerRoom(room.code, payload, duel, seq)
    })
  }

  function beginActivePlay(payload: ArcadeLaunchPayload): void {
    disconnectMultiplayer()
    const seq = netConnectSeq

    isPlaying = true
    finaleTriggered = false
    farewellShown = false
    overtime = createOvertimeState()
    rematchHovered = false
    showPlayerBadges = payload.showPlayerBadges
    activeHero = payload.hero
    activeSim = null
    activeDuel = null
    dueledPlayerIds.clear()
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
    resetTouchInputs()
    lastLocation = 'world'

    const catalog = partitionAssetCatalog(loadedAssets)
    const worldSeed =
      payload.joinRoom?.worldSeed ??
      payload.session?.worldSeed ??
      Math.floor(Math.random() * 1_000_000)

    const isPublicGuest = payload.isPublicGuest === true
    const easyMode = isPublicGuest ? false : (payload.player?.easyMode ?? false)

    if (payload.mode === 'duel') {
      const online =
        !isPublicGuest && Boolean(payload.joinRoom ?? (payload.session && !payload.isFreePlay))
      const duel = createDuelSimulation({
        assets: loadedAssets,
        callbacks: {
          onLocalHit: (targetClientId, damage, knockX, knockY) => {
            activeNetClient?.sendDuelHit(targetClientId, damage, knockX, knockY)
          },
          onLocalPickup: (pickupId) => {
            activeNetClient?.sendDuelPickup(pickupId)
          },
          onLocalProjectile: (x, y, vx, vy, projectileKind, assetId) => {
            activeNetClient?.sendEvent({
              assetId,
              kind: 'projectile',
              projectileKind,
              vx,
              vy,
              x,
              y
            })
          }
        },
        catalog,
        clientId: payload.player?.id ?? 'local-duel',
        easyMode,
        heroAssetId: payload.hero.assetId,
        heroFallbackKey: payload.hero.fallbackKey,
        online,
        playerName: payload.player?.name ?? payload.hero.name,
        roomCode: payload.joinRoom?.code ?? '',
        slotIndex: 0
      })
      activeDuel = duel

      if (!isPublicGuest) {
        if (payload.joinRoom) {
          connectMultiplayerRoom(payload.joinRoom.code, payload, duel, seq)
        } else {
          hostRoomInBackground('duel', payload, worldSeed, duel, seq)
        }
      }
    } else {
      const { viewH, viewW } = getWorldViewportSize()
      // Spawn joining players away from the origin so two players starting together don't collide immediately.
      const joinSpawn = payload.joinRoom
        ? (() => {
            const joinAngle = Math.random() * Math.PI * 2
            const joinDist = 700 + Math.random() * 220
            return {
              startX: Math.round(CHUNK_SIZE_PX / 2 + Math.cos(joinAngle) * joinDist),
              startY: Math.round(CHUNK_SIZE_PX / 2 + Math.sin(joinAngle) * joinDist)
            }
          })()
        : null
      activeSim = createGameSimulation({
        assets: loadedAssets,
        catalog,
        easyMode,
        heroAssetId: payload.hero.assetId,
        heroFallbackKey: payload.hero.fallbackKey,
        ...(joinSpawn ?? {}),
        viewH,
        viewW,
        worldSeed
      })

      if (!isPublicGuest) {
        if (payload.joinRoom) {
          connectMultiplayerRoom(payload.joinRoom.code, payload, null, seq)
        } else {
          hostRoomInBackground('coop', payload, worldSeed, null, seq)
        }
      }
    }

    // Start the visual timer right as gameplay begins so the 3-second splash never eats play time.
    const guestDurationMs = PUBLIC_GUEST_SESSION_MINUTES * 60_000
    activeTimer = isPublicGuest
      ? createVisualTimer({ durationMs: guestDurationMs, remainingMs: guestDurationMs })
      : payload.isFreePlay || !payload.session
        ? createFreePlayTimer()
        : createVisualTimer(payload.session)

    activeSessionMeta =
      !isPublicGuest && !payload.isFreePlay && payload.session
        ? {
            heroName: payload.hero.name,
            playerId: payload.session.playerId,
            sessionId: payload.session.sessionId
          }
        : null
    resetReportedStats()

    if (!activeDuel) {
      timerHud.show()
    }
    arcadeUi.hide()
    music.setMode('world')
  }

  function returnToArcade(): void {
    flushSessionStats({ keepalive: true })
    disconnectMultiplayer()
    releaseCursorCapture()
    isPlaying = false
    activeSim = null
    activeDuel = null
    dueledPlayerIds.clear()
    activeTimer = null
    activeHero = null
    activeSessionMeta = null
    activeSplash = null
    pendingLaunchPayload = null
    pendingHostedRoom = null
    finaleTriggered = false
    farewellShown = false
    overtime = createOvertimeState()
    rematchHovered = false
    input.heldCodes.clear()
    input.pointerActive = false
    input.pointerLocked = false
    resetTouchInputs()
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
      // Pre-register the multiplayer room immediately so a second player can see and join it
      // even while the 3.5 s opening tomato splash is still playing.
      if (
        payload.session &&
        payload.player &&
        !payload.isFreePlay &&
        !payload.isPublicGuest &&
        !payload.joinRoom
      ) {
        pendingHostedRoom = {
          promise: createRoom({
            avatarUrl: payload.player.avatarUrl,
            endsAt: payload.session.endsAt,
            mode: payload.mode,
            playerId: payload.player.id,
            playerName: payload.player.name,
            sessionId: payload.session.sessionId,
            worldSeed: payload.session.worldSeed
          }),
          sessionId: payload.session.sessionId
        }
      } else {
        pendingHostedRoom = null
      }
      // Play the GASPARD -> GASPACHO splash curtain starring the tomato bonker!
      pendingLaunchPayload = payload
      arcadeUi.hide()
      timerHud.hide()
      startOpeningSplash('opening-launch', null)
    },
    onReturnToArcade: () => {
      returnToArcade()
    }
  })

  const screenToDuelCoords = (screenX: number, screenY: number): { x: number; y: number } => {
    const rect = canvas.getBoundingClientRect()
    const viewW = rect.width || window.innerWidth
    const viewH = rect.height || window.innerHeight
    const isCompactLandscape = viewH < 520
    const isCompactPortrait = viewW < 600
    const zoom = computeDuelArenaZoom(viewW, viewH)
    const padTop = isCompactLandscape ? 70 : isCompactPortrait ? 96 : 104
    const padBottom = isCompactLandscape ? 26 : isCompactPortrait ? 64 : 52
    const centerScreenY = padTop + (viewH - padTop - padBottom) / 2
    return {
      x: (screenX - viewW / 2) / zoom,
      y: (screenY - centerScreenY) / zoom
    }
  }

  const updatePointerFromEvent = (event: PointerEvent): void => {
    const rect = canvas.getBoundingClientRect()
    if (activeDuel) {
      const worldPt = screenToDuelCoords(event.clientX - rect.left, event.clientY - rect.top)
      input.pointerOffsetX = worldPt.x
      input.pointerOffsetY = worldPt.y
      input.pointerActive = true
      return
    }
    const zoom = computeWorldZoom(
      rect.width || window.innerWidth,
      rect.height || window.innerHeight
    )
    input.pointerOffsetX = (event.clientX - rect.left - rect.width / 2) / zoom
    input.pointerOffsetY = (event.clientY - rect.top - rect.height / 2) / zoom
    input.pointerActive = true
  }

  const getCanvasPoint = (event: PointerEvent): { x: number; y: number } => {
    const rect = canvas.getBoundingClientRect()
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top
    }
  }

  const captureCanvasPointer = (pointerId: number): void => {
    try {
      canvas.setPointerCapture(pointerId)
    } catch {
      // Ignore synthetic events or browsers that reject capture.
    }
  }

  const syncTouchJoystick = (x: number, y: number): void => {
    touchOverlay.joystickCurrentX = x
    touchOverlay.joystickCurrentY = y
    const vec = computeJoystickVector(
      touchOverlay.joystickAnchorX,
      touchOverlay.joystickAnchorY,
      x,
      y
    )
    input.touchJoystickActive = true
    input.touchMoveX = vec.moveX
    input.touchMoveY = vec.moveY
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

  // Reliable iOS Safari Web Audio unlock on touchend in addition to pointerdown/keydown.
  window.addEventListener(
    'touchend',
    () => {
      unlockAudio()
      music.unlock()
    },
    { passive: true }
  )

  // Unlock Web Audio cleanly on any first user gesture, handle splash taps, and route multi-touch controls.
  window.addEventListener(
    'pointerdown',
    (event) => {
      unlockAudio()
      music.unlock()
      if (event.pointerType === 'touch') {
        touchOverlay.active = true
      }
      if (activeSplash) {
        const pt = getCanvasPoint(event)
        const hitLetter = tapSplashAt(activeSplash, pt.x, pt.y)
        // Tapping empty space during an opening splash skips right ahead; letters just boing!
        if (!hitLetter && activeSplash.mode !== 'closing' && activeSplash.elapsedSec > 0.25) {
          finishOpeningSplash()
        }
        return
      }
      if (!isPlaying || finaleTriggered || event.target !== canvas) return

      if (activeDuel) {
        const pt = getCanvasPoint(event)
        const { viewH, viewW } = getViewportSize()
        if (
          !activeDuel.online &&
          activeDuel.phase === 'match_over' &&
          hitTestDuelRematchButton(pt.x, pt.y, viewW, viewH)
        ) {
          activeNetClient?.sendDuelRematch()
          return
        }

        if (event.pointerType !== 'touch') {
          updatePointerFromEvent(event)
          if (event.button === 0) {
            input.swingQueued = true
          }
          return
        }

        const layout = computeTouchControlsLayout(
          viewW,
          viewH,
          duelRenderer.getSafeAreaInsets(),
          false
        )
        input.pointerActive = false

        if (attackPointerId === null && hitTestCircle(pt.x, pt.y, layout.attack)) {
          attackPointerId = event.pointerId
          touchOverlay.attackPressed = true
          input.swingQueued = true
          captureCanvasPointer(event.pointerId)
          return
        }

        if (joystickPointerId === null) {
          joystickPointerId = event.pointerId
          touchOverlay.joystickActive = true
          touchOverlay.joystickAnchorX = pt.x
          touchOverlay.joystickAnchorY = pt.y
          syncTouchJoystick(pt.x, pt.y)
          captureCanvasPointer(event.pointerId)
        }
        return
      }

      if (!activeSim) return
      const inCave = activeSim.story.location === 'cave'

      if (event.pointerType !== 'touch') {
        if (!inCave && !input.pointerLocked) {
          updatePointerFromEvent(event)
          requestCursorCapture()
        }
        if (event.button === 0) {
          input.swingQueued = true
        }
        return
      }

      // Multi-touch controls tracked independently by pointerId.
      const pt = getCanvasPoint(event)
      const { viewH, viewW } = getViewportSize()
      const layout = computeTouchControlsLayout(viewW, viewH, renderer.getSafeAreaInsets(), inCave)
      const canShowMount =
        activeSim.player.mount !== null || activeSim.mounts.some((m) => m.isNearby)

      input.pointerActive = false

      if (inCave) {
        const dir = hitTestDpad(pt.x, pt.y, layout.dpad)
        if (dir) {
          touchOverlay.activeDpadDir = pressDpadPointer(caveDpad, event.pointerId, dir)
          input.touchDpadDir = touchOverlay.activeDpadDir
          captureCanvasPointer(event.pointerId)
        }
        return
      }

      if (canShowMount && mountPointerId === null && hitTestCircle(pt.x, pt.y, layout.mount)) {
        mountPointerId = event.pointerId
        touchOverlay.mountPressed = true
        input.swapQueued = true
        captureCanvasPointer(event.pointerId)
        return
      }

      if (attackPointerId === null && hitTestCircle(pt.x, pt.y, layout.attack)) {
        attackPointerId = event.pointerId
        touchOverlay.attackPressed = true
        input.swingQueued = true
        captureCanvasPointer(event.pointerId)
        return
      }

      if (joystickPointerId === null) {
        joystickPointerId = event.pointerId
        touchOverlay.joystickActive = true
        touchOverlay.joystickAnchorX = pt.x
        touchOverlay.joystickAnchorY = pt.y
        syncTouchJoystick(pt.x, pt.y)
        captureCanvasPointer(event.pointerId)
      }
    },
    { passive: true }
  )

  window.addEventListener(
    'pointermove',
    (event) => {
      if (!isPlaying || activeSplash || finaleTriggered) return
      if (activeDuel) {
        const pt = getCanvasPoint(event)
        if (event.pointerType === 'touch') {
          if (event.pointerId === joystickPointerId) {
            syncTouchJoystick(pt.x, pt.y)
          }
          return
        }
        const { viewH, viewW } = getViewportSize()
        rematchHovered =
          activeDuel.phase === 'match_over' && hitTestDuelRematchButton(pt.x, pt.y, viewW, viewH)
        updatePointerFromEvent(event)
        return
      }
      if (!activeSim) return
      if (event.pointerType === 'touch') {
        const pt = getCanvasPoint(event)
        if (event.pointerId === joystickPointerId && activeSim.story.location === 'world') {
          syncTouchJoystick(pt.x, pt.y)
          return
        }
        if (caveDpad.heldPointers.has(event.pointerId) && activeSim.story.location === 'cave') {
          const { viewH, viewW } = getViewportSize()
          const layout = computeTouchControlsLayout(
            viewW,
            viewH,
            renderer.getSafeAreaInsets(),
            true
          )
          const dir = hitTestDpad(pt.x, pt.y, layout.dpad, 10)
          if (dir && dir !== caveDpad.heldPointers.get(event.pointerId)) {
            touchOverlay.activeDpadDir = pressDpadPointer(caveDpad, event.pointerId, dir)
            input.touchDpadDir = touchOverlay.activeDpadDir
          }
        }
        return
      }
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
      updatePointerFromEvent(event)
    },
    { passive: true }
  )

  const handlePointerRelease = (event: PointerEvent): void => {
    if (event.pointerType !== 'touch') return
    if (event.pointerId === joystickPointerId) {
      joystickPointerId = null
      touchOverlay.joystickActive = false
      input.touchJoystickActive = false
      input.touchMoveX = 0
      input.touchMoveY = 0
    }
    if (event.pointerId === attackPointerId) {
      attackPointerId = null
      touchOverlay.attackPressed = false
    }
    if (event.pointerId === mountPointerId) {
      mountPointerId = null
      touchOverlay.mountPressed = false
    }
    if (caveDpad.heldPointers.has(event.pointerId)) {
      touchOverlay.activeDpadDir = releaseDpadPointer(caveDpad, event.pointerId)
      input.touchDpadDir = touchOverlay.activeDpadDir
    }
  }

  window.addEventListener('pointerup', handlePointerRelease, { passive: true })
  window.addEventListener('pointercancel', handlePointerRelease, { passive: true })

  document.documentElement.addEventListener('pointerleave', () => {
    input.pointerActive = false
  })

  window.addEventListener('blur', () => {
    input.heldCodes.clear()
    input.pointerActive = false
    resetTouchInputs()
  })

  window.addEventListener('resize', () => {
    renderer.resize()
    duelRenderer.resize()
    const { viewH, viewW } = getViewportSize()
    if (activeSim) {
      const worldSize = getWorldViewportSize()
      activeSim.viewW = worldSize.viewW
      activeSim.viewH = worldSize.viewH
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
      resetTouchInputs()
      flushSessionStats({ keepalive: true })
    }
  })

  window.addEventListener('pagehide', () => {
    flushSessionStats({ keepalive: true })
    disconnectMultiplayer()
  })

  let lastFrameMs = performance.now()
  function loop(nowMs: number): void {
    const rawDtSec = (nowMs - lastFrameMs) / 1000
    lastFrameMs = nowMs

    if (isPlaying && activeDuel && activeTimer) {
      const snapshot = getTimerSnapshot(activeTimer, nowMs)
      timerHud.update(activeTimer, snapshot)

      const inDuelOvertime = isMatchActive(activeDuel)
      const overtimeResult = stepOvertimeState(overtime, {
        dtSec: rawDtSec,
        inBossOvertime: false,
        inDuelOvertime,
        timerEnded: snapshot.phase === 'ended'
      })
      overtime = overtimeResult.state

      if (overtimeResult.shouldTriggerFinale && !finaleTriggered) {
        finaleTriggered = true
        disconnectMultiplayer()
        music.setMode('silent')
        if (activeHero && !farewellShown) {
          showClosingFarewell(activeHero)
        }
      }

      remotePlayers.step(rawDtSec)
      const interpolatedRemotes = buildInterpolatedRemoteStates(remotePlayers.getPlayers())
      stepDuelSimulation(activeDuel, input, interpolatedRemotes, rawDtSec)

      if (!finaleTriggered && activeNetClient) {
        const p = activeDuel.localPlayer
        activeNetClient.sendState(
          {
            facingX: p.facingX,
            foodEffect: p.foodEffect,
            hasCrown: p.hasCrown,
            heroAssetId: p.heroAssetId,
            hopHeight: Math.max(0, Math.min(200, p.hopHeight)),
            location: 'world',
            mountAssetId: null,
            swingPhase:
              p.swingTimerSec > 0
                ? Math.min(1, Math.max(0, 1 - p.swingTimerSec / DUEL_SWING_DURATION_SEC))
                : 0,
            vx: p.vx,
            vy: p.vy,
            weaponAssetId: p.weapon?.assetId ?? null,
            x: p.x,
            y: p.y
          },
          nowMs
        )
      }

      if (!finaleTriggered) {
        music.setMode(activeDuel.phase === 'fighting' ? 'boss' : 'world')
      }

      duelRenderer.render(
        activeDuel,
        interpolatedRemotes,
        snapshot.sunsetAlpha,
        touchOverlay,
        rematchHovered
      )

      if (activeSplash && ctx) {
        stepSplashScene(activeSplash, rawDtSec)
        drawSplashScene(ctx, activeSplash, sprites)
      }
    } else if (isPlaying && activeSim && activeTimer) {
      const snapshot = getTimerSnapshot(activeTimer, nowMs)
      timerHud.update(activeTimer, snapshot)

      const inBossOvertime = activeSim.story.pedestal.bossActive
      const overtimeResult = stepOvertimeState(overtime, {
        dtSec: rawDtSec,
        inBossOvertime,
        inDuelOvertime: false,
        timerEnded: snapshot.phase === 'ended'
      })
      overtime = overtimeResult.state

      if (overtime.active && inBossOvertime && !activeSim.activeEvent) {
        activeSim.activeEvent = {
          icon: 'bolt',
          kind: 'story',
          label: FR.multiplayer.overtimeBoss,
          remainingSec: 2,
          totalSec: 2
        }
      }

      if (overtimeResult.shouldTriggerFinale && !finaleTriggered) {
        finaleTriggered = true
        disconnectMultiplayer()
        releaseCursorCapture()
        music.setMode('silent')
        triggerFinale(activeSim)
        flushSessionStats({ ended: true, keepalive: true })
      }

      if (activeSim.story.location !== lastLocation) {
        lastLocation = activeSim.story.location
        resetTouchInputs()
      }
      if (activeSim.story.location === 'cave') {
        touchOverlay.activeDpadDir = stepCaveDpad(caveDpad, rawDtSec)
        input.touchDpadDir = touchOverlay.activeDpadDir
      }

      stepSimulation(activeSim, input, rawDtSec)
      remotePlayers.step(rawDtSec)

      // Trigger the 2D Paper Duel Arena when players meet in the shared overworld!
      duelMeetCooldownSec = Math.max(0, duelMeetCooldownSec - rawDtSec)
      if (
        !finaleTriggered &&
        activeNetClient &&
        duelMeetCooldownSec <= 0 &&
        activeSim.story.location === 'world' &&
        !activeSim.story.pedestal.bossActive
      ) {
        const p = activeSim.player
        const nearbyOpponent = remotePlayers
          .getPlayers()
          .find(
            (rp) =>
              rp.location === 'world' &&
              !dueledPlayerIds.has(rp.playerId) &&
              Math.hypot(rp.displayX - p.x, rp.displayY - p.y) <= DUEL_MEET_RADIUS_PX
          )
        if (nearbyOpponent) {
          dueledPlayerIds.add(nearbyOpponent.playerId)
          duelMeetCooldownSec = 5
          activeNetClient.sendDuelStart()
        }
      }

      if (!finaleTriggered && activeNetClient) {
        const p = activeSim.player
        activeNetClient.sendState(
          {
            facingX: p.facingX,
            foodEffect: p.foodEffect,
            hasCrown: p.hasBossCrown,
            heroAssetId: p.heroAssetId,
            hopHeight: Math.max(0, Math.min(200, p.hopHeight)),
            location: activeSim.story.location,
            mountAssetId: p.mount?.assetId ?? null,
            swingPhase:
              p.swingTimerSec > 0 ? Math.min(1, Math.max(0, 1 - p.swingTimerSec / 0.24)) : 0,
            vx: p.vx,
            vy: p.vy,
            weaponAssetId: p.weapon?.assetId ?? null,
            x: p.x,
            y: p.y
          },
          nowMs
        )
      }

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
      renderer.render(
        activeSim,
        snapshot.sunsetAlpha,
        !finaleTriggered,
        touchOverlay,
        remotePlayers.getPlayers(),
        showPlayerBadges
      )

      if (finaleTriggered && activeSim.finaleElapsedSec >= 2.2 && !farewellShown && activeHero) {
        showClosingFarewell(activeHero)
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

  // Preload static wooden letters + DB assets (capped at 600ms) then show the arcade home screen.
  overlay.hidden = true
  void Promise.race([
    Promise.all([arcadeUi.openHome({ keepHidden: true }), preloadBuiltinLetterImages()]),
    new Promise<void>((resolve) => {
      window.setTimeout(resolve, 600)
    })
  ]).then(() => {
    arcadeUi.reveal()
  })

  window.requestAnimationFrame(loop)
}
