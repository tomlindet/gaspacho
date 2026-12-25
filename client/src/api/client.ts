// Typed API fetch wrappers parsing Worker responses through @gaspacho/shared zod schemas.
import {
  type ActiveSession,
  activeSessionSchema,
  apiErrorSchema,
  type Asset,
  assetSchema,
  type AssetUpdateInput,
  type CreatePlayerInput,
  err,
  type GrantCoinsInput,
  ok,
  type Player,
  playerSchema,
  type Result,
  type SessionStatsDelta,
  type SourcePhoto,
  sourcePhotoSchema,
  type SourcePhotoUpdateInput,
  type UpdatePlayerInput
} from '@gaspacho/shared'
import { z } from 'zod'

async function requestJson<T>(
  url: string,
  schema: z.ZodType<T>,
  init?: RequestInit
): Promise<Result<T, string>> {
  try {
    const response = await fetch(url, init)
    const body: unknown = await response.json().catch(() => null)
    if (!response.ok) {
      const parsedError = apiErrorSchema.safeParse(body)
      return err(
        parsedError.success ? parsedError.data.error : `Request failed (${String(response.status)})`
      )
    }
    const parsed = schema.safeParse(body)
    if (!parsed.success) {
      return err('Unexpected response shape from server')
    }
    return ok(parsed.data)
  } catch (error) {
    return err(error instanceof Error ? error.message : 'Network error')
  }
}

export function fetchPlayers(): Promise<
  Result<{ familyUnlocked: boolean; players: Player[] }, string>
> {
  return requestJson(
    '/api/players',
    z.object({ familyUnlocked: z.boolean(), players: z.array(playerSchema) })
  )
}

export async function unlockFamily(passcode: string): Promise<Result<true, string>> {
  const res = await requestJson('/api/family/unlock', z.object({ unlocked: z.literal(true) }), {
    body: JSON.stringify({ passcode }),
    headers: { 'content-type': 'application/json' },
    method: 'POST'
  })
  return res.ok ? ok(true) : res
}

export async function lockFamily(): Promise<void> {
  await requestJson('/api/family/lock', z.object({ ok: z.boolean() }), {
    method: 'POST'
  })
}

export function fetchAssets(): Promise<Result<{ assets: Asset[] }, string>> {
  return requestJson('/api/assets', z.object({ assets: z.array(assetSchema) }))
}

export function startArcadeSession(playerId: string): Promise<Result<ActiveSession, string>> {
  return requestJson('/api/sessions/start', activeSessionSchema, {
    body: JSON.stringify({ playerId }),
    headers: { 'content-type': 'application/json' },
    method: 'POST'
  })
}

export function fetchCurrentSession(
  playerId: string
): Promise<Result<{ session: ActiveSession | null }, string>> {
  const params = new URLSearchParams({ playerId })
  return requestJson(
    `/api/sessions/current?${params.toString()}`,
    z.object({ session: activeSessionSchema.nullable() })
  )
}

export function reportSessionStats(
  sessionId: string,
  delta: SessionStatsDelta,
  options?: { keepalive?: boolean }
): Promise<Result<{ ok: boolean }, string>> {
  return requestJson(
    `/api/sessions/${encodeURIComponent(sessionId)}/stats`,
    z.object({ ok: z.boolean() }),
    {
      body: JSON.stringify(delta),
      headers: { 'content-type': 'application/json' },
      keepalive: options?.keepalive ?? false,
      method: 'POST'
    }
  )
}

export function adminLogin(passcode: string): Promise<Result<{ authenticated: boolean }, string>> {
  return requestJson('/api/admin/login', z.object({ authenticated: z.boolean() }), {
    body: JSON.stringify({ passcode }),
    headers: { 'content-type': 'application/json' },
    method: 'POST'
  })
}

export function fetchAdminMe(): Promise<Result<{ authenticated: boolean }, string>> {
  return requestJson('/api/admin/me', z.object({ authenticated: z.boolean() }))
}

export function createPlayer(
  input: CreatePlayerInput
): Promise<Result<{ player: Player }, string>> {
  return requestJson('/api/admin/players', z.object({ player: playerSchema }), {
    body: JSON.stringify(input),
    headers: { 'content-type': 'application/json' },
    method: 'POST'
  })
}

export function updatePlayer(
  playerId: string,
  input: UpdatePlayerInput
): Promise<Result<{ player: Player }, string>> {
  return requestJson(
    `/api/admin/players/${encodeURIComponent(playerId)}`,
    z.object({ player: playerSchema }),
    {
      body: JSON.stringify(input),
      headers: { 'content-type': 'application/json' },
      method: 'PATCH'
    }
  )
}

export function grantCoins(
  playerId: string,
  input: GrantCoinsInput
): Promise<Result<{ player: Player }, string>> {
  return requestJson(
    `/api/admin/players/${encodeURIComponent(playerId)}/coins`,
    z.object({ player: playerSchema }),
    {
      body: JSON.stringify(input),
      headers: { 'content-type': 'application/json' },
      method: 'POST'
    }
  )
}

export function uploadPlayerAvatar(
  playerId: string,
  blob: Blob,
  fileName: string
): Promise<Result<{ player: Player }, string>> {
  const formData = new FormData()
  formData.append('avatar', blob, fileName)
  return requestJson(
    `/api/admin/players/${encodeURIComponent(playerId)}/avatar`,
    z.object({ player: playerSchema }),
    {
      body: formData,
      method: 'POST'
    }
  )
}

export function deletePlayerAvatar(playerId: string): Promise<Result<{ player: Player }, string>> {
  return requestJson(
    `/api/admin/players/${encodeURIComponent(playerId)}/avatar`,
    z.object({ player: playerSchema }),
    { method: 'DELETE' }
  )
}

export function updateAsset(
  assetId: string,
  input: AssetUpdateInput
): Promise<Result<{ asset: Asset }, string>> {
  return requestJson(
    `/api/admin/assets/${encodeURIComponent(assetId)}`,
    z.object({ asset: assetSchema }),
    {
      body: JSON.stringify(input),
      headers: { 'content-type': 'application/json' },
      method: 'PATCH'
    }
  )
}

export function fetchAdminSourcePhotos(
  includeArchived = false
): Promise<Result<{ photos: SourcePhoto[] }, string>> {
  const params = new URLSearchParams({ includeArchived: String(includeArchived) })
  return requestJson(
    `/api/admin/source-photos?${params.toString()}`,
    z.object({ photos: z.array(sourcePhotoSchema) })
  )
}

export function uploadSourcePhoto(input: {
  blob: Blob
  fileName: string
  label: string
  widthPx: number
  heightPx: number
}): Promise<Result<{ photo: SourcePhoto }, string>> {
  const formData = new FormData()
  formData.append('photo', input.blob, input.fileName)
  formData.append('label', input.label)
  formData.append('widthPx', String(input.widthPx))
  formData.append('heightPx', String(input.heightPx))
  return requestJson('/api/admin/source-photos', z.object({ photo: sourcePhotoSchema }), {
    body: formData,
    method: 'POST'
  })
}

export function updateSourcePhoto(
  photoId: string,
  input: SourcePhotoUpdateInput
): Promise<Result<{ photo: SourcePhoto }, string>> {
  return requestJson(
    `/api/admin/source-photos/${encodeURIComponent(photoId)}`,
    z.object({ photo: sourcePhotoSchema }),
    {
      body: JSON.stringify(input),
      headers: { 'content-type': 'application/json' },
      method: 'PATCH'
    }
  )
}

export function replaceSourcePhotoImage(
  photoId: string,
  input: {
    blob: Blob
    fileName: string
    widthPx: number
    heightPx: number
  }
): Promise<Result<{ photo: SourcePhoto }, string>> {
  const formData = new FormData()
  formData.append('photo', input.blob, input.fileName)
  formData.append('widthPx', String(input.widthPx))
  formData.append('heightPx', String(input.heightPx))
  return requestJson(
    `/api/admin/source-photos/${encodeURIComponent(photoId)}/image`,
    z.object({ photo: sourcePhotoSchema }),
    {
      body: formData,
      method: 'PUT'
    }
  )
}
