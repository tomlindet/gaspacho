// Multi-page Vite config integrated with the Cloudflare Worker via @cloudflare/vite-plugin.
import { cloudflare } from '@cloudflare/vite-plugin'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'

// Prints the devserve tailnet URL alongside Vite's local URL when DEVSERVE_HOST is set in the
// shell; without it the plugin is a no-op.
function tailnetUrl(): Plugin {
  return {
    apply: 'serve',
    configureServer(server) {
      const host = process.env.DEVSERVE_HOST
      if (!host) return
      const printUrls = server.printUrls.bind(server)
      server.printUrls = () => {
        printUrls()
        const local = server.resolvedUrls?.local[0]
        if (!local) return
        const url = `https://${host}:${new URL(local).port}/`
        server.config.logger.info(
          `  \x1b[32m➜\x1b[39m  \x1b[1mTailnet\x1b[22m: \x1b[36m${url}\x1b[39m`
        )
      }
    },
    name: 'gaspacho:tailnet-url'
  }
}

export default defineConfig({
  envDir: '..',
  environments: {
    client: {
      build: {
        rolldownOptions: {
          input: {
            admin: resolve(import.meta.dirname, 'admin/index.html'),
            adminStats: resolve(import.meta.dirname, 'admin/stats/index.html'),
            lab: resolve(import.meta.dirname, 'lab/index.html'),
            main: resolve(import.meta.dirname, 'index.html'),
            scan: resolve(import.meta.dirname, 'scan/index.html'),
            splash: resolve(import.meta.dirname, 'splash/index.html')
          }
        }
      }
    }
  },
  plugins: [
    cloudflare({
      persistState: { path: '../.wrangler/state' }
    }),
    tailnetUrl()
  ],
  server: {
    // Stay on the configured port (5173 by default) across restarts. When strictPort is false,
    // Vite 8 probes wildcard addresses (0.0.0.0 / ::) before trying localhost, which returns
    // EADDRINUSE while devserve's `tailscale serve` still holds that port on tailscale0.
    strictPort: true
  }
})
