// Unit tests for multiplayer 20 Hz tick throttling, remote player interpolation, and WS schemas.
import { type RemotePlayerState, serverWsMessageSchema } from '@gaspacho/shared'
import { describe, expect, it } from 'vitest'

import { NET_TICK_INTERVAL_MS, shouldSendStateTick } from '../src/game/net-client.ts'
import { createRemotePlayerStore } from '../src/game/remote-players.ts'

function makeRemotePlayer(overrides: Partial<RemotePlayerState> = {}): RemotePlayerState {
  return {
    clientId: 'client-b',
    color: '#29a3d6',
    facingX: 1,
    foodEffect: null,
    hasCrown: false,
    heroAssetId: 'hero-1',
    hopHeight: 0,
    location: 'world',
    mountAssetId: null,
    playerId: 'player-b',
    playerName: 'Léo',
    slotIndex: 1,
    swingPhase: 0,
    vx: 0,
    vy: 0,
    weaponAssetId: null,
    x: 100,
    y: 200,
    ...overrides
  }
}

describe('shouldSendStateTick', () => {
  it('throttles outgoing state updates to 20 Hz (50 ms interval)', () => {
    expect(NET_TICK_INTERVAL_MS).toBe(50)
    expect(shouldSendStateTick(0, Number.NEGATIVE_INFINITY)).toBe(true)
    expect(shouldSendStateTick(25, 0)).toBe(false)
    expect(shouldSendStateTick(49.9, 0)).toBe(false)
    expect(shouldSendStateTick(50, 0)).toBe(true)
    expect(shouldSendStateTick(120, 50)).toBe(true)
  })

  it('rejects non-finite timestamps and backward clock jumps', () => {
    expect(shouldSendStateTick(Number.NaN, 0)).toBe(false)
    expect(shouldSendStateTick(Number.POSITIVE_INFINITY, 0)).toBe(false)
    expect(shouldSendStateTick(100, Number.NaN)).toBe(false)
    expect(shouldSendStateTick(40, 100)).toBe(false)
  })
})

describe('RemotePlayerStore', () => {
  it('syncs snapshots, excludes the local client, and sorts by slotIndex', () => {
    const store = createRemotePlayerStore()
    const local = makeRemotePlayer({ clientId: 'local-1', playerName: 'Moi', slotIndex: 0 })
    const p2 = makeRemotePlayer({ clientId: 'remote-2', playerName: 'Zoé', slotIndex: 2 })
    const p1 = makeRemotePlayer({ clientId: 'remote-1', playerName: 'Léo', slotIndex: 1 })

    store.applySnapshot([local, p2, p1], 'local-1')

    const list = store.getPlayers()
    expect(list.map((player) => player.clientId)).toEqual(['remote-1', 'remote-2'])
    expect(list[0]?.displayX).toBe(100)
    expect(list[0]?.displayY).toBe(200)
  })

  it('smoothly interpolates display coordinates and converges toward the target', () => {
    const store = createRemotePlayerStore()
    store.applySnapshot([makeRemotePlayer({ hopHeight: 0, x: 100, y: 200 })], 'local-1')

    store.applySnapshot(
      [makeRemotePlayer({ hopHeight: 20, swingPhase: 0.25, vx: 120, x: 220, y: 260 })],
      'local-1'
    )

    const initial = store.getPlayers()[0]
    expect(initial?.displayX).toBe(100)
    expect(initial?.displayY).toBe(200)
    expect(initial?.swingTimerSec).toBeCloseTo(0.18, 5)

    store.step(0.05)
    const afterOneStep = store.getPlayers()[0]
    expect(afterOneStep?.displayX).toBeGreaterThan(100)
    expect(afterOneStep?.displayX).toBeLessThan(220)
    expect(afterOneStep?.displayY).toBeGreaterThan(200)
    expect(afterOneStep?.displayY).toBeLessThan(260)
    expect(afterOneStep?.displayHopHeight).toBeGreaterThan(0)
    expect(afterOneStep?.wobblePhase).toBeGreaterThan(0)
    expect(afterOneStep?.swingTimerSec).toBeLessThan(0.18)

    for (let i = 0; i < 20; i++) {
      store.step(0.05)
    }
    const converged = store.getPlayers()[0]
    expect(converged?.displayX).toBeCloseTo(220, 1)
    expect(converged?.displayY).toBeCloseTo(260, 1)
    expect(converged?.displayHopHeight).toBeCloseTo(20, 1)
  })

  it('snaps on location change and large teleports, and removes absent players', () => {
    const store = createRemotePlayerStore()
    store.applySnapshot([makeRemotePlayer({ clientId: 'c1', location: 'world', x: 0, y: 0 })], 'me')

    store.applySnapshot(
      [makeRemotePlayer({ clientId: 'c1', location: 'cave', x: 10, y: 20 })],
      'me'
    )
    expect(store.getPlayers()[0]?.displayX).toBe(10)
    expect(store.getPlayers()[0]?.displayY).toBe(20)

    store.applySnapshot(
      [makeRemotePlayer({ clientId: 'c1', location: 'cave', x: 900, y: 900 })],
      'me'
    )
    expect(store.getPlayers()[0]?.displayX).toBe(900)
    expect(store.getPlayers()[0]?.displayY).toBe(900)

    store.removePlayer('c1')
    expect(store.getPlayers()).toEqual([])
  })
})

describe('serverWsMessageSchema', () => {
  it('parses welcome, room_snapshot, event, and duel_snapshot messages', () => {
    const player = makeRemotePlayer()
    const duel = {
      countdownSec: 2.5,
      matchWinnerId: null,
      phase: 'fighting' as const,
      pickups: [
        {
          assetId: 'food-1',
          foodEffect: 'turbo' as const,
          id: 'pickup-1',
          kind: 'food' as const,
          opened: false,
          x: 320,
          y: 240
        }
      ],
      roundNumber: 1,
      roundWinnerId: null,
      scores: [
        {
          clientId: 'client-a',
          color: '#f5c423',
          hearts: 4,
          invulnUntilMs: 0,
          playerName: 'Noa',
          roundsWon: 1
        }
      ]
    }

    expect(
      serverWsMessageSchema.safeParse({
        clientId: 'client-a',
        code: 'AB12',
        color: '#f5c423',
        duel: null,
        isHost: true,
        mode: 'coop',
        players: [player],
        slotIndex: 0,
        type: 'welcome',
        worldSeed: 42
      }).success
    ).toBe(true)

    expect(
      serverWsMessageSchema.safeParse({
        hostClientId: 'client-a',
        players: [player],
        type: 'room_snapshot'
      }).success
    ).toBe(true)

    expect(
      serverWsMessageSchema.safeParse({
        event: {
          assetId: 'weapon-1',
          kind: 'projectile',
          projectileKind: 'fireball',
          vx: 300,
          vy: -100,
          x: 50,
          y: 60
        },
        fromClientId: 'client-b',
        type: 'event'
      }).success
    ).toBe(true)

    expect(
      serverWsMessageSchema.safeParse({
        duel,
        lastHit: {
          attackerId: 'client-a',
          knockX: 140,
          knockY: -80,
          targetId: 'client-b'
        },
        type: 'duel_snapshot'
      }).success
    ).toBe(true)
  })

  it('rejects malformed frames cleanly', () => {
    expect(serverWsMessageSchema.safeParse({ type: 'unknown' }).success).toBe(false)
    expect(
      serverWsMessageSchema.safeParse({
        clientId: 'c1',
        code: 'bad',
        type: 'welcome'
      }).success
    ).toBe(false)
  })
})
