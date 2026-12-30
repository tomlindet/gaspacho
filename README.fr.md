# Le monde de Gaspacho

[English](./README.md) | **Français**

[![Le monde de Gaspacho](.github/homepage.png)](https://gaspacho.lindet.fr)

Un **bac à sable 2D et arène de duel « du papier à l’écran »** où les dessins sur papier des enfants deviennent des personnages jouables, monstres, animaux, montures, armes, nourritures magiques et décors vivants.

**Essayer en ligne :** [gaspacho.lindet.fr](https://gaspacho.lindet.fr) — notre instance familiale en ligne, ouverte au public via le profil **Visiteur** (parties solo découverte illimitées de 3 minutes pour explorer de vrais dessins sur papier, sans inscription, sans multijoueur et avec une mesure d’audience sans cookies via [umami-relay](https://github.com/tomlindet/umami-relay)).

Construit à 100 % sur les **primitives Cloudflare** (Workers, Static Assets, D1, R2 et Durable Objects avec WebSockets hibernables), avec un client en TypeScript pur + HTML5 `<canvas>` + [Rough.js](https://roughjs.com/) et de l’audio procédural Web Audio.

> **Avertissement :** Ce projet a été **vibe-codé** pour s’amuser en famille et est **volontairement un peu foutraque** (les bugs inattendus dans la boucle de jeu explosent littéralement en nuages d’arcs-en-ciel et de cacas au lieu de planter). Il est partagé tel quel sous licence MIT, **sans aucune promesse de maintenance, de rétrocompatibilité ou de support**.

---

## Fonctionnalités

- **Studio de scan papier -> sprite (`/scan/`)** : Prenez en photo un dessin sur papier, recadrez et détourez le fond directement dans le navigateur (baguette magique, pinceau, gomme), choisissez une catégorie et des traits de gameplay, puis envoyez directement vers R2 + D1.
- **Monde infini vivant (`/`)** : Monde infini déterministe généré par chunks avec biomes, météo, coffres d’armes, nourritures magiques (Géant, Turbo, Rebondissant, Arc-en-ciel, Minuscule, Souffle de feu, Gel, Fantôme), montures chevauchables, familles d’animaux, bénédictions de la Fée et du Magicien, mini-donjon de la Grotte de cristal et combat de Giga-Boss en arène fermée.
- **Multijoueur 2–4 joueurs & Bagarre de côté** : Chaque partie familiale est hébergée dans un Durable Object Cloudflare afin qu’un autre joueur puisse rejoindre le monde en cours (en apparaissant ailleurs sur la carte pour explorer avant de se retrouver). Lorsque deux joueurs se croisent, une **bagarre vue de côté façon Street Fighter de 25 secondes** se lance (une fois par paire de joueurs et par partie) avec la même arme de mêlée tirée au sort pour tous, des projections rebondissantes, des nourritures qui tombent du ciel avec leurs vrais effets, et aucun gagnant ni perdant avant de reprendre l’aventure coopérative.
- **Mode Visiteur public & Arcade familiale (`/admin/`, `/admin/stats/`)** : Les visiteurs publics peuvent lancer immédiatement une partie solo **Visiteur** de 3 minutes dans le navigateur (sans pièces, sans multijoueur, sans suivi par défaut — mesure d’audience sans cookies optionnelle via [umami-relay](https://github.com/tomlindet/umami-relay)). Débloquer l’**Espace famille** avec `ADMIN_PASSCODE` pose un cookie signé d’un an qui révèle jusqu’à 4 profils familiaux avec pièces virtuelles, minuteurs de session (avec prolongations automatiques pendant les combats de Boss et les bagarres), **Mode facile** (attaque auto), **Boussoles & indices de quête** (désactivables pour un mode exploration plus libre), statistiques de jeu et historique des pièces.
- **Ordinateur & Mobile** : Déplacement à la souris/trackpad avec zone morte + flèches du clavier sur ordinateur ; joystick fantôme Rough.js flottant + croix directionnelle dans la Grotte + installation PWA sur l’écran d’accueil sur mobile.

---

## Déployer votre propre instance

### Prérequis
- **Node.js 24+** et **pnpm** (`corepack enable`)
- Un **compte Cloudflare** (plan Workers Paid recommandé pour les Durable Objects, plus D1 et R2)

### 1. Installer les dépendances
```bash
pnpm install
```

### 2. Créer vos ressources Cloudflare
```bash
pnpm --filter @gaspacho/worker exec wrangler login
pnpm --filter @gaspacho/worker exec wrangler d1 create gaspacho
pnpm --filter @gaspacho/worker exec wrangler r2 bucket create gaspacho-media
```

### 3. Configurer Cloudflare et la personnalisation locale
Copiez les fichiers d’exemple suivis dans git (vos vrais fichiers sont dans `.gitignore`) :
```bash
cp worker/wrangler.example.jsonc worker/wrangler.jsonc
cp client/cloudflare.example.config.ts client/cloudflare.config.ts
# Optionnel : personnaliser le nom de l'adulte affiché dans l'interface (par défaut « un adulte »)
cp .env.local.example .env.local
```

Mettez ensuite à jour `worker/wrangler.jsonc` et `client/cloudflare.config.ts` avec vos propres valeurs :
- `account_id` : votre Cloudflare Account ID
- `routes` : votre nom de domaine personnalisé (ou supprimez `routes` et mettez `"workers_dev": true` pour servir sur `*.workers.dev`)
- `d1_databases[0].database_id` : l’ID D1 affiché à l’étape 2
- `r2_buckets[0].bucket_name` : le nom de votre bucket R2

### 4. Définir le code admin / scanner
Pour le développement local, copiez `.dev.vars.example` vers `worker/.dev.vars` et renseignez `ADMIN_PASSCODE`.

Pour la production :
```bash
pnpm --filter @gaspacho/worker exec wrangler secret put ADMIN_PASSCODE -c worker/wrangler.jsonc
```

### 5. Développement local & déploiement en production
```bash
# Appliquer les migrations D1 en local et lancer le serveur de dev
pnpm --filter @gaspacho/worker exec wrangler d1 migrations apply gaspacho --local --persist-to ../.wrangler/state
pnpm dev

# Vérifier (typecheck, lint, tests, build) et déployer sur Cloudflare
pnpm verify
pnpm deploy
```

### Optionnel : Mesure d’audience sans cookies (`umami-relay`)
Le suivi est totalement désactivé par défaut. Pour activer une mesure d’audience first-party sans cookies via [umami-relay](https://github.com/tomlindet/umami-relay) :
1. Copiez le script tracker d’Umami dans `client/public/_e/s.js` (ignoré par git).
2. Définissez `VITE_UMAMI_WEBSITE_ID` et `VITE_UMAMI_DOMAINS` dans `.env.local` (injecte le script dans toutes les pages HTML et affiche une mention de mesure d’audience sans cookies sur l’accueil public).
3. Dans `worker/wrangler.jsonc`, ajoutez `"/_e/api/*"` à `assets.run_worker_first`, `"vars": { "UMAMI_WEBSITE_ID": "<uuid>" }` et `"services": [{ "binding": "ANALYTICS", "service": "umami-relay" }]`.

---

## Comment ajouter des dessins et éléments

1. **Créer les joueurs** : Ouvrez `/admin/`, déverrouillez avec votre `ADMIN_PASSCODE`, ajoutez jusqu’à 4 profils, donnez-leur quelques pièces et activez au besoin le **Mode facile** (attaque auto) ou les **Boussoles & indices de quête** (à désactiver pour un mode exploration sans boussoles).
2. **Scanner des dessins** : Ouvrez `/scan/` (sur téléphone ou ordinateur), prenez ou importez une photo d’un dessin sur feuille blanche (vous pouvez même photographier une feuille entière contenant plusieurs dessins !), recadrez chaque élément, affinez le détourage si besoin et choisissez sa catégorie :
   - **Personnage** : héros jouable
   - **Monstre** : ennemis (PV personnalisables, **Blob** qui se divise, **Explosif**, **Grand / Haut**)
   - **Animal** : créatures amicales (option **En famille** maman + bébés)
   - **Monture** : créatures chevauchables (anneau doré lumineux en jeu)
   - **Arme** : mêlée, tir ou projectiles lançables (trouvés dans les coffres et sur les monstres vaincus)
   - **Nourriture** : confère l’un des 8 effets magiques
   - **Décor / Sol** : éléments du monde (options **Solide**, **Large**, **En groupe** ou **Unique**)
   - **Histoire** : rôles spéciaux (`Fée`, `Magicien`, `Grotte de cristal`, `Cristal`, `Coffre`, `Tomate du générique`, `Pièce de jeu`)
3. **Gérer à tout moment** : Modifiez les noms, catégories, options ou archivez/restaurez des dessins depuis `/admin/`.

---

## Crédits & Licence

- **Musique** : *Heavy Interlude*, *Lord of the Land*, *Myst on the Moor*, *Pippin the Hunchback* et *The Britons* par **Kevin MacLeod** ([incompetech.com](https://incompetech.com)), sous licence Creative Commons Attribution 4.0 ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)).
- **Police** : Patrick Hand (SIL Open Font License, voir `client/public/fonts/patrick-hand-OFL.txt`).
- **Code** : [MIT](./LICENSE)
