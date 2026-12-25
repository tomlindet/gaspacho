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
  DUEL_ARENA_HALF_H,
  DUEL_ARENA_HALF_W,
  DUEL_INVULN_SEC,
  DUEL_PILLARS,
  DUEL_PLAYER_RADIUS_PX,
  isMatchActive,
  resolveDuelPillarCollision,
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

describe('arena bounds and bouncy pillars', () => {
  it('clamps players inside the arena bounds and reflects wall velocity', () => {
    const rightWall = clampToDuelArena(DUEL_ARENA_HALF_W + 40, 0, DUEL_PLAYER_RADIUS_PX, 260, 10)
    expect(rightWall.hitWall).toBe(true)
    expect(rightWall.x).toBe(DUEL_ARENA_HALF_W - DUEL_PLAYER_RADIUS_PX)
    expect(rightWall.vx).toBeLessThan(0)

    const topWall = clampToDuelArena(0, -DUEL_ARENA_HALF_H - 25, DUEL_PLAYER_RADIUS_PX, 0, -220)
    expect(topWall.hitWall).toBe(true)
    expect(topWall.y).toBe(-DUEL_ARENA_HALF_H + DUEL_PLAYER_RADIUS_PX)
    expect(topWall.vy).toBeGreaterThan(0)
  })

  it('deflects colliding players and projectiles away from the 3 bouncy paper pillars', () => {
    expect(DUEL_PILLARS).toHaveLength(3)
    const pillar = DUEL_PILLARS[0]
    expect(pillar).toBeDefined()
    if (!pillar) return

    const res = resolveDuelPillarCollision(
      pillar.x - pillar.radius - 5,
      pillar.y,
      DUEL_PLAYER_RADIUS_PX,
      300,
      0
    )
    expect(res.hitPillarId).toBe(pillar.id)
    expect(Math.hypot(res.x - pillar.x, res.y - pillar.y)).toBeGreaterThanOrEqual(
      pillar.radius + DUEL_PLAYER_RADIUS_PX - 0.001
    )
    expect(res.vx).toBeLessThan(0)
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

    // Countdown resets local player to slot spawn and activates overtime guard.
    duel.localPlayer.x = 123
    applyDuelSnapshot(duel, createSnapshot({ countdownSec: 3, phase: 'countdown' }))
    expect(duel.phase).toBe('countdown')
    expect(isMatchActive(duel)).toBe(true)
    expect(duel.localPlayer.x).toBe(-410)

    // Fighting applies incoming knockback and sets 0.6s i-frames.
    applyDuelSnapshot(duel, createSnapshot({ countdownSec: 0, phase: 'fighting' }), {
      attackerId: 'opp-1',
      knockX: -320,
      knockY: 80,
      targetId: 'local-1'
    })
    expect(duel.phase).toBe('fighting')
    expect(isMatchActive(duel)).toBe(true)
    expect(duel.localPlayer.vx).toBe(-320)
    expect(duel.localPlayer.vy).toBe(80)
    expect(duel.localPlayer.invulnSec).toBeCloseTo(DUEL_INVULN_SEC, 4)

    // Round over keeps overtime guard active until match concludes.
    applyDuelSnapshot(duel, createSnapshot({ phase: 'round_over', roundWinnerId: 'local-1' }))
    expect(duel.phase).toBe('round_over')
    expect(isMatchActive(duel)).toBe(true)

    // Match over grants crown to winner and clears overtime guard.
    applyDuelSnapshot(duel, createSnapshot({ matchWinnerId: 'local-1', phase: 'match_over' }))
    expect(duel.phase).toBe('match_over')
    expect(isMatchActive(duel)).toBe(false)
    expect(duel.localPlayer.hasCrown).toBe(true)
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
