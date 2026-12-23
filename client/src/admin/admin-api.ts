// Local fetch helpers for admin endpoints not yet exported by client/src/api/client.ts.
import {
  type AdminStatsResponse,
  adminStatsResponseSchema,
  apiErrorSchema,
  type Asset,
  assetSchema,
  err,
  FR,
  ok,
  type Player,
  playerSchema,
  type Result
} from '@gaspacho/shared'
import { z } from 'zod'

async function requestAdminJson<T>(
  url: string,
  schema: z.ZodType<T>,
  init?: RequestInit
): Promise<Result<T, string>> {
  try {
    const response = await fetch(url, init)
    const body: unknown = await response.json().catch(() => null)
    if (!response.ok) {
      const parsedError = apiErrorSchema.safeParse(body)
      return err(parsedError.success ? parsedError.data.error : FR.common.errorGeneric)
    }
    const parsed = schema.safeParse(body)
    if (!parsed.success) {
      return err(FR.common.errorGeneric)
    }
    return ok(parsed.data)
  } catch (error) {
    return err(error instanceof Error ? error.message : FR.common.errorGeneric)
  }
}

export function fetchAdminPlayers(
  includeArchived = true
): Promise<Result<{ players: Player[] }, string>> {
  const params = new URLSearchParams({ includeArchived: String(includeArchived) })
  return requestAdminJson(
    `/api/admin/players?${params.toString()}`,
    z.object({ players: z.array(playerSchema) })
  )
}

export function fetchAdminAssets(
  includeArchived = true
): Promise<Result<{ assets: Asset[] }, string>> {
  const params = new URLSearchParams({ includeArchived: String(includeArchived) })
  return requestAdminJson(
    `/api/admin/assets?${params.toString()}`,
    z.object({ assets: z.array(assetSchema) })
  )
}

export function adminLogout(): Promise<Result<{ ok: boolean }, string>> {
  return requestAdminJson('/api/admin/logout', z.object({ ok: z.boolean() }), {
    method: 'POST'
  })
}

export function fetchAdminStats(
  playerId?: string | null
): Promise<Result<AdminStatsResponse, string>> {
  const url = playerId
    ? `/api/admin/stats?${new URLSearchParams({ playerId }).toString()}`
    : '/api/admin/stats'
  return requestAdminJson(url, adminStatsResponseSchema)
}
