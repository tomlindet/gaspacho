// Cloudflare Worker environment bindings shared across Hono route modules.

export type WorkerBindings = {
  DB: D1Database
  MEDIA: R2Bucket
  ADMIN_PASSCODE?: string
  LOGIN_RATE_LIMITER?: RateLimit
  GAME_ROOMS?: DurableObjectNamespace
  ROOM_LOBBY?: DurableObjectNamespace
  ANALYTICS?: Fetcher
  UMAMI_WEBSITE_ID?: string
}

export type AppEnv = {
  Bindings: WorkerBindings
}
