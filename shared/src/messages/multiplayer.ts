// French UI copy for multiplayer rooms, join flow, overtime extension, and 2D Paper Duel Arena.

export const MULTIPLAYER_MESSAGES = {
  connectedCount: (count: number): string =>
    count === 1 ? '1 joueur' : `${String(count)} joueurs`,
  connectionLost: 'Connexion perdue… reconnexion !',
  duelBrawlOver: 'FIN DU COMBAT !',
  duelBrawlSubtitle: 'Bravo tout le monde !',
  duelButton: 'Duel 2D !',
  duelCountdownGo: 'BASTON !',
  duelMatchWin: (name: string): string => `${name} remporte le Duel !`,
  duelRematch: 'Revanche !',
  duelRoundLabel: (round: number): string => `Manche ${String(round)}`,
  duelRoundWin: (name: string): string => `${name} gagne la manche !`,
  duelStartButton: 'Lancer le Duel !',
  duelTitle: 'Arène Duel 2D',
  duelWaiting: 'En attente d’un autre joueur…',
  joinChoiceSubtitle: 'Une partie est déjà en cours !',
  joinChoiceTitle: 'Jouer ensemble ?',
  joinRoomButton: (hostName: string, mode: 'coop' | 'duel'): string =>
    mode === 'duel' ? `Rejoindre le Duel de ${hostName} !` : `Rejoindre ${hostName} !`,
  modeCoopLabel: 'Aventure',
  modeDuelLabel: 'Duel 2D',
  overtimeBoss: 'Prolongation : finis le Giga-Boss !',
  overtimeDuel: 'Prolongation : finis le Duel !',
  playAloneButton: 'Jouer seul',
  roomBadge: (code: string): string => `Salle ${code}`,
  roomFullError: 'La partie est complète (4 joueurs max).',
  roomSubtitle: (playerCount: number, minutesLeft: number): string =>
    `${String(playerCount)} joueur${playerCount > 1 ? 's' : ''} · ~${String(minutesLeft)} min restantes`
} as const
