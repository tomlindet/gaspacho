# Le monde de Gaspacho

A **paper-to-world 2D sandbox & duel arena** where kids' hand-drawn paper sketches become playable heroes, monsters, animals, mounts, weapons, magical foods, and world decor.

Built 100% on **Cloudflare primitives** (Workers, Static Assets, D1, R2, and Durable Objects with Hibernatable WebSockets) with a plain TypeScript + HTML5 `<canvas>` + [Rough.js](https://roughjs.com/) client and procedural Web Audio.

> **Disclaimer:** This project is **vibe-coded** for family fun and is **intentionally a bit janky** (runtime glitches inside the game loop literally explode into rainbow/poop chaos bursts instead of crashing). It is shared as-is under the MIT license with **no promises of maintenance, backwards compatibility, or support**.

---

## Features

- **Paper-to-Sprite Scanner (`/scan/`)**: Snap a photo of a drawing on paper, crop & cut out the background right in the browser (magic wand, brush, eraser), pick a category & gameplay traits, and upload straight to R2 + D1.
- **Living Infinite Sandbox (`/`)**: Deterministic chunk-based infinite world with biomes, weather events, weapon chests, magical foods (Giant, Turbo, Bouncy, Rainbow, Tiny, Fire Breath, Freeze, Ghost), rideable mounts, animal families, Fairy & Magician boons, a Crystal Geode mini-dungeon, and a locked-arena Giga-Boss fight.
- **2–4 Player Multiplayer & 2D Paper Duel Arena**: Real-time Co-op exploration and a bounded 2D Paper Duel Arena (best-of-3, 5 hearts, bouncy pillars, chests & foods) powered by Cloudflare Durable Objects.
- **Family Arcade & Admin (`/admin/`, `/admin/stats/`)**: Up to 4 player slots with virtual coins, per-player session timers (with overtime extension during Boss fights & Duels), Easy Mode (auto-attack), gameplay stats, and coin history.
- **Desktop & Mobile**: Mouse/trackpad deadzone steering + keyboard arrows on desktop; floating Rough.js ghost joystick + Geode 4-way D-pad + PWA home-screen support on mobile.

---

## Deploy your own

### Prerequisites
- **Node.js 24+** and **pnpm** (`corepack enable`)
- A **Cloudflare account** (Workers Paid plan recommended for Durable Objects, plus D1 and R2)

### 1. Install dependencies
```bash
pnpm install
```

### 2. Create your Cloudflare resources
```bash
pnpm --filter @gaspacho/worker exec wrangler login
pnpm --filter @gaspacho/worker exec wrangler d1 create gaspacho
pnpm --filter @gaspacho/worker exec wrangler r2 bucket create gaspacho-media
```

### 3. Configure Cloudflare & optional local copy
Copy the tracked example configs (your real files are gitignored):
```bash
cp worker/wrangler.example.jsonc worker/wrangler.jsonc
cp client/cloudflare.example.config.ts client/cloudflare.config.ts
# Optional: customize the guardian name shown in French UI copy (defaults to "un adulte")
cp .env.local.example .env.local
```

Then update `worker/wrangler.jsonc` and `client/cloudflare.config.ts` with your own values:
- `account_id`: your Cloudflare Account ID
- `routes`: your custom domain (or remove `routes` and set `"workers_dev": true` to serve on `*.workers.dev`)
- `d1_databases[0].database_id`: the D1 ID printed in step 2
- `r2_buckets[0].bucket_name`: your R2 bucket name

### 4. Set the admin/scanner passcode
For local dev, copy `.dev.vars.example` to `worker/.dev.vars` and set `ADMIN_PASSCODE`.

For production:
```bash
pnpm --filter @gaspacho/worker exec wrangler secret put ADMIN_PASSCODE -c worker/wrangler.jsonc
```

### 5. Local dev & Production deploy
```bash
# Apply D1 migrations locally and run dev server
pnpm --filter @gaspacho/worker exec wrangler d1 migrations apply gaspacho --local --persist-to ../.wrangler/state
pnpm dev

# Verify (typecheck, lint, tests, build) and deploy to Cloudflare
pnpm verify
pnpm deploy
```

---

## How to add drawings & assets

1. **Create players**: Open `/admin/`, unlock with your `ADMIN_PASSCODE`, add up to 4 player slots, give them a few coins, and optionally toggle **Mode facile** (auto-attack) or **Badges autres joueurs**.
2. **Scan drawings**: Open `/scan/` (on a phone or desktop), take/upload a photo of a drawing on white paper (you can even photograph a whole sheet with multiple drawings!), crop each element, refine the cutout if needed, and pick its category:
   - **Personnage**: playable hero
   - **Monstre**: enemies (optional HP, **Blob** splitting, **Explosif**, **Grand / Haut**)
   - **Animal**: friendly critters (optional **En famille** mother + babies)
   - **Monture**: rideable creatures (glowing golden ring in-game)
   - **Arme**: blunt, shooting, or throwable projectiles (dropped from chests & defeated monsters)
   - **Nourriture**: grants one of 8 magical effects
   - **Décor / Sol**: world scenery (optional **Solide**, **Large**, **En groupe** clusters, or **Unique** landmark)
   - **Histoire**: special story roles (`Fée`, `Magicien`, `Grotte de cristal`, `Cristal`, `Coffre`, `Tomate du générique`, `Pièce de jeu`)
3. **Manage anytime**: Edit names, categories, options, or archive/restore drawings in `/admin/`.

---

## Credits & License

- **Music**: *Heavy Interlude*, *Lord of the Land*, *Myst on the Moor*, *Pippin the Hunchback*, and *The Britons* by **Kevin MacLeod** ([incompetech.com](https://incompetech.com)), licensed under Creative Commons: By Attribution 4.0 ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)).
- **Font**: Patrick Hand (SIL Open Font License, see `client/public/fonts/patrick-hand-OFL.txt`).
- **Code**: [MIT](./LICENSE)
