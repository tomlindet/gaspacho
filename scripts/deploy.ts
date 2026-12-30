/// <reference types="node" />
// Gated production deployment script for Gaspacho on Cloudflare Workers (custom domain + D1 + R2).
// Usage:
//   pnpm deploy -- --dry-run               # Run every check + local Wrangler dry-run (safe)
//   pnpm deploy -- --dry-run --allow-dirty # Dry-run with uncommitted local edits
//   pnpm deploy                            # Interactive confirmation, remote D1 migrate, deploy, health check
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import process from 'node:process'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { z } from 'zod'

const ROOT = join(import.meta.dirname, '..')
const WORKER_DIR = join(ROOT, 'worker')
const ASSETS_DIR = join(
  ROOT,
  'client',
  '.cloudflare',
  'output',
  'v1',
  'workers',
  'default',
  'assets'
)
const MAIN_BRANCH = 'main'
const SMOKE_TIMEOUT_MS = 15_000
const SMOKE_ATTEMPTS_MAX = 6
const SMOKE_RETRY_DELAY_MS = 5_000

const REQUIRED_ASSET_FILES = [
  'index.html',
  'scan/index.html',
  'admin/index.html',
  'admin/stats/index.html',
  'lab/index.html',
  'splash/index.html',
  'favicon.svg',
  'manifest.webmanifest'
] as const

const PLACEHOLDER_DB_IDS = new Set(['', 'local-dev-only', '00000000-0000-0000-0000-000000000000'])

const workerConfigSchema = z.object({
  account_id: z.string().optional(),
  assets: z
    .object({
      directory: z.string().optional(),
      run_worker_first: z.union([z.boolean(), z.array(z.string())]).optional()
    })
    .optional(),
  d1_databases: z
    .array(
      z.object({
        binding: z.string(),
        database_id: z.string().optional(),
        database_name: z.string().optional(),
        migrations_dir: z.string().optional()
      })
    )
    .default([]),
  name: z.string(),
  preview_urls: z.boolean().optional(),
  r2_buckets: z
    .array(z.object({ binding: z.string(), bucket_name: z.string().optional() }))
    .default([]),
  routes: z
    .array(
      z.union([
        z.string(),
        z.object({
          custom_domain: z.boolean().optional(),
          pattern: z.string()
        })
      ])
    )
    .default([]),
  services: z.array(z.object({ binding: z.string(), service: z.string() })).default([]),
  vars: z.record(z.string(), z.unknown()).default({}),
  workers_dev: z.boolean().optional()
})

type WorkerConfig = z.infer<typeof workerConfigSchema>

class GateError extends Error {}

function readOptions(): { allowDirty: boolean; isDryRun: boolean } {
  const { values } = parseArgs({
    allowPositionals: false,
    options: {
      'allow-dirty': { default: false, type: 'boolean' },
      'dry-run': { default: false, type: 'boolean' }
    }
  })
  return {
    allowDirty: values['allow-dirty'],
    isDryRun: values['dry-run']
  }
}

function readWorkerConfig(): WorkerConfig {
  const requireFromWorker = createRequire(join(WORKER_DIR, 'package.json'))
  const wranglerMod = requireFromWorker('wrangler') as {
    unstable_readConfig: (opts: { config: string }) => unknown
  }
  const raw = wranglerMod.unstable_readConfig({ config: join(WORKER_DIR, 'wrangler.jsonc') })
  return workerConfigSchema.parse(raw)
}

function runCapture(
  command: string,
  args: string[],
  cwd = ROOT,
  extraEnv?: Record<string, string>
): string {
  return execFileSync(command, args, {
    cwd,
    encoding: 'utf8',
    env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
    stdio: ['ignore', 'pipe', 'pipe']
  })
}

function runStream(
  command: string,
  args: string[],
  cwd = ROOT,
  extraEnv?: Record<string, string>
): void {
  const res = spawnSync(command, args, {
    cwd,
    env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
    stdio: 'inherit'
  })
  if (res.status !== 0) {
    throw new GateError(`Command failed (${String(res.status)}): ${command} ${args.join(' ')}`)
  }
}

function gitTry(args: string[]): string | null {
  try {
    return runCapture('git', args).trim()
  } catch {
    return null
  }
}

function checkGit(allowDirty: boolean): void {
  const branch = gitTry(['branch', '--show-current'])
  if (branch !== MAIN_BRANCH) {
    throw new GateError(`Expected branch "${MAIN_BRANCH}", currently on "${branch ?? 'detached'}".`)
  }
  if (!allowDirty) {
    const status = gitTry(['status', '--porcelain'])
    if (status) {
      throw new GateError(
        `Working tree is not clean (commit first, or pass --allow-dirty):\n${status}`
      )
    }
  }
  const remoteHead = gitTry(['rev-parse', `origin/${MAIN_BRANCH}`])
  const localHead = gitTry(['rev-parse', 'HEAD'])
  if (remoteHead && localHead && localHead !== remoteHead) {
    throw new GateError(`HEAD does not match origin/${MAIN_BRANCH}. Push or pull before deploying.`)
  }
}

function hasRealDatabaseId(config: WorkerConfig): boolean {
  const db = config.d1_databases.find((entry) => entry.binding === 'DB')
  return Boolean(db?.database_id && !PLACEHOLDER_DB_IDS.has(db.database_id))
}

function getCustomDomainHost(config: WorkerConfig): string | null {
  for (const route of config.routes) {
    if (typeof route === 'object' && route.custom_domain === true && route.pattern.length > 0) {
      return route.pattern
    }
  }
  return null
}

function getAnalyticsWebsiteId(config: WorkerConfig): string | null {
  const raw = config.vars.UMAMI_WEBSITE_ID
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  return trimmed.length > 0 ? trimmed : null
}

function checkConfiguration(config: WorkerConfig): void {
  const problems: string[] = []
  const customDomain = getCustomDomainHost(config)
  if (!customDomain) {
    problems.push(
      'A custom_domain route (e.g. gaspacho.example.com) must be set in worker/wrangler.jsonc'
    )
  }
  if (config.workers_dev !== false) {
    problems.push('workers_dev must be false in worker/wrangler.jsonc')
  }
  if (config.preview_urls !== false) {
    problems.push('preview_urls must be false in worker/wrangler.jsonc')
  }
  if (!hasRealDatabaseId(config)) {
    problems.push(
      'D1 binding DB needs a real database_id in worker/wrangler.jsonc (run `wrangler d1 create gaspacho` and paste the id)'
    )
  }
  const media = config.r2_buckets.find((bucket) => bucket.binding === 'MEDIA')
  if (!media?.bucket_name) {
    problems.push('R2 binding MEDIA with bucket_name is missing in worker/wrangler.jsonc')
  }
  const runFirst = config.assets?.run_worker_first
  if (!Array.isArray(runFirst) || !runFirst.includes('/api/*') || !runFirst.includes('/media/*')) {
    problems.push('assets.run_worker_first must include "/api/*" and "/media/*"')
  }
  if (getAnalyticsWebsiteId(config)) {
    const hasBinding = config.services.some((service) => service.binding === 'ANALYTICS')
    if (!hasBinding) {
      problems.push(
        'vars.UMAMI_WEBSITE_ID is set, so services must include the ANALYTICS binding in worker/wrangler.jsonc'
      )
    }
    if (!Array.isArray(runFirst) || !runFirst.includes('/_e/api/*')) {
      problems.push(
        'vars.UMAMI_WEBSITE_ID is set, so assets.run_worker_first must include "/_e/api/*"'
      )
    }
  }
  if (problems.length > 0) {
    throw new GateError(problems.join('\n'))
  }
}

function checkBuiltAssets(config: WorkerConfig): void {
  const required: string[] = [...REQUIRED_ASSET_FILES]
  if (getAnalyticsWebsiteId(config)) required.push('_e/s.js')
  const missing = required.filter((relPath) => !existsSync(join(ASSETS_DIR, relPath)))
  if (missing.length > 0) {
    throw new GateError(`Missing built static assets in ${ASSETS_DIR}: ${missing.join(', ')}`)
  }
}

async function confirmDeploy(name: string, commit: string, targetHost: string): Promise<void> {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const answer = await rl.question(
      `\nDeploy ${name} (${commit}) to https://${targetHost}? [y/N] `
    )
    if (answer.trim().toLowerCase() !== 'y') {
      console.log('Cancelled.')
      process.exit(0)
    }
  } finally {
    rl.close()
  }
}

function extractDeployedUrl(output: string): string | null {
  const match = /https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev/i.exec(output)
  return match?.[0] ?? null
}

async function checkHealthEndpoint(baseUrl: string): Promise<void> {
  const url = `${baseUrl}/api/health`
  for (let attempt = 1; attempt <= SMOKE_ATTEMPTS_MAX; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(SMOKE_TIMEOUT_MS) })
      if (res.ok) {
        const body = (await res.json().catch(() => null)) as { ok?: boolean } | null
        if (body?.ok === true) return
      }
    } catch {
      // Retry below.
    }
    if (attempt < SMOKE_ATTEMPTS_MAX) {
      await new Promise((resolve) => setTimeout(resolve, SMOKE_RETRY_DELAY_MS))
    }
  }
  throw new GateError(
    `${url} did not return { ok: true } after ${String(SMOKE_ATTEMPTS_MAX)} tries.`
  )
}

async function main(): Promise<void> {
  const { allowDirty, isDryRun } = readOptions()
  const config = readWorkerConfig()
  const commit = gitTry(['rev-parse', '--short', 'HEAD']) ?? 'no-commit'
  const blockers: string[] = []

  const gate = async (label: string, fn: () => Promise<void> | void) => {
    console.log(`\n==> ${label}`)
    try {
      await fn()
      console.log('    OK')
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      if (isDryRun) {
        blockers.push(`${label}: ${msg}`)
        console.error(`    BLOCKER: ${msg}`)
      } else {
        console.error(`    FAILED: ${msg}`)
        process.exit(1)
      }
    }
  }

  console.log(`\nDeploying ${config.name} at ${commit}${isDryRun ? ' — dry run' : ''}`)

  await gate('Git: on main and clean', () => {
    checkGit(allowDirty)
  })
  await gate('Lockfile installs as is', () => {
    runStream('pnpm', ['install', '--frozen-lockfile'])
  })
  await gate('Cloudflare configuration is ready', () => {
    checkConfiguration(config)
  })
  await gate('Types, lint, tests, production build', () => {
    runStream('pnpm', ['verify'])
  })
  await gate('Built static assets exist', () => {
    checkBuiltAssets(config)
  })

  const wranglerEnv = config.account_id ? { CLOUDFLARE_ACCOUNT_ID: config.account_id } : undefined
  const dbName = config.d1_databases.find((d) => d.binding === 'DB')?.database_name ?? 'gaspacho'

  if (isDryRun) {
    if (hasRealDatabaseId(config)) {
      await gate(`Pending remote D1 migrations (${dbName})`, () => {
        runStream(
          'pnpm',
          [
            '--filter',
            '@gaspacho/worker',
            'exec',
            'wrangler',
            'd1',
            'migrations',
            'list',
            dbName,
            '-c',
            'wrangler.jsonc',
            '--remote'
          ],
          ROOT,
          wranglerEnv
        )
      })
    }

    await gate('Dry deploy Worker + static assets', () => {
      runStream(
        'pnpm',
        [
          '--filter',
          '@gaspacho/worker',
          'exec',
          'wrangler',
          'deploy',
          '-c',
          'wrangler.jsonc',
          '--dry-run'
        ],
        ROOT,
        { ...wranglerEnv, CI: 'true' }
      )
    })

    if (blockers.length > 0) {
      console.error(`\nDry run found ${String(blockers.length)} blocker(s):`)
      for (const blocker of blockers) console.error(`- ${blocker}`)
      process.exit(1)
    }
    console.log('\nDry run passed: gaspacho is ready to deploy.')
    return
  }

  const targetHost = getCustomDomainHost(config) ?? 'workers.dev'
  await confirmDeploy(config.name, commit, targetHost)

  await gate(`Apply remote D1 migrations (${dbName})`, () => {
    runStream(
      'pnpm',
      [
        '--filter',
        '@gaspacho/worker',
        'exec',
        'wrangler',
        'd1',
        'migrations',
        'apply',
        dbName,
        '-c',
        'wrangler.jsonc',
        '--remote'
      ],
      ROOT,
      wranglerEnv
    )
  })

  const subject = gitTry(['log', '-1', '--format=%s']) ?? 'deploy'
  const customDomain = getCustomDomainHost(config)
  const deployResult: { url: string | null } = {
    url: customDomain ? `https://${customDomain}` : null
  }

  await gate(`Deploy ${config.name} Worker + static assets`, () => {
    const output = runCapture(
      'pnpm',
      [
        '--filter',
        '@gaspacho/worker',
        'exec',
        'wrangler',
        'deploy',
        '-c',
        'wrangler.jsonc',
        '--tag',
        commit,
        '--message',
        subject
      ],
      ROOT,
      wranglerEnv
    )
    process.stdout.write(output)
    deployResult.url ??= extractDeployedUrl(output)
  })

  if (deployResult.url) {
    const liveUrl = deployResult.url
    await gate(`Health check ${liveUrl}/api/health`, () => checkHealthEndpoint(liveUrl))
    console.log(`\nDeployed ${config.name} (${commit}) to ${liveUrl}`)
  } else {
    console.log(`\nDeployed ${config.name} (${commit}).`)
  }
  console.log(
    'Reminder: if this is your first deploy, set the family passcode secret via:\n' +
      '  pnpm --filter @gaspacho/worker exec wrangler secret put ADMIN_PASSCODE -c wrangler.jsonc'
  )
}

await main()
