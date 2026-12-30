// French UI copy for the play screen, visual timer, hero picker, and sandbox events.
import type { FoodEffect } from '../constants.ts'

function readGuardianName(): string {
  const env = (import.meta as unknown as { env?: Record<string, unknown> }).env
  const raw = env?.VITE_GUARDIAN_NAME
  return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : 'un adulte'
}

function readAnalyticsEnabled(): boolean {
  const env = (import.meta as unknown as { env?: Record<string, unknown> }).env
  const raw = env?.VITE_UMAMI_WEBSITE_ID
  return typeof raw === 'string' && raw.trim().length > 0
}

const GUARDIAN_NAME = readGuardianName()
const ANALYTICS_ENABLED = readAnalyticsEnabled()

export const ARCADE_MESSAGES = {
  adminLink: 'Admin',
  analyticsEnabled: ANALYTICS_ENABLED,
  analyticsNoticeLinkLabel: 'umami-relay',
  analyticsNoticePrefix: 'Mesure d’audience sans cookies via ',
  analyticsNoticeUrl: 'https://github.com/tomlindet/umami-relay',
  backToArcade: 'Retour',
  chaosKeyHint: 'Bêtise',
  checkingSession: 'Vérification…',
  coinPlural: 'pièces',
  coinSingular: 'pièce',
  controlsHint:
    'Souris / trackpad ou flèches pour bouger · Clic / Espace pour taper · E pour monture',
  controlsHintTouch:
    'Glisse pour bouger · Bouton à droite pour taper ou monter · Flèches dans la grotte',
  defaultHeroes: {
    chaton: 'Chaton Fusée',
    patate: 'Patate Rigolo',
    robot: 'Robot Carton'
  },
  emptyJar: `Plus de pièces ! Demande à ${GUARDIAN_NAME}.`,
  events: {
    critterStampede: 'Course de mini-bestioles !',
    foodRain: 'Pluie de goûter !',
    megaMonster: 'Attention, méga-monstre !',
    weaponPile: 'Cadeau surprise !'
  },
  farewellSubtitle: `Raconte tes aventures à ${GUARDIAN_NAME} !`,
  foodPopups: {
    bouncy: 'BOING !',
    fire: 'SOUFFLE DE FEU !',
    freeze: 'GEL !',
    ghost: 'FANTÔME !',
    giant: 'GÉANT !',
    rainbow: 'ARC-EN-CIEL !',
    tiny: 'TOUT PETIT !',
    turbo: 'TURBO !'
  } satisfies Record<FoodEffect, string>,
  freePlay: 'Essai libre',
  honkKeyHint: 'Pouet',
  insertCoin: 'Mettre une pièce',
  loadError: 'Impossible de charger le jeu. Tu peux jouer en essai libre !',
  lockFamilyButton: 'Mode visiteur',
  musicCreditAuthor: 'Kevin MacLeod',
  musicCreditPrefix: 'Musique : ',
  musicCreditSuffix: ' (CC BY 4.0)',
  noHeroes: 'Aucun personnage dessiné pour le moment. Ajoute-en un dans Scan / Ajout !',
  noPlayers: `Aucun joueur prêt. Demande à ${GUARDIAN_NAME} d’ouvrir /admin.`,
  pickHero: 'Choisis ton personnage',
  pickPlayer: 'Qui joue ?',
  playAgainLater: 'C’est fini pour cette partie ! À bientôt !',
  publicPlayerBadge: '3 min · illimité',
  publicPlayerHint: 'Mode découverte en solo (sans multijoueur)',
  publicPlayerName: 'Visiteur',
  resumeSession: 'Reprendre la partie',
  scanLink: 'Scan / Ajout',
  sessionActiveBadge: 'Partie en cours',
  sessionError: 'Oups, la pièce est coincée ! Réessaie.',
  soundMuted: 'Son coupé',
  soundToggle: 'Son',
  splashSkipHint: 'Appuie sur Espace ou clique pour passer',
  startPlay: 'Jouer !',
  story: {
    boonFairy: 'Bénédiction de la Fée !',
    boonMagician: 'Pouvoir du Magicien !',
    bossDefeated: 'Giga-Boss vaincu ! Bravo !',
    bossSplashTitle: 'GIGA-BOSS !',
    bossSummoned: 'Le Giga-Boss arrive !',
    caveEntered: 'Géode de cristal !',
    crystalCollected: 'Cristal trouvé ! Direction le socle !',
    exitCave: 'Sortie',
    gooBounce: 'Plouf dans la gelée !',
    wayfinderCave: 'Grotte',
    wayfinderFairy: 'Fée',
    wayfinderMagician: 'Magicien',
    wayfinderPedestal: 'Piédestal'
  },
  swapKeyHint: 'Monture',
  swingKeyHint: 'Taper',
  teaserClosingMode: 'Soirée',
  teaserOpeningMode: 'Début',
  teaserReplay: 'Rejouer !',
  teaserSubtitle: 'Touche les lettres !',
  teaserTitle: 'Le monde de Gaspacho — Bientôt !',
  timerLabel: 'Temps restant de la partie',
  title: 'Le monde de Gaspacho',
  titlePrefix: 'Le monde de',
  unlockFamilyError: 'Mauvais code !',
  unlockFamilyPlaceholder: 'Code famille',
  unlockFamilySubmit: 'Débloquer',
  unlockFamilyToggle: 'Espace famille',
  weather: {
    flashlight: 'Nuit à la lampe torche !',
    leaves: 'Tourbillon de feuilles !',
    rain: 'Pluie de crayons !',
    snow: 'Neige qui rebondit !'
  }
} as const
