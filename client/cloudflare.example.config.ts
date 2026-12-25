// Cloudflare Vite plugin v2 configuration template — copy to client/cloudflare.config.ts.
import type { CloudflareConfig } from '@cloudflare/vite-plugin'

const config: CloudflareConfig = {
  worker: {
    assets: {
      notFoundHandling: 'none',
      runWorkerFirst: ['/api/*', '/media/*']
    },
    compatibilityDate: '2026-10-25',
    compatibilityFlags: ['nodejs_compat'],
    entrypoint: '../worker/src/index.ts',
    env: {
      ADMIN_PASSCODE: { type: 'secret' },
      DB: { id: 'REPLACE_WITH_YOUR_D1_DATABASE_ID', name: 'gaspacho', type: 'd1' },
      LOGIN_RATE_LIMITER: {
        namespace: '2001',
        simple: { limit: 5, period: 60 },
        type: 'rate-limit'
      },
      MEDIA: { name: 'gaspacho-media', type: 'r2' }
    },
    name: 'gaspacho',
    workersDev: false
  }
}

export default config
