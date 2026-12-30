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

// Injects the optional first-party Umami tracker snippet into every HTML entry when
// VITE_UMAMI_WEBSITE_ID is set in .env.local; stays a no-op for default OSS builds.
function umamiAnalytics(): Plugin {
  let websiteId = ''
  let domains = ''
  let hostUrl = ''

  return {
    configResolved(config) {
      websiteId =
        typeof config.env.VITE_UMAMI_WEBSITE_ID === 'string'
          ? config.env.VITE_UMAMI_WEBSITE_ID.trim()
          : ''
      domains =
        typeof config.env.VITE_UMAMI_DOMAINS === 'string'
          ? config.env.VITE_UMAMI_DOMAINS.trim()
          : ''
      const explicitHost =
        typeof config.env.VITE_UMAMI_HOST_URL === 'string'
          ? config.env.VITE_UMAMI_HOST_URL.trim()
          : ''
      const primaryDomain = domains
        .split(',')
        .map((entry) => entry.trim())
        .find((entry) => entry.length > 0)
      hostUrl = explicitHost || (primaryDomain ? `https://${primaryDomain}/_e` : '/_e')
    },
    name: 'gaspacho:umami-analytics',
    transformIndexHtml() {
      if (!websiteId) return []
      const attrs: Record<string, string | boolean> = {
        'data-host-url': hostUrl,
        'data-website-id': websiteId,
        defer: true,
        src: '/_e/s.js'
      }
      if (domains) attrs['data-domains'] = domains
      return [{ attrs, injectTo: 'head', tag: 'script' }]
    }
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
    umamiAnalytics(),
    tailnetUrl()
  ],
  server: {
    // Stay on the configured port (5173 by default) across restarts. When strictPort is false,
    // Vite 8 probes wildcard addresses (0.0.0.0 / ::) before trying localhost, which returns
    // EADDRINUSE while devserve's `tailscale serve` still holds that port on tailscale0.
    strictPort: true
  }
})
