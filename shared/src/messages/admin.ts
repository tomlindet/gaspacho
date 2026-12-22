// French UI copy for the family admin panel (/admin, Track E).

export const ADMIN_MESSAGES = {
  addPlayer: 'Ajouter un joueur',
  archive: 'Archiver',
  archivedBadge: 'Archivé',
  assetsTitle: 'Bibliothèque de dessins',
  avatarLabel: 'Avatar dessiné',
  coinsLabel: 'Pièces',
  enemyHpLabel: 'Coups pour vaincre',
  foodEffectLabel: 'Effet rigolo',
  grantCoins: (delta: number) => (delta > 0 ? `+${String(delta)}` : String(delta)),
  loginButton: 'Déverrouiller',
  loginError: 'Code incorrect.',
  loginTitle: 'Accès famille',
  logout: 'Verrouiller',
  noAssets: 'Aucun dessin pour le moment.',
  noPlayers: 'Aucun joueur créé.',
  openScanner: 'Scanner un dessin',
  passcodePlaceholder: 'Code secret',
  playerNamePlaceholder: 'Prénom du joueur',
  playersTitle: 'Joueurs & pièces',
  restore: 'Restaurer',
  sessionMinutesLabel: 'Durée d’une partie (minutes)',
  showArchived: 'Afficher les archives',
  solidLabel: 'Obstacle solide',
  title: 'Gaspacho — Administration',
  weaponReachLabel: 'Portée de l’arme (px)'
} as const
