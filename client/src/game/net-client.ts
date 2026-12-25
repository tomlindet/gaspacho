// Multiplayer REST helpers and reconnecting 20 Hz WebSocket client for co-op and duel rooms.
import {
  type ActiveRoomSummary,
  activeRoomSummarySchema,
  type ClientWsMessage,
  type CreateRoomInput,
  createRoomInputSchema,
  type MultiplayerEvent,
  NET_TICK_HZ,
  roomCodeSchema,
  type ServerWsMessage,
  serverWsMessageSchema
} from '@gaspacho/shared'
import { z } from 'zod'

export const NET_TICK_INTERVAL_MS = 1_000 / NET_TICK_HZ
export const RECONNECT_ATTEMPTS_MAX = 5

const ROOMS_FETCH_TIMEOUT_MS = 5_000
const RECONNECT_BASE_DELAY_MS = 500
const RECONNECT_MAX_DELAY_MS = 8_000

const activeRoomsResponseSchema = z.union([
  z.object({ rooms: z.array(activeRoomSummarySchema) }),
  z.array(activeRoomSummarySchema)
])

const createRoomResponseSchema = z.union([
  z.object({ room: activeRoomSummarySchema }),
  activeRoomSummarySchema
])

export type ConnectionStatus = 'connected' | 'connecting' | 'disconnected' | 'reconnecting'

export type LocalPlayerStatePayload = Omit<Extract<ClientWsMessage, { type: 'state' }>, 'type'>

export type MultiplayerClientOptions = {
  code: string
  playerId: string
  playerName: string
  heroAssetId: string | null
  endsAt: number
  onWelcome?: (message: Extract<ServerWsMessage, { type: 'welcome' }>) => void
  onRoomSnapshot?: (message: Extract<ServerWsMessage, { type: 'room_snapshot' }>) => void
  onPlayerLeft?: (message: Extract<ServerWsMessage, { type: 'player_left' }>) => void
  onEvent?: (message: Extract<ServerWsMessage, { type: 'event' }>) => void
  onDuelSnapshot?: (message: Extract<ServerWsMessage, { type: 'duel_snapshot' }>) => void
  onDuelEnded?: (message: Extract<ServerWsMessage, { type: 'duel_ended' }>) => void
  onError?: (message: Extract<ServerWsMessage, { type: 'error' }>) => void
  onConnectionChange?: (status: ConnectionStatus) => void
}

export type MultiplayerClient = {
  getStatus: () => ConnectionStatus
  getClientId: () => string | null
  sendState: (state: LocalPlayerStatePayload, nowMs?: number) => boolean
  sendEvent: (event: MultiplayerEvent) => boolean
  sendDuelHit: (targetClientId: string, damage: number, knockX: number, knockY: number) => boolean
  sendDuelPickup: (pickupId: string) => boolean
  sendDuelStart: () => boolean
  sendDuelRematch: () => boolean
  disconnect: () => void
}

/** Returns true when enough elapsed time has passed for the next 20 Hz state sync frame. */
export function shouldSendStateTick(nowMs: number, lastSentMs: number): boolean {
  if (!Number.isFinite(nowMs)) return false
  if (lastSentMs === Number.NEGATIVE_INFINITY) return true
  if (!Number.isFinite(lastSentMs)) return false
  return nowMs - lastSentMs >= NET_TICK_INTERVAL_MS
}

/** Fetches joinable multiplayer rooms, returning an empty list gracefully on any error. */
export async function fetchActiveRooms(): Promise<ActiveRoomSummary[]> {
  try {
    const response = await fetch('/api/rooms/active', {
      signal: AbortSignal.timeout(ROOMS_FETCH_TIMEOUT_MS)
    })
    if (!response.ok) {
      console.warn('[gaspacho:rooms] Failed to fetch active rooms', { status: response.status })
      return []
    }
    const body: unknown = await response.json().catch(() => null)
    const parsed = activeRoomsResponseSchema.safeParse(body)
    if (!parsed.success) {
      console.warn('[gaspacho:rooms] Unexpected active rooms payload')
      return []
    }
    return Array.isArray(parsed.data) ? parsed.data : parsed.data.rooms
  } catch (error) {
    console.warn('[gaspacho:rooms] Error fetching active rooms', error)
    return []
  }
}

/** Creates a new co-op or duel room on the Worker and returns its parsed summary or null. */
export async function createRoom(input: CreateRoomInput): Promise<ActiveRoomSummary | null> {
  const validatedInput = createRoomInputSchema.safeParse(input)
  if (!validatedInput.success) {
    console.warn('[gaspacho:rooms] Invalid room creation input')
    return null
  }

  try {
    const response = await fetch('/api/rooms', {
      body: JSON.stringify(validatedInput.data),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
      signal: AbortSignal.timeout(ROOMS_FETCH_TIMEOUT_MS)
    })
    if (!response.ok) {
      console.warn('[gaspacho:rooms] Failed to create room', { status: response.status })
      return null
    }
    const body: unknown = await response.json().catch(() => null)
    const parsed = createRoomResponseSchema.safeParse(body)
    if (!parsed.success) {
      console.warn('[gaspacho:rooms] Unexpected create room payload')
      return null
    }
    return 'room' in parsed.data ? parsed.data.room : parsed.data
  } catch (error) {
    console.warn('[gaspacho:rooms] Error creating room', error)
    return null
  }
}

/** Opens a managed WebSocket connection to a multiplayer room with backoff reconnects. */
export function createMultiplayerClient(opts: MultiplayerClientOptions): MultiplayerClient {
  let status: ConnectionStatus = 'connecting'
  let clientId: string | null = null
  let socket: WebSocket | null = null
  let intentionallyClosed = false
  let reconnectAttempts = 0
  let reconnectTimerId: ReturnType<typeof setTimeout> | null = null
  let lastStateSentMs = Number.NEGATIVE_INFINITY

  const parsedCode = roomCodeSchema.safeParse(opts.code)
  const roomCode = parsedCode.success ? parsedCode.data : null

  function setStatus(nextStatus: ConnectionStatus): void {
    if (status === nextStatus) return
    status = nextStatus
    opts.onConnectionChange?.(nextStatus)
  }

  function clearReconnectTimer(): void {
    if (reconnectTimerId !== null) {
      clearTimeout(reconnectTimerId)
      reconnectTimerId = null
    }
  }

  function sendJson(message: ClientWsMessage): boolean {
    if (socket?.readyState !== WebSocket.OPEN) return false
    try {
      socket.send(JSON.stringify(message))
      return true
    } catch (error) {
      console.warn('Multiplayer send failed:', error)
      return false
    }
  }

  function handleIncomingFrame(rawData: unknown): void {
    if (typeof rawData !== 'string') return
    let decoded: unknown
    try {
      decoded = JSON.parse(rawData)
    } catch {
      console.warn('Ignored malformed JSON WebSocket frame')
      return
    }

    const parsed = serverWsMessageSchema.safeParse(decoded)
    if (!parsed.success) {
      console.warn('Ignored unexpected WebSocket payload:', parsed.error.issues[0]?.message)
      return
    }

    const message = parsed.data
    switch (message.type) {
      case 'welcome':
        clientId = message.clientId
        opts.onWelcome?.(message)
        return
      case 'room_snapshot':
        opts.onRoomSnapshot?.(message)
        return
      case 'player_left':
        opts.onPlayerLeft?.(message)
        return
      case 'event':
        opts.onEvent?.(message)
        return
      case 'duel_snapshot':
        opts.onDuelSnapshot?.(message)
        return
      case 'duel_ended':
        opts.onDuelEnded?.(message)
        return
      case 'error':
        opts.onError?.(message)
        return
    }
  }

  function scheduleReconnect(): void {
    if (intentionallyClosed || reconnectTimerId !== null) return
    if (reconnectAttempts >= RECONNECT_ATTEMPTS_MAX) {
      setStatus('disconnected')
      return
    }

    const delayMs = Math.min(
      RECONNECT_MAX_DELAY_MS,
      RECONNECT_BASE_DELAY_MS * 2 ** reconnectAttempts
    )
    reconnectAttempts += 1
    setStatus('reconnecting')
    reconnectTimerId = setTimeout(() => {
      reconnectTimerId = null
      connect()
    }, delayMs)
  }

  function connect(): void {
    if (intentionallyClosed) return
    if (!roomCode || typeof window === 'undefined') {
      setStatus('disconnected')
      return
    }

    setStatus(reconnectAttempts > 0 ? 'reconnecting' : 'connecting')

    const wsUrl = buildRoomWsUrl(roomCode)
    let nextSocket: WebSocket
    try {
      nextSocket = new WebSocket(wsUrl)
    } catch (error) {
      console.warn('Failed to open multiplayer WebSocket:', error)
      scheduleReconnect()
      return
    }

    socket = nextSocket

    nextSocket.addEventListener('open', () => {
      if (socket !== nextSocket || intentionallyClosed) {
        nextSocket.close()
        return
      }
      reconnectAttempts = 0
      lastStateSentMs = Number.NEGATIVE_INFINITY
      setStatus('connected')
      sendJson({
        endsAt: Math.round(opts.endsAt),
        heroAssetId: opts.heroAssetId,
        playerId: opts.playerId,
        playerName: opts.playerName.trim() || 'Joueur',
        type: 'join'
      })
    })

    nextSocket.addEventListener('message', (event) => {
      if (socket !== nextSocket) return
      handleIncomingFrame(event.data)
    })

    nextSocket.addEventListener('close', () => {
      if (socket !== nextSocket) return
      socket = null
      if (intentionallyClosed) {
        setStatus('disconnected')
      } else {
        scheduleReconnect()
      }
    })

    nextSocket.addEventListener('error', () => {
      if (socket !== nextSocket) return
      console.warn('Multiplayer WebSocket encountered an error')
    })
  }

  function disconnect(): void {
    if (intentionallyClosed) return
    intentionallyClosed = true
    clearReconnectTimer()
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', handlePageHide)
    }
    if (socket) {
      const activeSocket = socket
      socket = null
      try {
        activeSocket.close()
      } catch {
        // Ignore teardown errors on already closing sockets.
      }
    }
    setStatus('disconnected')
  }

  function handlePageHide(): void {
    disconnect()
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', handlePageHide)
  }

  connect()

  return {
    disconnect,
    getClientId: () => clientId,
    getStatus: () => status,
    sendDuelHit: (targetClientId, damage, knockX, knockY) =>
      sendJson({
        damage: Math.max(1, Math.min(2, Math.round(damage))),
        knockX,
        knockY,
        targetClientId,
        type: 'duel_hit'
      }),
    sendDuelPickup: (pickupId) => sendJson({ pickupId, type: 'duel_pickup' }),
    sendDuelRematch: () => sendJson({ type: 'duel_rematch' }),
    sendDuelStart: () => sendJson({ type: 'duel_start' }),
    sendEvent: (event) => sendJson({ event, type: 'event' }),
    sendState: (state, nowMs = performance.now()) => {
      if (!shouldSendStateTick(nowMs, lastStateSentMs)) return false
      const sent = sendJson({ ...state, type: 'state' })
      if (sent) {
        lastStateSentMs = nowMs
      }
      return sent
    }
  }
}

function buildRoomWsUrl(roomCode: string): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${protocol}//${window.location.host}/api/rooms/${encodeURIComponent(roomCode)}/ws`
}
