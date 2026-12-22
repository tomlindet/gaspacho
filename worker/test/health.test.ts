// Smoke test for the Worker health endpoint.
import { describe, expect, it } from 'vitest'

import { app } from '../src/index.ts'

describe('worker health', () => {
  it('returns ok json on /api/health', async () => {
    const response = await app.request('/api/health')
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ ok: true, service: 'gaspacho' })
  })
})
