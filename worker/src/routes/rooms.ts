// Multiplayer room discovery, creation, and WebSocket upgrade routing backed by Durable Objects.
import {
  type ActiveRoomSummary,
  activeRoomSummarySchema,
  createRoomInputSchema,
  PLAYERS_PER_ROOM_MAX,
  ROOM_CODE_LEN,
  roomCodeSchema
} from '@gaspacho/shared'
import { Hono } from 'hono'
import { z } from 'zod'

import type { AppEnv } from '../env.ts'

import {
  filterJoinableRooms,
  ROOM_LOBBY_NAME,
  type RoomInitPayload
} from '../durable-objects/game-room.ts'
import { requireFamily } from './auth.ts'

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

const lobbyActiveResponseSchema = z.object({
  rooms: z.array(activeRoomSummarySchema)
})

export const roomRoutes = new Hono<AppEnv>()

roomRoutes.use('*', requireFamily)

roomRoutes.get('/active', async (c) => {
  if (!c.env.ROOM_LOBBY) {
    return c.json({ rooms: [] })
  }

  const lobby = c.env.ROOM_LOBBY.get(c.env.ROOM_LOBBY.idFromName(ROOM_LOBBY_NAME))
  const response = await lobby.fetch('http://lobby/active')
  if (!response.ok) {
    console.warn('Room lobby returned non-OK status', { status: response.status })
    return c.json({ rooms: [] })
  }

  const body: unknown = await response.json().catch(() => null)
  const parsed = lobbyActiveResponseSchema.safeParse(body)
  if (!parsed.success) {
    console.warn('Room lobby returned invalid payload')
    return c.json({ rooms: [] })
  }

  const rooms = filterJoinableRooms(parsed.data.rooms, Date.now())
  return c.json({ rooms })
})

roomRoutes.post('/', async (c) => {
  const body: unknown = await c.req.json().catch(() => null)
  const parsed = createRoomInputSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ error: 'Invalid room creation payload', code: 'INVALID_INPUT' }, 400)
  }

  const nowMs = Date.now()
  if (parsed.data.endsAt <= nowMs) {
    return c.json({ error: 'Session has already expired', code: 'ROOM_EXPIRED' }, 400)
  }

  if (!c.env.GAME_ROOMS || !c.env.ROOM_LOBBY) {
    return c.json({ error: 'Multiplayer rooms unavailable', code: 'ROOMS_UNAVAILABLE' }, 503)
  }

  const code = generateRoomCode()
  const initPayload: RoomInitPayload = {
    code,
    mode: parsed.data.mode,
    hostPlayerId: parsed.data.playerId,
    hostPlayerName: parsed.data.playerName,
    hostAvatarUrl: parsed.data.avatarUrl ?? null,
    worldSeed: parsed.data.worldSeed,
    endsAt: parsed.data.endsAt
  }

  const roomStub = c.env.GAME_ROOMS.get(c.env.GAME_ROOMS.idFromName(code))
  const initResponse = await roomStub.fetch('http://room/init', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(initPayload)
  })
  if (!initResponse.ok) {
    return c.json({ error: 'Failed to initialize room', code: 'ROOM_INIT_FAILED' }, 500)
  }

  const room: ActiveRoomSummary = {
    code,
    mode: parsed.data.mode,
    hostPlayerId: parsed.data.playerId,
    hostPlayerName: parsed.data.playerName,
    hostAvatarUrl: parsed.data.avatarUrl ?? null,
    worldSeed: parsed.data.worldSeed,
    playerCount: 1,
    maxPlayers: PLAYERS_PER_ROOM_MAX,
    endsAt: parsed.data.endsAt,
    remainingMs: Math.max(0, parsed.data.endsAt - nowMs)
  }

  const lobby = c.env.ROOM_LOBBY.get(c.env.ROOM_LOBBY.idFromName(ROOM_LOBBY_NAME))
  const upsertResponse = await lobby.fetch('http://lobby/upsert', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(room)
  })
  if (!upsertResponse.ok) {
    console.warn('Failed to register room in lobby', { code, status: upsertResponse.status })
  }

  return c.json({ room }, 201)
})

roomRoutes.get('/:code/ws', async (c) => {
  const parsedCode = roomCodeSchema.safeParse(c.req.param('code'))
  if (!parsedCode.success) {
    return c.json({ error: 'Invalid room code', code: 'INVALID_ROOM_CODE' }, 400)
  }

  const upgradeHeader = c.req.header('upgrade')
  if (upgradeHeader?.toLowerCase() !== 'websocket') {
    return c.json({ error: 'WebSocket upgrade required', code: 'UPGRADE_REQUIRED' }, 426)
  }

  if (!c.env.GAME_ROOMS) {
    return c.json({ error: 'Multiplayer rooms unavailable', code: 'ROOMS_UNAVAILABLE' }, 503)
  }

  const roomStub = c.env.GAME_ROOMS.get(c.env.GAME_ROOMS.idFromName(parsedCode.data))
  return roomStub.fetch(c.req.raw)
})

/**
 * Generates an unambiguous uppercase alphanumeric room code matching ROOM_CODE_LEN.
 */
export function generateRoomCode(): string {
  const randomBytes = new Uint8Array(ROOM_CODE_LEN)
  crypto.getRandomValues(randomBytes)
  let code = ''
  for (let index = 0; index < ROOM_CODE_LEN; index++) {
    const byte = randomBytes[index] ?? 0
    code += ROOM_CODE_ALPHABET[byte % ROOM_CODE_ALPHABET.length] ?? 'A'
  }
  return code
}
