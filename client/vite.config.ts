// Multi-page Vite config integrated with the Cloudflare Worker via @cloudflare/vite-plugin.
import { cloudflare } from '@cloudflare/vite-plugin'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

export default defineConfig({
  envDir: '..',
  environments: {
    client: {
      build: {
        rolldownOptions: {
          input: {
            admin: resolve(import.meta.dirname, 'admin/index.html'),
            main: resolve(import.meta.dirname, 'index.html'),
            scan: resolve(import.meta.dirname, 'scan/index.html')
          }
        }
      }
    }
  },
  plugins: [
    cloudflare({
      persistState: { path: '../.wrangler/state' }
    })
  ],
  server: {
    strictPort: true
  }
})
