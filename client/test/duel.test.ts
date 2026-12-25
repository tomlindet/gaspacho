// Unit tests for 2D Paper Duel Arena zoom, pillar bounces, PvP hits, and snapshot transitions.
import {
  DUEL_ARENA_H,
  DUEL_ARENA_W,
  DUEL_HEARTS_MAX,
  type DuelSnapshot,
  partitionAssetCatalog,
  type RemotePlayerState
} from '@gaspacho/shared'
import { describe, expect, it, vi } from 'vitest'

import {
  computeDuelRematchButtonRect,
  hitTestDuelRematchButton
} from '../src/game/duel-renderer.ts'
import {
  applyDuelSnapshot,
  clampToDuelArena,
  computeDuelArenaZoom,
  createDuelSimulation,
  DUEL_ARENA_HALF_W,
  DUEL_CEILING_Y,
  DUEL_FLOOR_Y,
  DUEL_INVULN_SEC,
  DUEL_PLAYER_RADIUS_PX,
  isMatchActive,
  pickSharedMeleeWeapon,
  stepDuelSimulation
} from '../src/game/duel-simulation.ts'
import { createInputState } from '../src/game/simulation.ts'
import { createOvertimeState, OVERTIME_GRACE_SEC, stepOvertimeState } from '../src/game/timer.ts'

function createRemoteOpponent(overrides?: Partial<RemotePlayerState>): RemotePlayerState {
  return {
    clientId: 'opp-1',
    color: '#29a3d6',
    facingX: -1,
    foodEffect: null,
    hasCrown: false,
    heroAssetId: null,
    hopHeight: 0,
    location: 'world',
    mountAssetId: null,
    playerId: 'player-opp-1',
    playerName: 'Léo',
    slotIndex: 1,
    swingPhase: 0,
    vx: 0,
    vy: 0,
    weaponAssetId: null,
    x: 0,
    y: 0,
    ...overrides
  }
}

function createSnapshot(overrides?: Partial<DuelSnapshot>): DuelSnapshot {
  return {
    countdownSec: 0,
    endsAtMs: null,
    matchWinnerId: null,
    pickups: [],
    phase: 'waiting',
    roundNumber: 1,
    roundWinnerId: null,
    scores: [
      {
        clientId: 'local-1',
        color: '#f5c423',
        hearts: DUEL_HEARTS_MAX,
        invulnUntilMs: 0,
        playerName: 'Gaspard',
        roundsWon: 0
      },
      {
        clientId: 'opp-1',
        color: '#29a3d6',
        hearts: DUEL_HEARTS_MAX,
        invulnUntilMs: 0,
        playerName: 'Léo',
        roundsWon: 0
      }
    ],
    weaponSeed: 42,
    ...overrides
  }
}

describe('computeDuelArenaZoom', () => {
  it('fits the full 1100 × 700 arena cleanly on desktop and mobile viewports', () => {
    const viewports: readonly { w: number; h: number; minZoom: number }[] = [
      { h: 800, minZoom: 0.75, w: 1280 },
      { h: 844, minZoom: 0.25, w: 390 },
      { h: 390, minZoom: 0.35, w: 844 }
    ]

    for (const vp of viewports) {
      const zoom = computeDuelArenaZoom(vp.w, vp.h)
      expect(zoom).toBeGreaterThanOrEqual(vp.minZoom)
      expect(zoom).toBeLessThanOrEqual(1)
      expect(DUEL_ARENA_W * zoom).toBeLessThan(vp.w)
      expect(DUEL_ARENA_H * zoom).toBeLessThan(vp.h)
    }
  })

  it('positions the rematch button inside desktop and mobile screens', () => {
    for (const [w, h] of [
      [1280, 800],
      [390, 844],
      [844, 390]
    ] as const) {
      const rect = computeDuelRematchButtonRect(w, h)
      expect(rect.x).toBeGreaterThanOrEqual(0)
      expect(rect.y).toBeGreaterThanOrEqual(0)
      expect(rect.x + rect.w).toBeLessThanOrEqual(w)
      expect(rect.y + rect.h).toBeLessThanOrEqual(h)
      expect(hitTestDuelRematchButton(rect.x + rect.w / 2, rect.y + rect.h / 2, w, h)).toBe(true)
      expect(hitTestDuelRematchButton(rect.x - 10, rect.y - 10, w, h)).toBe(false)
    }
  })
})

describe('side-view stage bounds and shared hitting weapon', () => {
  it('clamps players inside the side-view stage walls, ceiling, and ground floor', () => {
    const rightWall = clampToDuelArena(DUEL_ARENA_HALF_W + 40, 0, DUEL_PLAYER_RADIUS_PX, 260, 10)
    expect(rightWall.hitWall).toBe(true)
    expect(rightWall.x).toBe(DUEL_ARENA_HALF_W - DUEL_PLAYER_RADIUS_PX)
    expect(rightWall.vx).toBeLessThan(0)

    const ceiling = clampToDuelArena(0, DUEL_CEILING_Y - 25, DUEL_PLAYER_RADIUS_PX, 0, -220)
    expect(ceiling.hitWall).toBe(true)
    expect(ceiling.y).toBe(DUEL_CEILING_Y + DUEL_PLAYER_RADIUS_PX)
    expect(ceiling.vy).toBeGreaterThan(0)

    const floor = clampToDuelArena(0, DUEL_FLOOR_Y + 20, DUEL_PLAYER_RADIUS_PX, 0, 420)
    expect(floor.hitFloor).toBe(true)
    expect(floor.y).toBe(DUEL_FLOOR_Y)
    expect(floor.vy).toBeLessThan(0)
  })

  it('picks the exact same melee hitting weapon deterministically from weaponSeed', () => {
    const catalog = partitionAssetCatalog([])
    const w1 = pickSharedMeleeWeapon(catalog, 777)
    const w2 = pickSharedMeleeWeapon(catalog, 777)
    expect(w1).toEqual(w2)
    expect(w1.kind).toBe('blunt')
  })
})

describe('PvP melee swing hit detection and i-frames', () => {
  it('emits onLocalHit once per swing and respects invulnUntilMs on the opponent', () => {
    const onLocalHit = vi.fn()
    const duel = createDuelSimulation({
      assets: [],
      callbacks: { onLocalHit },
      catalog: partitionAssetCatalog([]),
      clientId: 'local-1',
      heroAssetId: null,
      heroFallbackKey: 'patate',
      online: true,
      playerName: 'Gaspard',
      slotIndex: 0
    })

    const nowMs = 10_000
    applyDuelSnapshot(duel, createSnapshot({ phase: 'fighting' }), null, nowMs)

    duel.localPlayer.x = 0
    duel.localPlayer.y = 0
    duel.localPlayer.facingX = 1
    duel.localPlayer.facingAngle = 0

    const opponent = createRemoteOpponent({ x: 52, y: 0 })
    const input = createInputState()
    input.swingQueued = true

    stepDuelSimulation(duel, input, [opponent], 0.016, nowMs)
    expect(onLocalHit).toHaveBeenCalledTimes(1)
    expect(onLocalHit).toHaveBeenCalledWith('opp-1', 1, expect.any(Number), expect.any(Number))
    const call = onLocalHit.mock.calls[0] as [string, number, number, number]
    expect(call[2]).toBeGreaterThan(200)

    // Subsequent frames during the same swing or local cooldown must not double-hit.
    stepDuelSimulation(duel, input, [opponent], 0.016, nowMs + 100)
    expect(onLocalHit).toHaveBeenCalledTimes(1)

    // Even after local cooldown elapses, server invulnUntilMs blocks hits.
    applyDuelSnapshot(
      duel,
      createSnapshot({
        phase: 'fighting',
        scores: [
          {
            clientId: 'local-1',
            color: '#f5c423',
            hearts: DUEL_HEARTS_MAX,
            invulnUntilMs: 0,
            playerName: 'Gaspard',
            roundsWon: 0
          },
          {
            clientId: 'opp-1',
            color: '#29a3d6',
            hearts: DUEL_HEARTS_MAX - 1,
            invulnUntilMs: nowMs + 1200,
            playerName: 'Léo',
            roundsWon: 0
          }
        ]
      }),
      null,
      nowMs + 700
    )
    duel.localPlayer.swingCooldownSec = 0
    input.swingQueued = true
    stepDuelSimulation(duel, input, [opponent], 0.016, nowMs + 700)
    expect(onLocalHit).toHaveBeenCalledTimes(1)

    // Once invulnUntilMs expires, a fresh swing emits a second hit.
    duel.localPlayer.swingCooldownSec = 0
    input.swingQueued = true
    stepDuelSimulation(duel, input, [opponent], 0.016, nowMs + 1250)
    expect(onLocalHit).toHaveBeenCalledTimes(2)
  })
})

describe('DuelSnapshot transitions, overtime flag, and knockback', () => {
  it('transitions through all phases and reports isMatchActive accurately', () => {
    const duel = createDuelSimulation({
      assets: [],
      catalog: partitionAssetCatalog([]),
      clientId: 'local-1',
      heroAssetId: null,
      heroFallbackKey: 'patate',
      online: true,
      playerName: 'Gaspard',
      slotIndex: 0
    })

    expect(duel.phase).toBe('waiting')
    expect(isMatchActive(duel)).toBe(false)

    // Countdown resets local player to side-view floor spawn and activates overtime guard.
    duel.localPlayer.x = 123
    applyDuelSnapshot(duel, createSnapshot({ countdownSec: 3, phase: 'countdown' }))
    expect(duel.phase).toBe('countdown')
    expect(isMatchActive(duel)).toBe(true)
    expect(duel.localPlayer.x).toBe(-240)
    expect(duel.localPlayer.y).toBe(DUEL_FLOOR_Y)

    // Fighting applies incoming knockback arc and sets i-frames.
    applyDuelSnapshot(duel, createSnapshot({ countdownSec: 0, phase: 'fighting' }), {
      attackerId: 'opp-1',
      knockX: -520,
      knockY: -460,
      targetId: 'local-1'
    })
    expect(duel.phase).toBe('fighting')
    expect(isMatchActive(duel)).toBe(true)
    expect(duel.localPlayer.vx).toBe(-520)
    expect(duel.localPlayer.vy).toBeLessThan(-300)
    expect(duel.localPlayer.invulnSec).toBeCloseTo(DUEL_INVULN_SEC, 4)

    // Match over ends with no winner and clears overtime guard.
    applyDuelSnapshot(duel, createSnapshot({ matchWinnerId: null, phase: 'match_over' }))
    expect(duel.phase).toBe('match_over')
    expect(isMatchActive(duel)).toBe(false)
    expect(duel.localPlayer.hasCrown).toBe(false)
  })
})

describe('overtime timer extension', () => {
  it('triggers finale immediately when timer expires outside boss or duel', () => {
    const res = stepOvertimeState(createOvertimeState(), {
      dtSec: 0.016,
      inBossOvertime: false,
      inDuelOvertime: false,
      timerEnded: true
    })
    expect(res.shouldTriggerFinale).toBe(true)
    expect(res.state.active).toBe(false)
  })

  it('stays alive during active boss or duel overtime and waits out the grace window after victory', () => {
    let state = createOvertimeState()

    // While timer has not ended, nothing triggers.
    const beforeEnd = stepOvertimeState(state, {
      dtSec: 1,
      inBossOvertime: true,
      inDuelOvertime: false,
      timerEnded: false
    })
    expect(beforeEnd.shouldTriggerFinale).toBe(false)
    state = beforeEnd.state

    // Timer expires during Giga-Boss fight -> enters overtime.
    const bossHold = stepOvertimeState(state, {
      dtSec: 0.5,
      inBossOvertime: true,
      inDuelOvertime: false,
      timerEnded: true
    })
    expect(bossHold.shouldTriggerFinale).toBe(false)
    expect(bossHold.state.active).toBe(true)
    expect(bossHold.state.graceRemainingSec).toBe(OVERTIME_GRACE_SEC)
    state = bossHold.state

    // Boss defeated -> grace window counts down before finale.
    const midGrace = stepOvertimeState(state, {
      dtSec: 1.5,
      inBossOvertime: false,
      inDuelOvertime: false,
      timerEnded: true
    })
    expect(midGrace.shouldTriggerFinale).toBe(false)
    expect(midGrace.state.graceRemainingSec).toBeCloseTo(OVERTIME_GRACE_SEC - 1.5, 4)
    state = midGrace.state

    // Grace expires -> triggers finale cleanly.
    const endGrace = stepOvertimeState(state, {
      dtSec: 1.4,
      inBossOvertime: false,
      inDuelOvertime: false,
      timerEnded: true
    })
    expect(endGrace.shouldTriggerFinale).toBe(true)

    // Duel overtime behaves identically until match_over + grace.
    const duelHold = stepOvertimeState(createOvertimeState(), {
      dtSec: 0.2,
      inBossOvertime: false,
      inDuelOvertime: true,
      timerEnded: true
    })
    expect(duelHold.shouldTriggerFinale).toBe(false)
    expect(duelHold.state.active).toBe(true)

    const duelEnd = stepOvertimeState(duelHold.state, {
      dtSec: OVERTIME_GRACE_SEC,
      inBossOvertime: false,
      inDuelOvertime: false,
      timerEnded: true
    })
    expect(duelEnd.shouldTriggerFinale).toBe(true)
  })
})
