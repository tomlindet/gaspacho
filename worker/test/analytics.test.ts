// Tests for the optional umami-relay analytics forward route (POST /_e/api/send).
import { describe, expect, it, vi } from 'vitest'

import type { WorkerBindings } from '../src/env.ts'

import { app } from '../src/index.ts'

function createEnv(overrides: Partial<WorkerBindings> = {}): WorkerBindings {
  return {
    DB: undefined as unknown as D1Database,
    MEDIA: undefined as unknown as R2Bucket,
    ...overrides
  }
}

describe('analytics relay forward route', () => {
  it('returns 404 when UMAMI_WEBSITE_ID is not configured', async () => {
    const fetchSpy = vi.fn<Fetcher['fetch']>()
    const env = createEnv({
      ANALYTICS: { fetch: fetchSpy } as unknown as Fetcher
    })

    const res = await app.request('/_e/api/send', { body: '{}', method: 'POST' }, env)
    expect(res.status).toBe(404)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('returns 404 when ANALYTICS service binding is missing', async () => {
    const env = createEnv({
      UMAMI_WEBSITE_ID: '11111111-1111-4111-8111-111111111111'
    })

    const res = await app.request('/_e/api/send', { body: '{}', method: 'POST' }, env)
    expect(res.status).toBe(404)
  })

  it('forwards the request with x-umami-relay-website overwriting any client header', async () => {
    const websiteId = '11111111-1111-4111-8111-111111111111'
    const captured: {
      body: string
      ip: string | null
      ua: string | null
      websiteHeader: string | null
    } = { body: '', ip: null, ua: null, websiteHeader: null }

    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const req = input instanceof Request ? input : new Request(input)
      captured.websiteHeader = req.headers.get('x-umami-relay-website')
      captured.ip = req.headers.get('cf-connecting-ip')
      captured.ua = req.headers.get('user-agent')
      captured.body = await req.text()
      return new Response('{}', {
        headers: { 'content-type': 'application/json' },
        status: 200
      })
    })

    const env = createEnv({
      ANALYTICS: { fetch: fetchSpy } as unknown as Fetcher,
      UMAMI_WEBSITE_ID: websiteId
    })

    const payload = JSON.stringify({ payload: { website: websiteId }, type: 'event' })
    const res = await app.request(
      '/_e/api/send',
      {
        body: payload,
        headers: {
          'cf-connecting-ip': '203.0.113.10',
          'content-type': 'application/json',
          'user-agent': 'TestBrowser/1.0',
          'x-umami-relay-website': 'spoofed-id'
        },
        method: 'POST'
      },
      env
    )

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({})
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(captured).toEqual({
      body: payload,
      ip: '203.0.113.10',
      ua: 'TestBrowser/1.0',
      websiteHeader: websiteId
    })
  })
})
