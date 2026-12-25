// Admin and family passcode cookie gates using Web Crypto HMAC-SHA256 and Hono signed cookies.
import { adminLoginInputSchema } from '@gaspacho/shared'
import { type Context, Hono, type MiddlewareHandler } from 'hono'
import { deleteCookie, getCookie, getSignedCookie, setCookie, setSignedCookie } from 'hono/cookie'

import type { AppEnv } from '../env.ts'

const ADMIN_COOKIE_NAME = 'gaspacho_admin'
const ADMIN_SESSION_TTL_SECONDS = 60 * 60 * 24 * 7
const ADMIN_SESSION_TTL_MS = ADMIN_SESSION_TTL_SECONDS * 1000
const FAMILY_COOKIE_NAME = 'gaspacho_family'
const FAMILY_COOKIE_VALUE = 'unlocked'
const FAMILY_SESSION_TTL_SECONDS = 60 * 60 * 24 * 365
const LOGIN_RATE_LIMIT_KEY = 'admin-login:global'
const FAMILY_UNLOCK_RATE_LIMIT_KEY = 'family-unlock:global'
const LOGIN_RATE_LIMIT_RETRY_AFTER_SECONDS = '60'
const NONCE_BYTES = 16
const TEXT_ENCODER = new TextEncoder()

export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const authenticated = await isAdminAuthenticated(c)
  if (!authenticated) {
    return c.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, 401)
  }
  await next()
  return undefined
}

export const requireFamily: MiddlewareHandler<AppEnv> = async (c, next) => {
  const unlocked = await isFamilyUnlocked(c)
  if (!unlocked) {
    return c.json({ error: 'Family unlock required', code: 'FAMILY_LOCKED' }, 401)
  }
  await next()
  return undefined
}

export const authRoutes = new Hono<AppEnv>()
export const familyAuthRoutes = new Hono<AppEnv>()

authRoutes.get('/me', async (c) => {
  const authenticated = await isAdminAuthenticated(c)
  return c.json({ authenticated })
})

authRoutes.post('/login', async (c) => {
  const configuredPasscode = c.env.ADMIN_PASSCODE
  if (!configuredPasscode) {
    return c.json({ error: 'Admin passcode is not configured', code: 'ADMIN_NOT_CONFIGURED' }, 503)
  }

  if (c.env.LOGIN_RATE_LIMITER) {
    // Global key per colo stops distributed brute-forcing of a short family PIN.
    const { success } = await c.env.LOGIN_RATE_LIMITER.limit({ key: LOGIN_RATE_LIMIT_KEY })
    if (!success) {
      c.header('Retry-After', LOGIN_RATE_LIMIT_RETRY_AFTER_SECONDS)
      return c.json({ error: 'Too many login attempts', code: 'RATE_LIMITED' }, 429)
    }
  }

  const body: unknown = await c.req.json().catch(() => null)
  const parsed = adminLoginInputSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ error: 'Invalid login payload', code: 'INVALID_INPUT' }, 400)
  }

  const matches = await verifyPasscodeConstantTime(parsed.data.passcode, configuredPasscode)
  if (!matches) {
    return c.json({ error: 'Invalid passcode', code: 'INVALID_PASSCODE' }, 401)
  }

  const token = await signAdminToken(configuredPasscode, Date.now() + ADMIN_SESSION_TTL_MS)
  setCookie(c, ADMIN_COOKIE_NAME, token, {
    httpOnly: true,
    maxAge: ADMIN_SESSION_TTL_SECONDS,
    path: '/',
    sameSite: 'Lax',
    secure: isHttpsRequest(c.req.url)
  })

  return c.json({ authenticated: true })
})

authRoutes.post('/logout', (c) => {
  deleteCookie(c, ADMIN_COOKIE_NAME, {
    httpOnly: true,
    path: '/',
    sameSite: 'Lax',
    secure: isHttpsRequest(c.req.url)
  })
  return c.json({ ok: true })
})

familyAuthRoutes.get('/me', async (c) => {
  const unlocked = await isFamilyUnlocked(c)
  return c.json({ unlocked })
})

familyAuthRoutes.post('/unlock', async (c) => {
  const configuredPasscode = c.env.ADMIN_PASSCODE
  if (!configuredPasscode) {
    return c.json({ error: 'Admin passcode is not configured', code: 'ADMIN_NOT_CONFIGURED' }, 503)
  }

  if (c.env.LOGIN_RATE_LIMITER) {
    const { success } = await c.env.LOGIN_RATE_LIMITER.limit({ key: FAMILY_UNLOCK_RATE_LIMIT_KEY })
    if (!success) {
      c.header('Retry-After', LOGIN_RATE_LIMIT_RETRY_AFTER_SECONDS)
      return c.json({ error: 'Too many unlock attempts', code: 'RATE_LIMITED' }, 429)
    }
  }

  const body: unknown = await c.req.json().catch(() => null)
  const parsed = adminLoginInputSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ error: 'Invalid unlock payload', code: 'INVALID_INPUT' }, 400)
  }

  const matches = await verifyPasscodeConstantTime(parsed.data.passcode, configuredPasscode)
  if (!matches) {
    return c.json({ error: 'Invalid passcode', code: 'INVALID_PASSCODE' }, 401)
  }

  await setSignedCookie(
    c,
    FAMILY_COOKIE_NAME,
    FAMILY_COOKIE_VALUE,
    deriveFamilyCookieSecret(configuredPasscode),
    {
      httpOnly: true,
      maxAge: FAMILY_SESSION_TTL_SECONDS,
      path: '/',
      sameSite: 'Lax',
      secure: isHttpsRequest(c.req.url)
    }
  )

  return c.json({ unlocked: true })
})

familyAuthRoutes.post('/lock', (c) => {
  deleteCookie(c, FAMILY_COOKIE_NAME, {
    httpOnly: true,
    path: '/',
    sameSite: 'Lax',
    secure: isHttpsRequest(c.req.url)
  })
  return c.json({ ok: true })
})

export async function isFamilyUnlocked(c: Context<AppEnv>): Promise<boolean> {
  const configuredPasscode = c.env.ADMIN_PASSCODE
  if (!configuredPasscode) {
    return false
  }
  const cookieValue = await getSignedCookie(
    c,
    deriveFamilyCookieSecret(configuredPasscode),
    FAMILY_COOKIE_NAME
  )
  if (cookieValue === FAMILY_COOKIE_VALUE) {
    return true
  }
  return isAdminAuthenticated(c)
}

export async function isAdminAuthenticated(c: Context<AppEnv>): Promise<boolean> {
  const configuredPasscode = c.env.ADMIN_PASSCODE
  if (!configuredPasscode) {
    return false
  }
  const token = getCookie(c, ADMIN_COOKIE_NAME)
  if (!token) {
    return false
  }
  return verifyAdminToken(token, configuredPasscode, Date.now())
}

function deriveFamilyCookieSecret(configuredPasscode: string): string {
  // Distinct domain prefix ensures a family cookie can never validate as an admin cookie.
  return `family-v1:${configuredPasscode}`
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  // Derive a fixed-length digest so key import accepts any passcode length cleanly.
  const keyMaterial = await crypto.subtle.digest('SHA-256', TEXT_ENCODER.encode(secret))
  return crypto.subtle.importKey('raw', keyMaterial, { hash: 'SHA-256', name: 'HMAC' }, false, [
    'sign',
    'verify'
  ])
}

async function signAdminToken(secret: string, expiresAtMs: number): Promise<string> {
  const nonceBytes = new Uint8Array(NONCE_BYTES)
  crypto.getRandomValues(nonceBytes)
  const payload = `${String(expiresAtMs)}.${bytesToBase64Url(nonceBytes)}`
  const key = await importHmacKey(secret)
  const signature = await crypto.subtle.sign('HMAC', key, TEXT_ENCODER.encode(payload))
  return `${payload}.${bytesToBase64Url(new Uint8Array(signature))}`
}

async function verifyAdminToken(token: string, secret: string, nowMs: number): Promise<boolean> {
  const parts = token.split('.')
  if (parts.length !== 3) {
    return false
  }
  const [expiresRaw, nonceRaw, signatureRaw] = parts
  if (!expiresRaw || !nonceRaw || !signatureRaw || !/^\d+$/.test(expiresRaw)) {
    return false
  }
  const expiresAtMs = Number(expiresRaw)
  if (!Number.isSafeInteger(expiresAtMs) || expiresAtMs <= nowMs) {
    return false
  }
  const signatureBytes = base64UrlToBytes(signatureRaw)
  if (!signatureBytes) {
    return false
  }
  const key = await importHmacKey(secret)
  const payload = `${expiresRaw}.${nonceRaw}`
  return crypto.subtle.verify('HMAC', key, signatureBytes, TEXT_ENCODER.encode(payload))
}

async function verifyPasscodeConstantTime(provided: string, expected: string): Promise<boolean> {
  // Hashing both inputs normalizes length before the XOR comparison to avoid length timing leaks.
  const [providedHash, expectedHash] = await Promise.all([
    crypto.subtle.digest('SHA-256', TEXT_ENCODER.encode(provided)),
    crypto.subtle.digest('SHA-256', TEXT_ENCODER.encode(expected))
  ])
  const providedBytes = new Uint8Array(providedHash)
  const expectedBytes = new Uint8Array(expectedHash)
  let diff = providedBytes.length ^ expectedBytes.length
  for (let i = 0; i < expectedBytes.length; i += 1) {
    diff |= (providedBytes[i] ?? 0) ^ (expectedBytes[i] ?? 0)
  }
  return diff === 0
}

function isHttpsRequest(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:'
  } catch {
    return false
  }
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlToBytes(encoded: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) {
    return null
  }
  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/')
  const paddingLength = (4 - (base64.length % 4)) % 4
  const padded = `${base64}${'='.repeat(paddingLength)}`
  try {
    const binary = atob(padded)
    const buffer = new ArrayBuffer(binary.length)
    const bytes = new Uint8Array(buffer)
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i)
    }
    return bytes
  } catch {
    return null
  }
}
