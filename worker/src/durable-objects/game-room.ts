// Durable Objects for active room discovery (RoomLobbyDO) and 20 Hz rooms/duels (GameRoomDO).
import {
  type ActiveRoomSummary,
  activeRoomSummarySchema,
  type ClientWsMessage,
  clientWsMessageSchema,
  DUEL_ARENA_H,
  DUEL_ARENA_W,
  DUEL_HEARTS_MAX,
  DUEL_ROUNDS_TO_WIN,
  type DuelPickup,
  type DuelPlayerScore,
  type DuelSnapshot,
  FOOD_EFFECTS,
  type FoodEffect,
  PLAYER_SLOT_COLORS,
  PLAYERS_PER_ROOM_MAX,
  type RemotePlayerState,
  ROOM_JOIN_MIN_REMAINING_MS,
  roomCodeSchema,
  type RoomMode,
  roomModeSchema,
  type ServerWsMessage,
  WS_PAYLOAD_BYTES_MAX
} from '@gaspacho/shared'
import { z } from 'zod'

import type { WorkerBindings } from '../env.ts'

export const ROOM_LOBBY_NAME = 'global'
export const DUEL_INVULN_MS = 600
export const DUEL_COUNTDOWN_MS = 3_000
export const DUEL_ROUND_OVER_MS = 2_500
export const DUEL_PICKUP_INTERVAL_MS = 8_000
export const DUEL_PICKUPS_ACTIVE_MAX = 6
export const DUEL_PICKUPS_LIST_MAX = 24

const LOBBY_ROOMS_MAX = 200
const LOBBY_ROOMS_STORAGE_KEY = 'rooms'
const ARENA_PADDING_PX = 100
const ROOM_META_STORAGE_KEY = 'meta'
const DUEL_STORAGE_KEY = 'duel'
const DUEL_COUNTDOWN_END_STORAGE_KEY = 'countdownEndsAtMs'
const TEXT_ENCODER = new TextEncoder()

export const roomInitPayloadSchema = z.object({
  code: roomCodeSchema,
  mode: roomModeSchema,
  hostPlayerId: z.string().min(1),
  hostPlayerName: z.string().trim().min(1).max(40),
  hostAvatarUrl: z.string().min(1).nullable().default(null),
  worldSeed: z.number().int(),
  endsAt: z.number().int()
})

export type RoomInitPayload = z.infer<typeof roomInitPayloadSchema>

const lobbyRemovePayloadSchema = z.object({
  code: roomCodeSchema
})

type RoomMeta = {
  code: string
  mode: RoomMode
  hostPlayerId: string
  hostPlayerName: string
  hostAvatarUrl: string | null
  worldSeed: number
  endsAt: number
}

type SocketAttachment = {
  clientId: string
  playerId: string
  playerName: string
  slotIndex: number
  color: string
  heroAssetId: string | null
  joined: boolean
}

export type DuelHitResult = {
  accepted: boolean
  duel: DuelSnapshot
  lastHit: {
    attackerId: string
    targetId: string
    knockX: number
    knockY: number
  } | null
  scheduleAlarmMs: number | null
}

export type DuelPickupResult = {
  accepted: boolean
  duel: DuelSnapshot
  pickup: DuelPickup | null
}

export type DuelAlarmResult = {
  duel: DuelSnapshot
  countdownEndsAtMs: number | null
  nextAlarmMs: number | null
}

type ConnectedClient = {
  ws: WebSocket
  state: RemotePlayerState
}

/**
 * Pure filter returning only joinable rooms with open seats and enough remaining time.
 */
export function filterJoinableRooms(
  rooms: Iterable<ActiveRoomSummary>,
  nowMs: number
): ActiveRoomSummary[] {
  const active: ActiveRoomSummary[] = []
  for (const room of rooms) {
    const remainingMs = Math.max(0, room.endsAt - nowMs)
    if (remainingMs <= ROOM_JOIN_MIN_REMAINING_MS) {
      continue
    }
    if (room.playerCount <= 0 || room.playerCount >= room.maxPlayers) {
      continue
    }
    active.push({ ...room, remainingMs })
  }
  active.sort((a, b) => b.remainingMs - a.remainingMs)
  return active
}

/**
 * Picks the lowest free player slot in [0, PLAYERS_PER_ROOM_MAX - 1].
 */
export function allocateLowestSlot(takenSlots: ReadonlySet<number>): number | null {
  for (let slot = 0; slot < PLAYERS_PER_ROOM_MAX; slot++) {
    if (!takenSlots.has(slot)) {
      return slot
    }
  }
  return null
}

/**
 * Builds the initial waiting duel snapshot.
 */
export function createInitialDuelState(): DuelSnapshot {
  return {
    phase: 'waiting',
    roundNumber: 1,
    countdownSec: 0,
    roundWinnerId: null,
    matchWinnerId: null,
    scores: [],
    pickups: []
  }
}

/**
 * Adds a player to the duel scoreboard if not already present.
 */
export function addDuelPlayer(
  duel: DuelSnapshot,
  clientId: string,
  playerName: string,
  color: string
): DuelSnapshot {
  if (duel.scores.some((score) => score.clientId === clientId)) {
    return duel
  }
  const nextScore: DuelPlayerScore = {
    clientId,
    playerName,
    color,
    hearts: DUEL_HEARTS_MAX,
    roundsWon: 0,
    invulnUntilMs: 0
  }
  return {
    ...duel,
    scores: [...duel.scores, nextScore]
  }
}

/**
 * Removes a player from the duel scoreboard and reverts to waiting if fewer than 2 remain.
 */
export function removeDuelPlayer(duel: DuelSnapshot, clientId: string): DuelSnapshot {
  const scores = duel.scores.filter((score) => score.clientId !== clientId)
  if (scores.length < 2 && duel.phase !== 'waiting' && duel.phase !== 'match_over') {
    return {
      ...duel,
      phase: 'waiting',
      countdownSec: 0,
      roundWinnerId: null,
      scores
    }
  }
  return {
    ...duel,
    scores
  }
}

/**
 * Transitions a waiting duel into the countdown phase.
 */
export function startDuelCountdown(
  duel: DuelSnapshot,
  nowMs: number
): { duel: DuelSnapshot; countdownEndsAtMs: number; nextAlarmMs: number } {
  const countdownEndsAtMs = nowMs + DUEL_COUNTDOWN_MS
  return {
    duel: {
      ...duel,
      phase: 'countdown',
      countdownSec: Math.ceil(DUEL_COUNTDOWN_MS / 1_000),
      roundWinnerId: null,
      matchWinnerId: null,
      pickups: [],
      scores: duel.scores.map((score) => ({
        ...score,
        hearts: DUEL_HEARTS_MAX,
        invulnUntilMs: 0
      }))
    },
    countdownEndsAtMs,
    nextAlarmMs: nowMs + 1_000
  }
}

/**
 * Applies an authoritative duel hit respecting fighting phase and 600 ms i-frames.
 */
export function applyDuelHit(
  duel: DuelSnapshot,
  attackerClientId: string,
  targetClientId: string,
  damage: number,
  knockX: number,
  knockY: number,
  nowMs: number
): DuelHitResult {
  if (duel.phase !== 'fighting' || attackerClientId === targetClientId) {
    return { accepted: false, duel, lastHit: null, scheduleAlarmMs: null }
  }
  const attackerExists = duel.scores.some((score) => score.clientId === attackerClientId)
  const targetIndex = duel.scores.findIndex((score) => score.clientId === targetClientId)
  const target = targetIndex >= 0 ? duel.scores[targetIndex] : undefined
  if (!attackerExists || !target || target.hearts <= 0) {
    return { accepted: false, duel, lastHit: null, scheduleAlarmMs: null }
  }
  if (nowMs < target.invulnUntilMs) {
    return { accepted: false, duel, lastHit: null, scheduleAlarmMs: null }
  }

  const nextScores = duel.scores.map((score, index) => {
    if (index !== targetIndex) {
      return score
    }
    return {
      ...score,
      hearts: Math.max(0, score.hearts - damage),
      invulnUntilMs: nowMs + DUEL_INVULN_MS
    }
  })

  const lastHit = {
    attackerId: attackerClientId,
    targetId: targetClientId,
    knockX,
    knockY
  }

  const survivors = nextScores.filter((score) => score.hearts > 0)
  if (nextScores.length >= 2 && survivors.length === 1) {
    const winner = survivors[0]
    if (winner) {
      const awardedScores = nextScores.map((score) =>
        score.clientId === winner.clientId ? { ...score, roundsWon: score.roundsWon + 1 } : score
      )
      const winnerRounds = winner.roundsWon + 1
      if (winnerRounds >= DUEL_ROUNDS_TO_WIN) {
        return {
          accepted: true,
          duel: {
            ...duel,
            phase: 'match_over',
            roundWinnerId: winner.clientId,
            matchWinnerId: winner.clientId,
            scores: awardedScores
          },
          lastHit,
          scheduleAlarmMs: null
        }
      }
      return {
        accepted: true,
        duel: {
          ...duel,
          phase: 'round_over',
          roundWinnerId: winner.clientId,
          scores: awardedScores
        },
        lastHit,
        scheduleAlarmMs: nowMs + DUEL_ROUND_OVER_MS
      }
    }
  }

  if (survivors.length === 0) {
    return {
      accepted: true,
      duel: {
        ...duel,
        phase: 'round_over',
        roundWinnerId: null,
        scores: nextScores
      },
      lastHit,
      scheduleAlarmMs: nowMs + DUEL_ROUND_OVER_MS
    }
  }

  return {
    accepted: true,
    duel: {
      ...duel,
      scores: nextScores
    },
    lastHit,
    scheduleAlarmMs: null
  }
}

/**
 * Authoritatively claims an unopened pickup so two players cannot collect the same item.
 */
export function applyDuelPickup(
  duel: DuelSnapshot,
  clientId: string,
  pickupId: string
): DuelPickupResult {
  if (duel.phase !== 'fighting') {
    return { accepted: false, duel, pickup: null }
  }
  const scorer = duel.scores.find((score) => score.clientId === clientId)
  if (!scorer || scorer.hearts <= 0) {
    return { accepted: false, duel, pickup: null }
  }
  const target = duel.pickups.find((pickup) => pickup.id === pickupId && !pickup.opened)
  if (!target) {
    return { accepted: false, duel, pickup: null }
  }

  const nextPickups = duel.pickups.map((pickup) =>
    pickup.id === pickupId ? { ...pickup, opened: true } : pickup
  )
  return {
    accepted: true,
    duel: { ...duel, pickups: nextPickups },
    pickup: { ...target, opened: true }
  }
}

/**
 * Resets scores and rounds for a fresh rematch.
 */
export function applyDuelRematch(
  duel: DuelSnapshot,
  nowMs: number
): { duel: DuelSnapshot; countdownEndsAtMs: number | null; nextAlarmMs: number | null } {
  const resetDuel: DuelSnapshot = {
    phase: 'waiting',
    roundNumber: 1,
    countdownSec: 0,
    roundWinnerId: null,
    matchWinnerId: null,
    scores: duel.scores.map((score) => ({
      ...score,
      hearts: DUEL_HEARTS_MAX,
      roundsWon: 0,
      invulnUntilMs: 0
    })),
    pickups: []
  }

  if (resetDuel.scores.length >= 2) {
    return startDuelCountdown(resetDuel, nowMs)
  }
  return { duel: resetDuel, countdownEndsAtMs: null, nextAlarmMs: null }
}

/**
 * Advances timed duel state transitions when the Durable Object alarm fires.
 */
export function advanceDuelAlarm(
  duel: DuelSnapshot,
  countdownEndsAtMs: number | null,
  nowMs: number,
  spawnPickups: (count: number) => DuelPickup[]
): DuelAlarmResult {
  switch (duel.phase) {
    case 'countdown': {
      const targetEndMs = countdownEndsAtMs ?? nowMs
      if (nowMs >= targetEndMs) {
        const initialPickups = spawnPickups(2).slice(0, DUEL_PICKUPS_LIST_MAX)
        return {
          duel: {
            ...duel,
            phase: 'fighting',
            countdownSec: 0,
            pickups: initialPickups,
            scores: duel.scores.map((score) => ({
              ...score,
              hearts: DUEL_HEARTS_MAX,
              invulnUntilMs: 0
            }))
          },
          countdownEndsAtMs: null,
          nextAlarmMs: nowMs + DUEL_PICKUP_INTERVAL_MS
        }
      }
      const remainingSec = Math.max(1, Math.ceil((targetEndMs - nowMs) / 1_000))
      return {
        duel: { ...duel, countdownSec: remainingSec },
        countdownEndsAtMs: targetEndMs,
        nextAlarmMs: nowMs + Math.min(1_000, targetEndMs - nowMs)
      }
    }
    case 'round_over': {
      const nextRoundDuel: DuelSnapshot = {
        ...duel,
        roundNumber: duel.roundNumber + 1,
        roundWinnerId: null,
        pickups: [],
        scores: duel.scores.map((score) => ({
          ...score,
          hearts: DUEL_HEARTS_MAX,
          invulnUntilMs: 0
        }))
      }
      if (nextRoundDuel.scores.length >= 2) {
        return startDuelCountdown(nextRoundDuel, nowMs)
      }
      return {
        duel: { ...nextRoundDuel, phase: 'waiting', countdownSec: 0 },
        countdownEndsAtMs: null,
        nextAlarmMs: null
      }
    }
    case 'fighting': {
      const activeCount = duel.pickups.filter((pickup) => !pickup.opened).length
      let nextPickups = duel.pickups
      if (activeCount < DUEL_PICKUPS_ACTIVE_MAX) {
        const [fresh] = spawnPickups(1)
        if (fresh) {
          // Prune opened pickups first so the array never exceeds the schema cap.
          const trimmed =
            nextPickups.length >= DUEL_PICKUPS_LIST_MAX
              ? dropOldestOpenedPickup(nextPickups)
              : nextPickups
          if (trimmed.length < DUEL_PICKUPS_LIST_MAX) {
            nextPickups = [...trimmed, fresh]
          }
        }
      }
      return {
        duel: { ...duel, pickups: nextPickups },
        countdownEndsAtMs: null,
        nextAlarmMs: nowMs + DUEL_PICKUP_INTERVAL_MS
      }
    }
    case 'waiting':
    case 'match_over':
      return { duel, countdownEndsAtMs: null, nextAlarmMs: null }
  }
}

/**
 * Generates a single chest or food pickup placed safely inside the duel arena bounds.
 */
export function generateRandomDuelPickup(id: string): DuelPickup {
  const isFood = Math.random() < 0.55
  const x = ARENA_PADDING_PX + Math.random() * (DUEL_ARENA_W - ARENA_PADDING_PX * 2)
  const y = ARENA_PADDING_PX + Math.random() * (DUEL_ARENA_H - ARENA_PADDING_PX * 2)
  const foodEffect: FoodEffect | null = isFood
    ? (FOOD_EFFECTS[Math.floor(Math.random() * FOOD_EFFECTS.length)] ?? 'turbo')
    : null
  return {
    id,
    kind: isFood ? 'food' : 'chest',
    x: Math.round(x),
    y: Math.round(y),
    assetId: null,
    foodEffect,
    opened: false
  }
}

function dropOldestOpenedPickup(pickups: DuelPickup[]): DuelPickup[] {
  const index = pickups.findIndex((pickup) => pickup.opened)
  if (index === -1) {
    return pickups.slice(1)
  }
  return [...pickups.slice(0, index), ...pickups.slice(index + 1)]
}

function defaultSpawnPosition(mode: RoomMode, slotIndex: number): { x: number; y: number } {
  if (mode === 'coop') {
    return { x: slotIndex * 48, y: 0 }
  }
  const corners = [
    { x: 200, y: DUEL_ARENA_H / 2 },
    { x: DUEL_ARENA_W - 200, y: DUEL_ARENA_H / 2 },
    { x: DUEL_ARENA_W / 2, y: 180 },
    { x: DUEL_ARENA_W / 2, y: DUEL_ARENA_H - 180 }
  ]
  return corners[slotIndex] ?? { x: DUEL_ARENA_W / 2, y: DUEL_ARENA_H / 2 }
}

function safeSendJson(ws: WebSocket, payload: ServerWsMessage): void {
  try {
    ws.send(JSON.stringify(payload))
  } catch (error) {
    console.warn('Failed to send WebSocket message', { error })
  }
}

function messageByteLength(raw: ArrayBuffer | string): number {
  if (typeof raw === 'string') {
    return TEXT_ENCODER.encode(raw).byteLength
  }
  return raw.byteLength
}

function parseClientMessage(raw: ArrayBuffer | string): {
  error?: { code: string; message: string }
  message?: ClientWsMessage
} {
  if (messageByteLength(raw) > WS_PAYLOAD_BYTES_MAX) {
    return {
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Message exceeds maximum payload size'
      }
    }
  }

  let text: string
  if (typeof raw === 'string') {
    text = raw
  } else {
    text = new TextDecoder().decode(raw)
  }

  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { error: { code: 'INVALID_JSON', message: 'Message must be valid JSON' } }
  }

  const parsed = clientWsMessageSchema.safeParse(json)
  if (!parsed.success) {
    return { error: { code: 'INVALID_MESSAGE', message: 'Message failed schema validation' } }
  }
  return { message: parsed.data }
}

/**
 * Persistent lobby directory tracking active joinable rooms across the Worker.
 */
export class RoomLobbyDO {
  private readonly ctx: DurableObjectState | undefined
  private readonly rooms = new Map<string, ActiveRoomSummary>()
  private hydrated = false

  constructor(ctx?: DurableObjectState) {
    this.ctx = ctx
  }

  async fetch(request: Request): Promise<Response> {
    await this.ensureHydrated()
    const url = new URL(request.url)
    const nowMs = Date.now()

    if (request.method === 'GET' && url.pathname === '/active') {
      if (this.pruneExpired(nowMs)) {
        await this.persistRooms()
      }
      const rooms = filterJoinableRooms(this.rooms.values(), nowMs)
      return Response.json({ rooms })
    }

    if (request.method === 'POST' && url.pathname === '/upsert') {
      const body: unknown = await request.json().catch(() => null)
      const parsed = activeRoomSummarySchema.safeParse(body)
      if (!parsed.success) {
        return Response.json({ error: 'Invalid room summary' }, { status: 400 })
      }
      this.pruneExpired(nowMs)
      if (!this.rooms.has(parsed.data.code) && this.rooms.size >= LOBBY_ROOMS_MAX) {
        const oldestKey = this.rooms.keys().next().value
        if (oldestKey !== undefined) {
          this.rooms.delete(oldestKey)
        }
      }
      this.rooms.set(parsed.data.code, parsed.data)
      await this.persistRooms()
      return Response.json({ ok: true })
    }

    if (request.method === 'POST' && url.pathname === '/remove') {
      const body: unknown = await request.json().catch(() => null)
      const parsed = lobbyRemovePayloadSchema.safeParse(body)
      if (!parsed.success) {
        return Response.json({ error: 'Invalid room code' }, { status: 400 })
      }
      if (this.rooms.delete(parsed.data.code)) {
        await this.persistRooms()
      }
      return Response.json({ ok: true })
    }

    return Response.json({ error: 'Not found' }, { status: 404 })
  }

  private async ensureHydrated(): Promise<void> {
    if (this.hydrated) {
      return
    }
    this.hydrated = true
    if (!this.ctx?.storage) {
      return
    }
    const stored = await this.ctx.storage.get(LOBBY_ROOMS_STORAGE_KEY)
    if (!Array.isArray(stored)) {
      return
    }
    for (const entry of stored) {
      const parsed = activeRoomSummarySchema.safeParse(entry)
      if (parsed.success) {
        this.rooms.set(parsed.data.code, parsed.data)
      }
    }
  }

  private async persistRooms(): Promise<void> {
    if (!this.ctx?.storage) {
      return
    }
    await this.ctx.storage.put(LOBBY_ROOMS_STORAGE_KEY, Array.from(this.rooms.values()))
  }

  private pruneExpired(nowMs: number): boolean {
    let changed = false
    for (const [code, room] of this.rooms) {
      if (room.endsAt <= nowMs || room.playerCount <= 0) {
        this.rooms.delete(code)
        changed = true
      }
    }
    return changed
  }
}

/**
 * Hibernatable WebSocket room coordinator supporting 2–4 player co-op and authoritative duels.
 */
export class GameRoomDO {
  private readonly ctx: DurableObjectState
  private readonly env: WorkerBindings
  private hydrated = false
  private meta: RoomMeta | null = null
  private duel: DuelSnapshot | null = null
  private countdownEndsAtMs: number | null = null
  private readonly completedDuelPairs = new Set<string>()
  private hostClientId: string | null = null
  private readonly clients = new Map<string, ConnectedClient>()

  constructor(ctx: DurableObjectState, env: WorkerBindings) {
    this.ctx = ctx
    this.env = env
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)

    if (request.method === 'POST' && url.pathname === '/init') {
      const body: unknown = await request.json().catch(() => null)
      const parsed = roomInitPayloadSchema.safeParse(body)
      if (!parsed.success) {
        return Response.json({ error: 'Invalid room init payload' }, { status: 400 })
      }
      this.meta = {
        code: parsed.data.code,
        mode: parsed.data.mode,
        hostPlayerId: parsed.data.hostPlayerId,
        hostPlayerName: parsed.data.hostPlayerName,
        hostAvatarUrl: parsed.data.hostAvatarUrl,
        worldSeed: parsed.data.worldSeed,
        endsAt: parsed.data.endsAt
      }
      this.duel = parsed.data.mode === 'duel' ? createInitialDuelState() : null
      this.countdownEndsAtMs = null
      this.hydrated = true

      await this.ctx.storage.put(ROOM_META_STORAGE_KEY, this.meta)
      if (this.duel) {
        await this.ctx.storage.put(DUEL_STORAGE_KEY, this.duel)
      } else {
        await this.ctx.storage.delete(DUEL_STORAGE_KEY)
      }
      await this.ctx.storage.delete(DUEL_COUNTDOWN_END_STORAGE_KEY)
      return Response.json({ ok: true })
    }

    if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
      await this.ensureHydrated()
      const pair = new WebSocketPair()
      const clientSocket = pair[0]
      const serverSocket = pair[1]

      const pendingAttachment: SocketAttachment = {
        clientId: crypto.randomUUID(),
        playerId: '',
        playerName: '',
        slotIndex: 0,
        color: PLAYER_SLOT_COLORS[0],
        heroAssetId: null,
        joined: false
      }
      serverSocket.serializeAttachment(pendingAttachment)
      this.ctx.acceptWebSocket(serverSocket)

      return new Response(null, { status: 101, webSocket: clientSocket })
    }

    return Response.json({ error: 'Not found' }, { status: 404 })
  }

  async webSocketMessage(ws: WebSocket, rawMessage: ArrayBuffer | string): Promise<void> {
    await this.ensureHydrated()
    const parsed = parseClientMessage(rawMessage)
    if (parsed.error) {
      safeSendJson(ws, {
        type: 'error',
        code: parsed.error.code,
        message: parsed.error.message
      })
      return
    }
    const message = parsed.message
    if (!message) {
      return
    }

    const attachment = ws.deserializeAttachment() as SocketAttachment | null
    if (!attachment) {
      safeSendJson(ws, {
        type: 'error',
        code: 'INVALID_SESSION',
        message: 'Socket attachment missing'
      })
      return
    }

    switch (message.type) {
      case 'join':
        await this.handleJoin(ws, attachment, message)
        return
      case 'state':
        this.handleState(attachment, message)
        return
      case 'event':
        this.handleEvent(attachment, message)
        return
      case 'duel_start':
        await this.handleDuelStart(attachment)
        return
      case 'duel_hit':
        await this.handleDuelHit(attachment, message)
        return
      case 'duel_pickup':
        await this.handleDuelPickup(attachment, message)
        return
      case 'duel_rematch':
        await this.handleDuelRematch()
        return
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    await this.ensureHydrated()
    await this.handleDisconnect(ws)
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.ensureHydrated()
    await this.handleDisconnect(ws)
  }

  async alarm(): Promise<void> {
    await this.ensureHydrated()
    if (!this.duel) {
      return
    }
    if (this.meta?.mode === 'coop' && this.duel.phase === 'match_over') {
      const winnerClientId = this.duel.matchWinnerId
      const participantPlayerIds = this.duel.scores
        .map((score) => this.clients.get(score.clientId)?.state.playerId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
      for (let i = 0; i < participantPlayerIds.length; i++) {
        for (let j = i + 1; j < participantPlayerIds.length; j++) {
          const a = participantPlayerIds[i]
          const b = participantPlayerIds[j]
          if (a && b) {
            this.completedDuelPairs.add(a < b ? `${a}::${b}` : `${b}::${a}`)
          }
        }
      }
      this.duel = null
      this.countdownEndsAtMs = null
      await this.persistDuelState()
      this.broadcast({
        type: 'duel_ended',
        winnerClientId
      })
      return
    }
    const nowMs = Date.now()
    const result = advanceDuelAlarm(this.duel, this.countdownEndsAtMs, nowMs, (count) =>
      Array.from({ length: count }, () => generateRandomDuelPickup(crypto.randomUUID()))
    )
    this.duel = result.duel
    this.countdownEndsAtMs = result.countdownEndsAtMs
    await this.persistDuelState()
    if (result.nextAlarmMs !== null) {
      await this.ctx.storage.setAlarm(result.nextAlarmMs)
    }
    this.broadcast({
      type: 'duel_snapshot',
      duel: this.duel,
      lastHit: null
    })
  }

  private async ensureHydrated(): Promise<void> {
    if (this.hydrated) {
      return
    }
    this.meta = (await this.ctx.storage.get<RoomMeta>(ROOM_META_STORAGE_KEY)) ?? null
    this.duel = (await this.ctx.storage.get<DuelSnapshot>(DUEL_STORAGE_KEY)) ?? null
    this.countdownEndsAtMs =
      (await this.ctx.storage.get<number>(DUEL_COUNTDOWN_END_STORAGE_KEY)) ?? null

    this.clients.clear()
    this.hostClientId = null
    let lowestSlot = Number.POSITIVE_INFINITY
    for (const ws of this.ctx.getWebSockets()) {
      const attachment = ws.deserializeAttachment() as SocketAttachment | null
      if (!attachment?.joined) {
        continue
      }
      const pos = defaultSpawnPosition(this.meta?.mode ?? 'coop', attachment.slotIndex)
      this.clients.set(attachment.clientId, {
        ws,
        state: {
          clientId: attachment.clientId,
          playerId: attachment.playerId,
          playerName: attachment.playerName,
          slotIndex: attachment.slotIndex,
          color: attachment.color,
          heroAssetId: attachment.heroAssetId,
          x: pos.x,
          y: pos.y,
          vx: 0,
          vy: 0,
          facingX: 1,
          hopHeight: 0,
          location: 'world',
          weaponAssetId: null,
          swingPhase: 0,
          mountAssetId: null,
          foodEffect: null,
          hasCrown: false
        }
      })
      if (attachment.slotIndex < lowestSlot) {
        lowestSlot = attachment.slotIndex
        this.hostClientId = attachment.clientId
      }
    }
    this.hydrated = true
  }

  private async handleJoin(
    ws: WebSocket,
    attachment: SocketAttachment,
    message: Extract<ClientWsMessage, { type: 'join' }>
  ): Promise<void> {
    if (attachment.joined && this.clients.has(attachment.clientId)) {
      return
    }

    if (this.clients.size >= PLAYERS_PER_ROOM_MAX) {
      safeSendJson(ws, {
        type: 'error',
        code: 'ROOM_FULL',
        message: 'Room is full'
      })
      try {
        ws.close(1008, 'Room is full')
      } catch {
        // Socket may already be closing.
      }
      return
    }

    const takenSlots = new Set<number>()
    for (const client of this.clients.values()) {
      takenSlots.add(client.state.slotIndex)
    }
    const slotIndex = allocateLowestSlot(takenSlots)
    if (slotIndex === null) {
      safeSendJson(ws, { type: 'error', code: 'ROOM_FULL', message: 'Room is full' })
      try {
        ws.close(1008, 'Room is full')
      } catch {
        // Socket may already be closing.
      }
      return
    }

    const color = PLAYER_SLOT_COLORS[slotIndex] ?? PLAYER_SLOT_COLORS[0]
    if (!this.meta) {
      this.meta = {
        code: 'ROOM',
        mode: 'coop',
        hostPlayerId: message.playerId,
        hostPlayerName: message.playerName,
        hostAvatarUrl: null,
        worldSeed: 1,
        endsAt: message.endsAt
      }
      await this.ctx.storage.put(ROOM_META_STORAGE_KEY, this.meta)
    }

    const isHost = this.hostClientId === null
    if (isHost) {
      this.hostClientId = attachment.clientId
    }

    const spawn = defaultSpawnPosition(this.meta.mode, slotIndex)
    const state: RemotePlayerState = {
      clientId: attachment.clientId,
      playerId: message.playerId,
      playerName: message.playerName,
      slotIndex,
      color,
      heroAssetId: message.heroAssetId,
      x: spawn.x,
      y: spawn.y,
      vx: 0,
      vy: 0,
      facingX: 1,
      hopHeight: 0,
      location: 'world',
      weaponAssetId: null,
      swingPhase: 0,
      mountAssetId: null,
      foodEffect: null,
      hasCrown: false
    }

    const updatedAttachment: SocketAttachment = {
      clientId: attachment.clientId,
      playerId: message.playerId,
      playerName: message.playerName,
      slotIndex,
      color,
      heroAssetId: message.heroAssetId,
      joined: true
    }
    ws.serializeAttachment(updatedAttachment)
    this.clients.set(attachment.clientId, { ws, state })

    if (this.meta.mode === 'duel') {
      const baseDuel = this.duel ?? createInitialDuelState()
      this.duel = addDuelPlayer(baseDuel, attachment.clientId, message.playerName, color)
      if (this.duel.phase === 'waiting' && this.duel.scores.length >= 2) {
        const started = startDuelCountdown(this.duel, Date.now())
        this.duel = started.duel
        this.countdownEndsAtMs = started.countdownEndsAtMs
        await this.ctx.storage.setAlarm(started.nextAlarmMs)
      }
      await this.persistDuelState()
    }

    const players = this.getPlayersSnapshot()
    safeSendJson(ws, {
      type: 'welcome',
      clientId: attachment.clientId,
      code: this.meta.code,
      mode: this.meta.mode,
      worldSeed: this.meta.worldSeed,
      slotIndex,
      color,
      isHost,
      players,
      duel: this.duel
    })

    this.broadcast({
      type: 'room_snapshot',
      players,
      hostClientId: this.hostClientId
    })
    if (this.duel) {
      this.broadcast({
        type: 'duel_snapshot',
        duel: this.duel,
        lastHit: null
      })
    }

    await this.syncLobby()
  }

  private handleState(
    attachment: SocketAttachment,
    message: Extract<ClientWsMessage, { type: 'state' }>
  ): void {
    const client = this.clients.get(attachment.clientId)
    if (!client) {
      return
    }
    client.state.x = message.x
    client.state.y = message.y
    client.state.vx = message.vx
    client.state.vy = message.vy
    client.state.facingX = message.facingX
    client.state.hopHeight = message.hopHeight
    client.state.location = message.location
    client.state.heroAssetId = message.heroAssetId
    client.state.weaponAssetId = message.weaponAssetId
    client.state.swingPhase = message.swingPhase
    client.state.mountAssetId = message.mountAssetId
    client.state.foodEffect = message.foodEffect
    client.state.hasCrown = message.hasCrown

    this.broadcast({
      type: 'room_snapshot',
      players: this.getPlayersSnapshot(),
      hostClientId: this.hostClientId
    })
  }

  private handleEvent(
    attachment: SocketAttachment,
    message: Extract<ClientWsMessage, { type: 'event' }>
  ): void {
    if (!this.clients.has(attachment.clientId)) {
      return
    }
    this.broadcast(
      {
        type: 'event',
        fromClientId: attachment.clientId,
        event: message.event
      },
      attachment.clientId
    )
  }

  private async handleDuelStart(attachment: SocketAttachment): Promise<void> {
    if (!this.meta || !this.clients.has(attachment.clientId)) {
      return
    }
    if (this.meta.mode === 'coop') {
      if (this.duel && this.duel.phase !== 'waiting') {
        return
      }
      if (this.clients.size < 2) {
        return
      }
      const connectedPlayerIds = [...this.clients.values()].map((entry) => entry.state.playerId)
      let hasFreshPair = false
      for (let i = 0; i < connectedPlayerIds.length && !hasFreshPair; i++) {
        for (let j = i + 1; j < connectedPlayerIds.length; j++) {
          const a = connectedPlayerIds[i]
          const b = connectedPlayerIds[j]
          if (a && b && !this.completedDuelPairs.has(a < b ? `${a}::${b}` : `${b}::${a}`)) {
            hasFreshPair = true
            break
          }
        }
      }
      if (!hasFreshPair) {
        return
      }
      let nextDuel = createInitialDuelState()
      for (const [clientId, entry] of this.clients.entries()) {
        nextDuel = addDuelPlayer(nextDuel, clientId, entry.state.playerName, entry.state.color)
      }
      const started = startDuelCountdown(nextDuel, Date.now())
      this.duel = started.duel
      this.countdownEndsAtMs = started.countdownEndsAtMs
      await this.persistDuelState()
      await this.ctx.storage.setAlarm(started.nextAlarmMs)
      this.broadcast({
        type: 'duel_snapshot',
        duel: this.duel,
        lastHit: null
      })
      return
    }
    if (!this.duel || attachment.clientId !== this.hostClientId || this.duel.phase !== 'waiting') {
      return
    }
    const started = startDuelCountdown(this.duel, Date.now())
    this.duel = started.duel
    this.countdownEndsAtMs = started.countdownEndsAtMs
    await this.persistDuelState()
    await this.ctx.storage.setAlarm(started.nextAlarmMs)
    this.broadcast({
      type: 'duel_snapshot',
      duel: this.duel,
      lastHit: null
    })
  }

  private async handleDuelHit(
    attachment: SocketAttachment,
    message: Extract<ClientWsMessage, { type: 'duel_hit' }>
  ): Promise<void> {
    if (!this.duel) {
      return
    }
    const nowMs = Date.now()
    const result = applyDuelHit(
      this.duel,
      attachment.clientId,
      message.targetClientId,
      message.damage,
      message.knockX,
      message.knockY,
      nowMs
    )
    if (!result.accepted) {
      return
    }
    this.duel = result.duel
    await this.persistDuelState()
    if (result.scheduleAlarmMs !== null) {
      await this.ctx.storage.setAlarm(result.scheduleAlarmMs)
    } else if (this.meta?.mode === 'coop' && this.duel.phase === 'match_over') {
      await this.ctx.storage.setAlarm(nowMs + 3_800)
    }
    this.broadcast({
      type: 'duel_snapshot',
      duel: this.duel,
      lastHit: result.lastHit
    })
  }

  private async handleDuelPickup(
    attachment: SocketAttachment,
    message: Extract<ClientWsMessage, { type: 'duel_pickup' }>
  ): Promise<void> {
    if (!this.duel) {
      return
    }
    const result = applyDuelPickup(this.duel, attachment.clientId, message.pickupId)
    if (!result.accepted) {
      return
    }
    this.duel = result.duel
    await this.persistDuelState()
    this.broadcast({
      type: 'duel_snapshot',
      duel: this.duel,
      lastHit: null
    })
  }

  private async handleDuelRematch(): Promise<void> {
    if (!this.duel) {
      return
    }
    if (this.duel.phase !== 'match_over' && this.duel.phase !== 'round_over') {
      return
    }
    const rematch = applyDuelRematch(this.duel, Date.now())
    this.duel = rematch.duel
    this.countdownEndsAtMs = rematch.countdownEndsAtMs
    await this.persistDuelState()
    if (rematch.nextAlarmMs !== null) {
      await this.ctx.storage.setAlarm(rematch.nextAlarmMs)
    }
    this.broadcast({
      type: 'duel_snapshot',
      duel: this.duel,
      lastHit: null
    })
  }

  private async handleDisconnect(ws: WebSocket): Promise<void> {
    const attachment = ws.deserializeAttachment() as SocketAttachment | null
    if (!attachment?.joined) {
      return
    }
    const removed = this.clients.delete(attachment.clientId)
    if (!removed) {
      return
    }

    if (this.hostClientId === attachment.clientId) {
      this.hostClientId = this.pickNextHostClientId()
    }

    if (this.duel) {
      this.duel = removeDuelPlayer(this.duel, attachment.clientId)
      if (this.duel.phase === 'waiting') {
        this.countdownEndsAtMs = null
      }
      await this.persistDuelState()
    }

    this.broadcast({ type: 'player_left', clientId: attachment.clientId })
    this.broadcast({
      type: 'room_snapshot',
      players: this.getPlayersSnapshot(),
      hostClientId: this.hostClientId
    })
    if (this.duel) {
      this.broadcast({
        type: 'duel_snapshot',
        duel: this.duel,
        lastHit: null
      })
    }

    if (this.clients.size === 0) {
      await this.ctx.storage.deleteAlarm()
      await this.removeFromLobby()
    } else {
      await this.syncLobby()
    }
  }

  private pickNextHostClientId(): string | null {
    let bestId: string | null = null
    let lowestSlot = Number.POSITIVE_INFINITY
    for (const [clientId, client] of this.clients) {
      if (client.state.slotIndex < lowestSlot) {
        lowestSlot = client.state.slotIndex
        bestId = clientId
      }
    }
    return bestId
  }

  private getPlayersSnapshot(): RemotePlayerState[] {
    return Array.from(this.clients.values())
      .map((client) => client.state)
      .sort((a, b) => a.slotIndex - b.slotIndex)
  }

  private broadcast(payload: ServerWsMessage, excludeClientId?: string): void {
    const encoded = JSON.stringify(payload)
    for (const [clientId, client] of this.clients) {
      if (clientId === excludeClientId) {
        continue
      }
      try {
        client.ws.send(encoded)
      } catch (error) {
        console.warn('Failed to broadcast to WebSocket client', { clientId, error })
      }
    }
  }

  private async persistDuelState(): Promise<void> {
    if (this.duel) {
      await this.ctx.storage.put(DUEL_STORAGE_KEY, this.duel)
    }
    if (this.countdownEndsAtMs !== null) {
      await this.ctx.storage.put(DUEL_COUNTDOWN_END_STORAGE_KEY, this.countdownEndsAtMs)
    } else {
      await this.ctx.storage.delete(DUEL_COUNTDOWN_END_STORAGE_KEY)
    }
  }

  private async syncLobby(): Promise<void> {
    if (!this.meta || !this.env.ROOM_LOBBY) {
      return
    }
    const summary: ActiveRoomSummary = {
      code: this.meta.code,
      mode: this.meta.mode,
      hostPlayerId: this.meta.hostPlayerId,
      hostPlayerName: this.meta.hostPlayerName,
      hostAvatarUrl: this.meta.hostAvatarUrl,
      worldSeed: this.meta.worldSeed,
      playerCount: this.clients.size,
      maxPlayers: PLAYERS_PER_ROOM_MAX,
      endsAt: this.meta.endsAt,
      remainingMs: Math.max(0, this.meta.endsAt - Date.now())
    }
    const lobby = this.env.ROOM_LOBBY.get(this.env.ROOM_LOBBY.idFromName(ROOM_LOBBY_NAME))
    try {
      await lobby.fetch('http://lobby/upsert', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(summary)
      })
    } catch (error) {
      console.warn('Failed to upsert room in lobby', { code: this.meta.code, error })
    }
  }

  private async removeFromLobby(): Promise<void> {
    if (!this.meta || !this.env.ROOM_LOBBY) {
      return
    }
    const lobby = this.env.ROOM_LOBBY.get(this.env.ROOM_LOBBY.idFromName(ROOM_LOBBY_NAME))
    try {
      await lobby.fetch('http://lobby/remove', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: this.meta.code })
      })
    } catch (error) {
      console.warn('Failed to remove room from lobby', { code: this.meta.code, error })
    }
  }
}
