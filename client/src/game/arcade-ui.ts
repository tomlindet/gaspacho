// Non-reader friendly play overlay: 4 fixed player slots with happy DiceBear avatars, coins, hero picker.
import {
  type ActiveRoomSummary,
  type ActiveSession,
  type Asset,
  FR,
  type Player,
  PLAYER_SLOT_COLORS,
  PLAYER_SLOTS_MAX,
  ROOM_JOIN_MIN_REMAINING_MS,
  type RoomMode
} from '@gaspacho/shared'

import {
  fetchAssets,
  fetchCurrentSession,
  fetchPlayers,
  startArcadeSession
} from '../api/client.ts'
import { createIcon, setIconLabel } from '../hand-drawn.ts'
import { isMuted, playSound, toggleMuted, unlockAudio } from './audio.ts'
import { fetchActiveRooms } from './net-client.ts'
import { getHeroDataUrl, type HeroOption, type SpriteCache } from './sprites.ts'

export type ArcadeLaunchPayload = {
  session: ActiveSession | null
  hero: HeroOption
  player: Player | null
  isFreePlay: boolean
  mode: RoomMode
  joinRoom: ActiveRoomSummary | null
  showPlayerBadges: boolean
}

export type ArcadeUiController = {
  openHome: (opts?: { keepHidden?: boolean }) => Promise<void>
  reveal: () => void
  showFarewell: (hero: HeroOption, sprites: SpriteCache) => void
  hide: () => void
  refreshAssetsCallback: (assets: Asset[]) => void
}

type ScreenState =
  | { phase: 'loading' }
  | { phase: 'players'; errorText: string | null }
  | {
      phase: 'coin-gate'
      player: Player
      checking: boolean
      activeSession: ActiveSession | null
      errorText: string | null
      busy: boolean
    }
  | {
      phase: 'hero-pick'
      player: Player | null
      session: ActiveSession | null
      isFreePlay: boolean
      selectedMode: RoomMode
      busy: boolean
      errorText: string | null
    }
  | {
      phase: 'room-choice'
      player: Player
      session: ActiveSession
      hero: HeroOption
      rooms: ActiveRoomSummary[]
    }
  | { phase: 'farewell'; hero: HeroOption }

export function createArcadeUi(options: {
  container: HTMLElement
  getSprites: () => SpriteCache
  getHeroOptions: () => HeroOption[]
  onAssetsLoaded: (assets: Asset[]) => void
  onLaunchGame: (payload: ArcadeLaunchPayload) => void
  onReturnToArcade: () => void
}): ArcadeUiController {
  const { container } = options
  let players: Player[] = []
  let assets: Asset[] = []
  let screen: ScreenState = { phase: 'loading' }
  let screenSeq = 0
  let farewellTimeoutId: number | null = null

  function clearFarewellTimer(): void {
    if (farewellTimeoutId !== null) {
      window.clearTimeout(farewellTimeoutId)
      farewellTimeoutId = null
    }
  }

  function refreshAssetsCallback(nextAssets: Asset[]): void {
    assets = nextAssets
    options.onAssetsLoaded(nextAssets)
  }

  function setScreen(next: ScreenState): number {
    screenSeq += 1
    screen = next
    return screenSeq
  }

  async function openHome(opts?: { keepHidden?: boolean }): Promise<void> {
    clearFarewellTimer()
    container.classList.remove('is-farewell-mode')
    if (!opts?.keepHidden) {
      container.hidden = false
    }
    const seq = setScreen({ phase: 'loading' })
    render()

    const [playersRes, assetsRes] = await Promise.all([fetchPlayers(), fetchAssets()])
    if (seq !== screenSeq) return

    if (assetsRes.ok) {
      refreshAssetsCallback(assetsRes.value.assets)
    }

    if (playersRes.ok) {
      players = playersRes.value.players
        .filter((p) => p.archivedAt === null)
        .slice(0, PLAYER_SLOTS_MAX)
      setScreen({ errorText: null, phase: 'players' })
    } else {
      players = []
      setScreen({ errorText: FR.arcade.loadError, phase: 'players' })
    }
    render()
  }

  function reveal(): void {
    container.classList.remove('is-farewell-mode')
    container.hidden = false
  }

  function selectPlayer(player: Player): void {
    unlockAudio()
    playSound('stepHop')
    const seq = setScreen({
      activeSession: null,
      busy: false,
      checking: true,
      errorText: null,
      phase: 'coin-gate',
      player
    })
    render()

    void fetchCurrentSession(player.id).then((res) => {
      if (seq !== screenSeq || screen.phase !== 'coin-gate') return
      screen = {
        ...screen,
        activeSession: res.ok ? res.value.session : null,
        checking: false
      }
      render()
    })
  }

  function handleStartOrResume(): void {
    if (screen.phase !== 'coin-gate' || screen.busy) return
    unlockAudio()
    const currentPlayer = screen.player
    const existing = screen.activeSession

    if (existing) {
      playSound('powerUp')
      setScreen({
        busy: false,
        errorText: null,
        isFreePlay: false,
        phase: 'hero-pick',
        player: currentPlayer,
        selectedMode: 'coop',
        session: existing
      })
      render()
      return
    }

    if (currentPlayer.coins <= 0) return

    // Do not start the server session timer yet: wait until the child actually picks a hero!
    playSound('coinClink')
    setScreen({
      busy: false,
      errorText: null,
      isFreePlay: false,
      phase: 'hero-pick',
      player: currentPlayer,
      selectedMode: 'coop',
      session: null
    })
    render()
  }

  function startFreePlay(): void {
    unlockAudio()
    playSound('coinClink')
    setScreen({
      busy: false,
      errorText: null,
      isFreePlay: true,
      phase: 'hero-pick',
      player: null,
      selectedMode: 'coop',
      session: null
    })
    render()
  }

  function launchGame(payload: ArcadeLaunchPayload): void {
    playSound('powerUp')
    container.hidden = true
    options.onLaunchGame(payload)
  }

  async function pickHero(hero: HeroOption): Promise<void> {
    if (screen.phase !== 'hero-pick' || screen.busy) return
    unlockAudio()

    let session = screen.session
    let player = screen.player
    const isFreePlay = screen.isFreePlay
    const selectedMode = screen.selectedMode

    if (!isFreePlay && !session && player) {
      const currentHeroPick = screen
      const seq = setScreen({ ...currentHeroPick, busy: true, errorText: null })
      render()

      const res = await startArcadeSession(player.id)
      if (seq !== screenSeq) return

      if (!res.ok) {
        playSound('chaosBurst')
        screen = {
          ...currentHeroPick,
          busy: false,
          errorText: FR.arcade.sessionError
        }
        render()
        return
      }

      session = res.value
      player = {
        ...player,
        coins: res.value.coinsRemaining
      }
      players = players.map((p) => (p.id === player?.id ? player : p))
    }

    if (!isFreePlay && session && player && selectedMode === 'coop') {
      const currentHeroPick = screen
      const seq = setScreen({
        busy: true,
        errorText: null,
        isFreePlay: false,
        phase: 'hero-pick',
        player,
        selectedMode,
        session
      })
      render()

      const activeRooms = await fetchActiveRooms()
      if (seq !== screenSeq) return

      const joinableRooms = activeRooms.filter(
        (room) =>
          room.remainingMs > ROOM_JOIN_MIN_REMAINING_MS &&
          room.hostPlayerId !== player.id &&
          room.playerCount < room.maxPlayers
      )

      if (joinableRooms.length > 0) {
        playSound('powerUp')
        setScreen({
          hero,
          phase: 'room-choice',
          player,
          rooms: joinableRooms,
          session
        })
        render()
        return
      }

      screen = { ...currentHeroPick, busy: false, player, session }
    }

    launchGame({
      hero,
      isFreePlay,
      joinRoom: null,
      mode: selectedMode,
      player,
      session,
      showPlayerBadges: player?.showPlayerBadges ?? true
    })
  }

  function showFarewell(hero: HeroOption): void {
    clearFarewellTimer()
    container.classList.add('is-farewell-mode')
    container.hidden = false
    setScreen({ hero, phase: 'farewell' })
    render()
    farewellTimeoutId = window.setTimeout(() => {
      options.onReturnToArcade()
    }, 14_000)
  }

  function hide(): void {
    clearFarewellTimer()
    container.classList.remove('is-farewell-mode')
    container.hidden = true
  }

  function buildPlayerAvatarElement(player: Player, slotIndex: number, large = false): HTMLElement {
    if (player.avatarUrl) {
      const img = document.createElement('img')
      img.className = large
        ? 'player-avatar is-slot-avatar is-large'
        : 'player-avatar is-slot-avatar'
      img.src = player.avatarUrl
      img.alt = player.name
      return img
    }
    const badge = document.createElement('div')
    badge.className = large ? 'player-avatar-initial is-large' : 'player-avatar-initial'
    const color =
      PLAYER_SLOT_COLORS[Math.max(0, slotIndex) % PLAYER_SLOT_COLORS.length] ?? '#f5c423'
    badge.style.backgroundColor = color
    const trimmed = player.name.trim()
    badge.textContent = trimmed.length > 0 ? trimmed.charAt(0).toUpperCase() : '?'
    return badge
  }

  // The child's painted wooden letters spell the name, so the title is art rather than chrome.
  function buildLetterTitle(): HTMLElement {
    const title = document.createElement('h1')
    title.className = 'arcade-logo'
    title.setAttribute('aria-label', FR.arcade.title)

    const prefix = document.createElement('span')
    prefix.className = 'arcade-logo-prefix'
    prefix.textContent = FR.arcade.titlePrefix

    const word = document.createElement('span')
    word.className = 'arcade-logo-word'
    const seen = new Set<string>()
    for (const letter of FR.common.appName.toUpperCase()) {
      const img = document.createElement('img')
      // The second "A" has its own painted block.
      img.src = `/letters/${letter === 'A' && seen.has(letter) ? 'A2' : letter}.webp?v=3`
      img.alt = ''
      seen.add(letter)
      word.append(img)
    }

    title.append(prefix, word)
    return title
  }

  function renderCornerTools(): HTMLElement {
    const bar = document.createElement('nav')
    bar.className = 'arcade-corner-tools'

    const muteBtn = document.createElement('button')
    muteBtn.type = 'button'
    muteBtn.className = 'arcade-chip-btn'
    const syncMuteLabel = (): void => {
      const label = isMuted() ? FR.arcade.soundMuted : FR.arcade.soundToggle
      setIconLabel(muteBtn, isMuted() ? 'soundOff' : 'soundOn', label)
      muteBtn.setAttribute('aria-label', label)
    }
    syncMuteLabel()
    muteBtn.addEventListener('click', () => {
      toggleMuted()
      syncMuteLabel()
    })

    const scanLink = document.createElement('a')
    scanLink.href = '/scan/'
    scanLink.className = 'arcade-chip-btn'
    scanLink.setAttribute('aria-label', FR.arcade.scanLink)
    setIconLabel(scanLink, 'camera', FR.arcade.scanLink)

    const adminLink = document.createElement('a')
    adminLink.href = '/admin/'
    adminLink.className = 'arcade-chip-btn'
    adminLink.setAttribute('aria-label', FR.arcade.adminLink)
    setIconLabel(adminLink, 'key', FR.arcade.adminLink)

    bar.append(muteBtn, scanLink, adminLink)
    return bar
  }

  function getCustomCoinUrl(): string | null {
    let best: Asset | null = null
    for (const asset of assets) {
      if (
        asset.deletedAt !== null ||
        asset.category !== 'story' ||
        asset.meta.storyRole !== 'arcade_coin'
      ) {
        continue
      }
      if (!best || asset.createdAt >= best.createdAt) {
        best = asset
      }
    }
    return best?.spriteUrl ?? null
  }

  function renderCoinStack(coins: number): HTMLElement {
    const wrap = document.createElement('div')
    wrap.className = 'coin-stack'
    const unit = coins === 1 ? FR.arcade.coinSingular : FR.arcade.coinPlural
    wrap.setAttribute('aria-label', `${String(coins)} ${unit}`)

    const shown = Math.min(coins, 7)
    if (shown === 0) {
      const empty = document.createElement('span')
      empty.className = 'gold-coin is-missing'
      wrap.append(empty)
    } else {
      const customCoinUrl = getCustomCoinUrl()
      for (let i = 0; i < shown; i++) {
        if (customCoinUrl) {
          const img = document.createElement('img')
          img.className = 'gold-coin-sprite'
          img.src = customCoinUrl
          img.alt = ''
          img.style.animationDelay = `${String(i * 60)}ms`
          wrap.append(img)
        } else {
          const coin = document.createElement('span')
          coin.className = 'gold-coin'
          coin.style.animationDelay = `${String(i * 60)}ms`
          wrap.append(coin)
        }
      }
      if (coins > shown) {
        const more = document.createElement('span')
        more.className = 'coin-more'
        more.textContent = `+${String(coins - shown)}`
        wrap.append(more)
      }
    }
    return wrap
  }

  function render(): void {
    container.innerHTML = ''
    container.append(renderCornerTools())

    const card = document.createElement('div')
    card.className = 'arcade-card'

    if (screen.phase === 'loading') {
      const title = buildLetterTitle()
      const loading = document.createElement('p')
      loading.className = 'arcade-subtitle'
      loading.textContent = FR.common.loading
      card.append(title, loading)
      container.append(card)
      return
    }

    if (screen.phase === 'players') {
      const title = buildLetterTitle()
      card.append(title)

      const prompt = document.createElement('p')
      prompt.className = 'arcade-subtitle'
      prompt.textContent = FR.arcade.pickPlayer
      card.append(prompt)

      if (screen.errorText) {
        const notice = document.createElement('p')
        notice.className = 'arcade-notice'
        notice.textContent = screen.errorText
        card.append(notice)
      }

      if (players.length > 0) {
        const grid = document.createElement('div')
        grid.className = 'player-grid'
        players.forEach((player, slotIndex) => {
          const btn = document.createElement('button')
          btn.type = 'button'
          btn.className = 'player-tile'

          const avatarEl = buildPlayerAvatarElement(player, slotIndex, false)

          const name = document.createElement('span')
          name.className = 'player-name'
          name.textContent = player.name

          btn.append(avatarEl, name, renderCoinStack(player.coins))
          btn.addEventListener('click', () => {
            selectPlayer(player)
          })
          grid.append(btn)
        })
        card.append(grid)
      } else {
        const empty = document.createElement('p')
        empty.className = 'arcade-notice'
        empty.textContent = FR.arcade.noPlayers
        card.append(empty)

        const freeBtn = document.createElement('button')
        freeBtn.type = 'button'
        freeBtn.className = 'big-arcade-btn is-gold'
        setIconLabel(freeBtn, 'play', FR.arcade.freePlay)
        freeBtn.addEventListener('click', startFreePlay)
        card.append(freeBtn)
      }

      container.append(card)
      return
    }

    if (screen.phase === 'coin-gate') {
      const player = screen.player
      const backBtn = document.createElement('button')
      backBtn.type = 'button'
      backBtn.className = 'arcade-back-btn'
      setIconLabel(backBtn, 'back', FR.arcade.backToArcade)
      backBtn.addEventListener('click', () => {
        setScreen({ errorText: null, phase: 'players' })
        render()
      })
      card.append(backBtn)

      const slotIndex = Math.max(
        0,
        players.findIndex((p) => p.id === player.id)
      )
      const avatar = buildPlayerAvatarElement(player, slotIndex, true)
      card.append(avatar)

      const name = document.createElement('h2')
      name.className = 'arcade-title is-medium'
      name.textContent = player.name
      card.append(name, renderCoinStack(player.coins))

      if (screen.checking) {
        const wait = document.createElement('p')
        wait.className = 'arcade-subtitle'
        wait.textContent = FR.arcade.checkingSession
        card.append(wait)
      } else if (screen.activeSession) {
        const badge = document.createElement('div')
        badge.className = 'arcade-badge is-green'
        badge.textContent = FR.arcade.sessionActiveBadge
        const resumeBtn = document.createElement('button')
        resumeBtn.type = 'button'
        resumeBtn.className = 'big-arcade-btn is-green'
        setIconLabel(resumeBtn, 'play', FR.arcade.resumeSession)
        resumeBtn.addEventListener('click', () => {
          handleStartOrResume()
        })
        card.append(badge, resumeBtn)
      } else if (player.coins > 0) {
        const coinBtn = document.createElement('button')
        coinBtn.type = 'button'
        coinBtn.className = 'big-arcade-btn is-gold is-pulsing'
        coinBtn.disabled = screen.busy
        const customCoinUrl = getCustomCoinUrl()
        if (customCoinUrl) {
          const icon = document.createElement('img')
          icon.className = 'big-arcade-btn-icon'
          icon.src = customCoinUrl
          icon.alt = ''
          const text = document.createElement('span')
          text.textContent = FR.arcade.insertCoin
          coinBtn.append(icon, text)
        } else {
          const coin = document.createElement('span')
          coin.className = 'gold-coin'
          const text = document.createElement('span')
          text.textContent = FR.arcade.insertCoin
          coinBtn.append(coin, text)
        }
        coinBtn.addEventListener('click', () => {
          handleStartOrResume()
        })
        card.append(coinBtn)
      } else {
        const jar = document.createElement('div')
        jar.className = 'empty-jar-banner'
        const icon = document.createElement('span')
        icon.className = 'gold-coin is-missing'
        const msg = document.createElement('span')
        msg.textContent = FR.arcade.emptyJar
        jar.append(icon, msg)
        card.append(jar)
      }

      if (screen.errorText) {
        const errP = document.createElement('p')
        errP.className = 'arcade-notice'
        errP.textContent = screen.errorText
        card.append(errP)
      }

      container.append(card)
      return
    }

    if (screen.phase === 'hero-pick') {
      if (!screen.session) {
        const backBtn = document.createElement('button')
        backBtn.type = 'button'
        backBtn.className = 'arcade-back-btn'
        backBtn.disabled = screen.busy
        setIconLabel(backBtn, 'back', FR.arcade.backToArcade)
        backBtn.addEventListener('click', () => {
          setScreen({ errorText: null, phase: 'players' })
          render()
        })
        card.append(backBtn)
      }

      const title = document.createElement('h2')
      title.className = 'arcade-title is-medium'
      title.textContent = FR.arcade.pickHero
      card.append(title)

      const modeGroup = document.createElement('div')
      modeGroup.className = 'mode-pill-group'
      modeGroup.setAttribute('role', 'group')
      const modeChoices: { mode: RoomMode; label: string }[] = [
        { label: FR.multiplayer.modeCoopLabel, mode: 'coop' },
        { label: FR.multiplayer.modeDuelLabel, mode: 'duel' }
      ]
      for (const choice of modeChoices) {
        const pill = document.createElement('button')
        pill.type = 'button'
        const isActive = screen.selectedMode === choice.mode
        pill.className = isActive ? 'mode-pill is-active' : 'mode-pill'
        pill.setAttribute('aria-pressed', String(isActive))
        pill.disabled = screen.busy
        pill.textContent = choice.label
        pill.addEventListener('click', () => {
          if (screen.phase !== 'hero-pick' || screen.busy || screen.selectedMode === choice.mode) {
            return
          }
          playSound('stepHop')
          screen = { ...screen, selectedMode: choice.mode }
          render()
        })
        modeGroup.append(pill)
      }
      card.append(modeGroup)

      if (screen.errorText) {
        const errP = document.createElement('p')
        errP.className = 'arcade-notice'
        errP.textContent = screen.errorText
        card.append(errP)
      }

      const heroes = options.getHeroOptions()
      if (heroes.length === 0) {
        const empty = document.createElement('p')
        empty.className = 'arcade-notice'
        empty.textContent = FR.arcade.noHeroes
        card.append(empty)

        const scanCta = document.createElement('a')
        scanCta.href = '/scan/'
        scanCta.className = 'big-arcade-btn is-gold'
        setIconLabel(scanCta, 'camera', FR.arcade.scanLink)
        card.append(scanCta)
      } else {
        const grid = document.createElement('div')
        grid.className = 'hero-grid'
        for (const hero of heroes) {
          const tile = document.createElement('button')
          tile.type = 'button'
          tile.className = 'hero-tile'
          tile.disabled = screen.busy

          const img = document.createElement('img')
          img.className = 'hero-portrait'
          img.src = hero.spriteUrl ?? getHeroDataUrl(options.getSprites(), hero.fallbackKey)
          img.alt = hero.name

          const label = document.createElement('span')
          label.className = 'hero-name'
          label.textContent = hero.name

          tile.append(img, label)
          tile.addEventListener('click', () => {
            void pickHero(hero)
          })
          grid.append(tile)
        }
        card.append(grid)
      }

      const hint = document.createElement('p')
      hint.className = 'arcade-controls-hint'
      const isCoarsePointer =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches
      hint.textContent = isCoarsePointer ? FR.arcade.controlsHintTouch : FR.arcade.controlsHint
      card.append(hint)

      container.append(card)
      return
    }

    if (screen.phase === 'room-choice') {
      const { hero, player, rooms, session } = screen

      const title = document.createElement('h2')
      title.className = 'arcade-title is-medium'
      title.textContent = FR.multiplayer.joinChoiceTitle
      card.append(title)

      const subtitle = document.createElement('p')
      subtitle.className = 'arcade-subtitle'
      subtitle.textContent = FR.multiplayer.joinChoiceSubtitle
      card.append(subtitle)

      const list = document.createElement('div')
      list.className = 'room-choice-list'
      for (const room of rooms) {
        const joinBtn = document.createElement('button')
        joinBtn.type = 'button'
        joinBtn.className = 'big-arcade-btn is-gold room-join-btn'

        const mainLine = document.createElement('span')
        mainLine.className = 'room-join-title'
        mainLine.textContent = FR.multiplayer.joinRoomButton(room.hostPlayerName, room.mode)

        const subLine = document.createElement('span')
        subLine.className = 'room-join-meta'
        const minutesLeft = Math.max(1, Math.ceil(room.remainingMs / 60_000))
        subLine.textContent = FR.multiplayer.roomSubtitle(room.playerCount, minutesLeft)

        joinBtn.append(mainLine, subLine)
        joinBtn.addEventListener('click', () => {
          launchGame({
            hero,
            isFreePlay: false,
            joinRoom: room,
            mode: room.mode,
            player,
            session,
            showPlayerBadges: player.showPlayerBadges
          })
        })
        list.append(joinBtn)
      }
      card.append(list)

      const altRow = document.createElement('div')
      altRow.className = 'room-choice-actions'

      const soloBtn = document.createElement('button')
      soloBtn.type = 'button'
      soloBtn.className = 'big-arcade-btn is-green'
      setIconLabel(soloBtn, 'play', FR.multiplayer.playAloneButton)
      soloBtn.addEventListener('click', () => {
        launchGame({
          hero,
          isFreePlay: false,
          joinRoom: null,
          mode: 'coop',
          player,
          session,
          showPlayerBadges: player.showPlayerBadges
        })
      })

      const duelBtn = document.createElement('button')
      duelBtn.type = 'button'
      duelBtn.className = 'big-arcade-btn'
      duelBtn.textContent = FR.multiplayer.duelButton
      duelBtn.addEventListener('click', () => {
        launchGame({
          hero,
          isFreePlay: false,
          joinRoom: null,
          mode: 'duel',
          player,
          session,
          showPlayerBadges: player.showPlayerBadges
        })
      })

      altRow.append(soloBtn, duelBtn)
      card.append(altRow)
      container.append(card)
      return
    }

    // Farewell sunset screen!
    card.className = 'arcade-card is-farewell'
    const heroImg = document.createElement('img')
    heroImg.className = 'player-avatar is-large is-waving'
    heroImg.src =
      screen.hero.spriteUrl ?? getHeroDataUrl(options.getSprites(), screen.hero.fallbackKey)
    heroImg.alt = screen.hero.name

    const title = document.createElement('h2')
    title.className = 'arcade-title is-medium'
    title.textContent = FR.arcade.playAgainLater

    const sub = document.createElement('p')
    sub.className = 'arcade-subtitle'
    sub.textContent = FR.arcade.farewellSubtitle

    const back = document.createElement('button')
    back.type = 'button'
    back.className = 'big-arcade-btn is-gold'
    back.replaceChildren(createIcon('sun'), FR.arcade.backToArcade)
    back.addEventListener('click', () => {
      options.onReturnToArcade()
    })

    card.append(heroImg, title, sub, back)
    container.append(card)
  }

  return {
    hide,
    openHome,
    refreshAssetsCallback,
    reveal,
    showFarewell
  }
}
