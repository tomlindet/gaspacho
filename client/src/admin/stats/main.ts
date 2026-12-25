// Entry point for the admin-only gameplay statistics & coin history page (/admin/stats).
import {
  type AdminStatsResponse,
  type CoinEvent,
  FR,
  PLAYER_SLOT_COLORS,
  type PlayerAggregatedStats,
  type SessionStats
} from '@gaspacho/shared'

import { adminLogin, fetchAdminMe } from '../../api/client.ts'
import '../admin.css'
import { adminLogout, fetchAdminStats } from '../admin-api.ts'
import { clearAndAppend, el, getInitial } from '../dom.ts'
import './stats.css'

type BannerState = {
  kind: 'error' | 'info' | 'success'
  message: string
}

type CoinFilter = 'all' | 'given' | 'spent'

type StatsAppState = {
  authStatus: 'authenticated' | 'checking' | 'unauthenticated'
  banner: BannerState | null
  data: AdminStatsResponse | null
  selectedPlayerId: string | null
  coinFilter: CoinFilter
  gamesPage: number
  coinsPage: number
}

const STATS_PAGE_SIZE = 25

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat('fr-FR', {
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  month: 'short',
  year: 'numeric'
})

const rootElement = document.querySelector<HTMLElement>('#admin-stats-root')
if (rootElement) {
  document.title = FR.admin.stats.title
  rootElement.className = 'admin-shell'
  void startStatsApp(rootElement)
}

function formatDurationMs(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000))
  const hours = Math.floor(totalSec / 3600)
  const minutes = Math.floor((totalSec % 3600) / 60)
  const seconds = totalSec % 60
  if (hours > 0) {
    return `${String(hours)} h ${String(minutes).padStart(2, '0')} min`
  }
  if (minutes > 0) {
    return `${String(minutes)} min ${String(seconds).padStart(2, '0')} s`
  }
  return `${String(seconds)} s`
}

function formatDateTime(timestampMs: number): string {
  return DATE_TIME_FORMATTER.format(new Date(timestampMs))
}

function formatCoinNote(event: CoinEvent): string {
  const note = event.note?.trim()
  if (note === 'Session start') return FR.admin.stats.coinNoteSessionStart
  if (note === 'Initial balance') return FR.admin.stats.coinNoteInitial
  if (note && note.length > 0) return note
  return event.delta > 0 ? FR.admin.stats.coinNoteManualAdd : FR.admin.stats.coinNoteManualRemove
}

function getSlotColor(slotNumber: number | null, fallbackIndex: number): string {
  const idx = slotNumber !== null ? slotNumber - 1 : fallbackIndex
  return PLAYER_SLOT_COLORS[idx % PLAYER_SLOT_COLORS.length] ?? '#f5c423'
}

function buildAvatarNode(entry: PlayerAggregatedStats, index: number): HTMLElement {
  if (entry.player.avatarUrl) {
    const img = el('img', 'admin-player-avatar')
    img.src = entry.player.avatarUrl
    img.alt = entry.player.name
    return img
  }
  const badge = el('span', 'admin-player-initial', getInitial(entry.player.name))
  badge.style.backgroundColor = getSlotColor(entry.slotNumber, index)
  return badge
}

async function startStatsApp(root: HTMLElement): Promise<void> {
  const state: StatsAppState = {
    authStatus: 'checking',
    banner: null,
    coinFilter: 'all',
    coinsPage: 1,
    data: null,
    gamesPage: 1,
    selectedPlayerId: null
  }

  const bannerHost = el('div')
  const contentHost = el('div')
  contentHost.style.display = 'flex'
  contentHost.style.flexDirection = 'column'
  contentHost.style.gap = '20px'

  const setBanner = (kind: BannerState['kind'], message: string): void => {
    state.banner = { kind, message }
    renderBanner()
  }

  const renderBanner = (): void => {
    if (!state.banner) {
      bannerHost.replaceChildren()
      return
    }
    const banner = el('div', `admin-banner admin-banner-${state.banner.kind}`)
    banner.setAttribute('role', state.banner.kind === 'error' ? 'alert' : 'status')
    banner.append(el('span', undefined, state.banner.message))

    const dismissBtn = el('button', 'admin-btn admin-btn-ghost admin-btn-sm', FR.common.close)
    dismissBtn.type = 'button'
    dismissBtn.addEventListener('click', () => {
      state.banner = null
      renderBanner()
    })
    banner.append(dismissBtn)
    clearAndAppend(bannerHost, banner)
  }

  const renderContent = (): void => {
    const data = state.data
    if (!data) {
      clearAndAppend(contentHost, el('div', 'admin-empty', FR.common.loading))
      return
    }

    const playerColorById = new Map<string, string>()
    data.players.forEach((entry, index) => {
      playerColorById.set(entry.player.id, getSlotColor(entry.slotNumber, index))
    })

    const selectedEntry = state.selectedPlayerId
      ? (data.players.find((p) => p.player.id === state.selectedPlayerId) ?? null)
      : null

    const visiblePlayers = selectedEntry ? [selectedEntry] : data.players
    const totals = visiblePlayers.reduce(
      (acc, entry) => ({
        boonsCollected: acc.boonsCollected + entry.boonsCollected,
        bossKilled: acc.bossKilled + entry.bossKilled,
        chaosTriggered: acc.chaosTriggered + entry.chaosTriggered,
        coinsBalance: acc.coinsBalance + entry.player.coins,
        coinsGiven: acc.coinsGiven + entry.coinsGiven,
        coinsSpent: acc.coinsSpent + entry.coinsSpent,
        crystalsCollected: acc.crystalsCollected + entry.crystalsCollected,
        enemiesKilled: acc.enemiesKilled + entry.enemiesKilled,
        foodEaten: acc.foodEaten + entry.foodEaten,
        gamesPlayed: acc.gamesPlayed + entry.gamesPlayed,
        geodeTimeMs: acc.geodeTimeMs + entry.geodeTimeMs,
        mountsRidden: acc.mountsRidden + entry.mountsRidden,
        playTimeMs: acc.playTimeMs + entry.playTimeMs,
        randomEventsSeen: acc.randomEventsSeen + entry.randomEventsSeen,
        weaponsPicked: acc.weaponsPicked + entry.weaponsPicked,
        weatherEventsSeen: acc.weatherEventsSeen + entry.weatherEventsSeen
      }),
      {
        boonsCollected: 0,
        bossKilled: 0,
        chaosTriggered: 0,
        coinsBalance: 0,
        coinsGiven: 0,
        coinsSpent: 0,
        crystalsCollected: 0,
        enemiesKilled: 0,
        foodEaten: 0,
        gamesPlayed: 0,
        geodeTimeMs: 0,
        mountsRidden: 0,
        playTimeMs: 0,
        randomEventsSeen: 0,
        weaponsPicked: 0,
        weatherEventsSeen: 0
      }
    )

    // Section 1: Filter bar + Aggregated KPIs + Per-slot player cards.
    const overviewSection = el('section', 'admin-section')
    const overviewHeader = el('div', 'admin-section-header')
    overviewHeader.append(
      el(
        'h2',
        undefined,
        selectedEntry
          ? `${FR.admin.stats.totalsTitle} — ${selectedEntry.player.name}`
          : FR.admin.stats.overviewTitle
      )
    )
    overviewSection.append(overviewHeader)

    const filterBar = el('div', 'stats-filter-bar')
    const allPill = el(
      'button',
      state.selectedPlayerId === null ? 'stats-player-pill is-active' : 'stats-player-pill',
      FR.admin.stats.allPlayers
    )
    allPill.type = 'button'
    allPill.addEventListener('click', () => {
      state.selectedPlayerId = null
      state.gamesPage = 1
      state.coinsPage = 1
      renderContent()
    })
    filterBar.append(allPill)

    data.players.forEach((entry, index) => {
      const isActive = state.selectedPlayerId === entry.player.id
      const pill = el('button', isActive ? 'stats-player-pill is-active' : 'stats-player-pill')
      pill.type = 'button'
      const dot = el('span', 'stats-pill-dot')
      dot.style.backgroundColor = getSlotColor(entry.slotNumber, index)
      const labelText =
        entry.slotNumber !== null
          ? `${entry.player.name} (${FR.admin.playerSlotBadge(entry.slotNumber)})`
          : `${entry.player.name} (${FR.admin.archivedBadge})`
      pill.append(dot, el('span', undefined, labelText))
      pill.addEventListener('click', () => {
        state.selectedPlayerId = isActive ? null : entry.player.id
        state.gamesPage = 1
        state.coinsPage = 1
        renderContent()
      })
      filterBar.append(pill)
    })
    overviewSection.append(filterBar)

    const kpiGrid = el('div', 'stats-kpi-grid')
    const kpiItems: { label: string; value: string; highlight?: boolean }[] = [
      { highlight: true, label: FR.admin.stats.gamesPlayed, value: String(totals.gamesPlayed) },
      {
        highlight: true,
        label: FR.admin.stats.playTime,
        value: formatDurationMs(totals.playTimeMs)
      },
      { label: FR.admin.stats.geodeTime, value: formatDurationMs(totals.geodeTimeMs) },
      { label: FR.admin.stats.enemiesKilled, value: String(totals.enemiesKilled) },
      { label: FR.admin.stats.bossKilled, value: String(totals.bossKilled) },
      { label: FR.admin.stats.foodEaten, value: String(totals.foodEaten) },
      { label: FR.admin.stats.randomEventsSeen, value: String(totals.randomEventsSeen) },
      { label: FR.admin.stats.weatherEventsSeen, value: String(totals.weatherEventsSeen) },
      { label: FR.admin.stats.boonsCollected, value: String(totals.boonsCollected) },
      { label: FR.admin.stats.crystalsCollected, value: String(totals.crystalsCollected) },
      { label: FR.admin.stats.weaponsPicked, value: String(totals.weaponsPicked) },
      { label: FR.admin.stats.mountsRidden, value: String(totals.mountsRidden) },
      { label: FR.admin.stats.chaosTriggered, value: String(totals.chaosTriggered) },
      { label: FR.admin.stats.coinsGiven, value: `+${String(totals.coinsGiven)}` },
      { label: FR.admin.stats.coinsSpent, value: `-${String(totals.coinsSpent)}` },
      { label: FR.admin.stats.coinsBalance, value: String(totals.coinsBalance) }
    ]

    for (const item of kpiItems) {
      const card = el('div', item.highlight ? 'stats-kpi-card is-highlight' : 'stats-kpi-card')
      card.append(
        el('span', 'stats-kpi-value', item.value),
        el('span', 'stats-kpi-label', item.label)
      )
      kpiGrid.append(card)
    }
    overviewSection.append(kpiGrid)

    if (data.players.length > 0) {
      overviewSection.append(el('p', 'stats-hint', FR.admin.stats.filterHint))
      const playersGrid = el('div', 'stats-players-grid')

      data.players.forEach((entry, index) => {
        const isSelected = state.selectedPlayerId === entry.player.id
        const classes = ['stats-player-card']
        if (isSelected) classes.push('is-selected')
        if (entry.player.archivedAt !== null) classes.push('is-archived')
        const card = el('button', classes.join(' '))
        card.type = 'button'
        card.addEventListener('click', () => {
          state.selectedPlayerId = isSelected ? null : entry.player.id
          state.gamesPage = 1
          state.coinsPage = 1
          renderContent()
        })

        const top = el('div', 'admin-player-top')
        top.append(buildAvatarNode(entry, index))

        const meta = el('div', 'admin-player-meta')
        meta.append(el('h3', 'admin-player-name', entry.player.name))
        const badges = el('div', 'admin-badges')
        if (entry.slotNumber !== null) {
          badges.append(el('span', 'admin-badge', FR.admin.playerSlotBadge(entry.slotNumber)))
        } else {
          badges.append(el('span', 'admin-badge admin-badge-archived', FR.admin.archivedBadge))
        }
        badges.append(
          el(
            'span',
            'admin-badge',
            `${String(entry.player.coins)} ${FR.admin.coinsLabel.toLowerCase()}`
          )
        )
        meta.append(badges)
        top.append(meta)
        card.append(top)

        const metrics = el('dl', 'stats-player-metrics')
        const metricPairs: [string, string][] = [
          [FR.admin.stats.gamesPlayed, String(entry.gamesPlayed)],
          [FR.admin.stats.playTime, formatDurationMs(entry.playTimeMs)],
          [FR.admin.stats.enemiesShort, String(entry.enemiesKilled)],
          [FR.admin.stats.bossShort, String(entry.bossKilled)],
          [FR.admin.stats.foodShort, String(entry.foodEaten)],
          [FR.admin.stats.geodeShort, formatDurationMs(entry.geodeTimeMs)],
          [FR.admin.stats.boonsShort, String(entry.boonsCollected)],
          [
            FR.admin.stats.randomEventsShort,
            String(entry.randomEventsSeen + entry.weatherEventsSeen)
          ]
        ]
        for (const [label, value] of metricPairs) {
          const item = el('div', 'stats-metric-item')
          item.append(el('dt', undefined, label), el('dd', undefined, value))
          metrics.append(item)
        }
        card.append(metrics)

        const footer = el('div', 'stats-player-footer')
        footer.append(
          el(
            'span',
            undefined,
            entry.lastPlayedAt !== null
              ? FR.admin.stats.lastPlayed(formatDateTime(entry.lastPlayedAt))
              : FR.admin.stats.neverPlayed
          ),
          el('span', undefined, `+${String(entry.coinsGiven)} / -${String(entry.coinsSpent)}`)
        )
        card.append(footer)

        playersGrid.append(card)
      })
      overviewSection.append(playersGrid)
    }

    const buildPaginationBar = (
      currentPage: number,
      totalItems: number,
      onChange: (nextPage: number) => void
    ): HTMLElement | null => {
      const totalPages = Math.ceil(totalItems / STATS_PAGE_SIZE)
      if (totalPages <= 1) return null
      const nav = el('nav', 'stats-pagination')
      const prevBtn = el(
        'button',
        'admin-btn admin-btn-ghost admin-btn-sm',
        FR.admin.stats.pagePrev
      )
      prevBtn.type = 'button'
      prevBtn.disabled = currentPage <= 1
      prevBtn.addEventListener('click', () => {
        onChange(Math.max(1, currentPage - 1))
      })

      const label = el(
        'span',
        'stats-pagination-label',
        FR.admin.stats.pageIndicator(currentPage, totalPages)
      )

      const nextBtn = el(
        'button',
        'admin-btn admin-btn-ghost admin-btn-sm',
        FR.admin.stats.pageNext
      )
      nextBtn.type = 'button'
      nextBtn.disabled = currentPage >= totalPages
      nextBtn.addEventListener('click', () => {
        onChange(Math.min(totalPages, currentPage + 1))
      })

      nav.append(prevBtn, label, nextBtn)
      return nav
    }

    // Section 2: Per-game history table.
    const filteredSessions: SessionStats[] = state.selectedPlayerId
      ? data.sessions.filter((s) => s.playerId === state.selectedPlayerId)
      : data.sessions
    const totalGamesPages = Math.max(1, Math.ceil(filteredSessions.length / STATS_PAGE_SIZE))
    state.gamesPage = Math.min(Math.max(1, state.gamesPage), totalGamesPages)
    const pagedSessions = filteredSessions.slice(
      (state.gamesPage - 1) * STATS_PAGE_SIZE,
      state.gamesPage * STATS_PAGE_SIZE
    )

    const gamesSection = el('section', 'admin-section')
    const gamesHeader = el('div', 'admin-section-header')
    gamesHeader.append(
      el(
        'h2',
        undefined,
        `${FR.admin.stats.gamesHistoryTitle} (${String(filteredSessions.length)})`
      )
    )
    gamesSection.append(gamesHeader)

    if (filteredSessions.length === 0) {
      gamesSection.append(el('div', 'admin-empty', FR.admin.stats.emptySessions))
    } else {
      const wrap = el('div', 'stats-table-wrap')
      const table = el('table', 'stats-table')
      const thead = el('thead')
      const headRow = el('tr')
      const headers: { label: string; numeric?: boolean }[] = [
        { label: FR.admin.stats.colDate },
        { label: FR.admin.stats.colPlayer },
        { label: FR.admin.stats.colHero },
        { label: FR.admin.stats.colDuration, numeric: true },
        { label: FR.admin.stats.geodeShort, numeric: true },
        { label: FR.admin.stats.enemiesShort, numeric: true },
        { label: FR.admin.stats.bossShort, numeric: true },
        { label: FR.admin.stats.foodShort, numeric: true },
        { label: FR.admin.stats.randomEventsShort, numeric: true },
        { label: FR.admin.stats.weatherShort, numeric: true },
        { label: FR.admin.stats.boonsShort, numeric: true },
        { label: FR.admin.stats.crystalsShort, numeric: true },
        { label: FR.admin.stats.weaponsShort, numeric: true },
        { label: FR.admin.stats.mountsShort, numeric: true },
        { label: FR.admin.stats.chaosShort, numeric: true }
      ]
      for (const h of headers) {
        headRow.append(el('th', h.numeric ? 'stats-num' : undefined, h.label))
      }
      thead.append(headRow)
      table.append(thead)

      const tbody = el('tbody')
      for (const session of pagedSessions) {
        const row = el('tr')
        row.append(el('td', undefined, formatDateTime(session.startsAt)))

        const playerCell = el('td')
        const playerSpan = el('span', 'stats-player-cell')
        const dot = el('span', 'stats-pill-dot')
        dot.style.backgroundColor = playerColorById.get(session.playerId) ?? '#f5c423'
        playerSpan.append(dot, el('span', undefined, session.playerName))
        playerCell.append(playerSpan)
        row.append(playerCell)

        row.append(el('td', undefined, session.heroName ?? FR.admin.stats.heroUnknown))

        const durationCell = el('td', 'stats-num')
        const scheduledMinutes = Math.max(
          1,
          Math.round((session.endsAt - session.startsAt) / 60_000)
        )
        durationCell.append(
          el('span', undefined, formatDurationMs(session.playTimeMs)),
          el('span', 'stats-subtext', FR.admin.stats.scheduledDurationNote(scheduledMinutes))
        )
        row.append(durationCell)

        row.append(
          el('td', 'stats-num', formatDurationMs(session.geodeTimeMs)),
          el('td', 'stats-num', String(session.enemiesKilled)),
          el('td', 'stats-num', String(session.bossKilled)),
          el('td', 'stats-num', String(session.foodEaten)),
          el('td', 'stats-num', String(session.randomEventsSeen)),
          el('td', 'stats-num', String(session.weatherEventsSeen)),
          el('td', 'stats-num', String(session.boonsCollected)),
          el('td', 'stats-num', String(session.crystalsCollected)),
          el('td', 'stats-num', String(session.weaponsPicked)),
          el('td', 'stats-num', String(session.mountsRidden)),
          el('td', 'stats-num', String(session.chaosTriggered))
        )
        tbody.append(row)
      }
      table.append(tbody)
      wrap.append(table)
      gamesSection.append(wrap)
      const gamesNav = buildPaginationBar(state.gamesPage, filteredSessions.length, (nextPage) => {
        state.gamesPage = nextPage
        renderContent()
      })
      if (gamesNav) gamesSection.append(gamesNav)
    }

    // Section 3: Coin history ledger.
    const filteredCoins = data.coinEvents.filter((event) => {
      if (state.selectedPlayerId && event.playerId !== state.selectedPlayerId) return false
      if (state.coinFilter === 'given') return event.delta > 0
      if (state.coinFilter === 'spent') return event.delta < 0
      return true
    })
    const totalCoinsPages = Math.max(1, Math.ceil(filteredCoins.length / STATS_PAGE_SIZE))
    state.coinsPage = Math.min(Math.max(1, state.coinsPage), totalCoinsPages)
    const pagedCoins = filteredCoins.slice(
      (state.coinsPage - 1) * STATS_PAGE_SIZE,
      state.coinsPage * STATS_PAGE_SIZE
    )

    const coinsSection = el('section', 'admin-section')
    const coinsHeader = el('div', 'admin-section-header')
    coinsHeader.append(
      el('h2', undefined, `${FR.admin.stats.coinHistoryTitle} (${String(filteredCoins.length)})`)
    )

    const coinTabs = el('div', 'admin-filter-tabs')
    const coinFilterDefs: { key: CoinFilter; label: string }[] = [
      { key: 'all', label: FR.admin.stats.coinFilterAll },
      { key: 'given', label: FR.admin.stats.coinFilterGiven },
      { key: 'spent', label: FR.admin.stats.coinFilterSpent }
    ]
    for (const def of coinFilterDefs) {
      const btn = el(
        'button',
        state.coinFilter === def.key ? 'admin-tab is-active' : 'admin-tab',
        def.label
      )
      btn.type = 'button'
      btn.addEventListener('click', () => {
        state.coinFilter = def.key
        state.coinsPage = 1
        renderContent()
      })
      coinTabs.append(btn)
    }
    coinsHeader.append(coinTabs)
    coinsSection.append(coinsHeader)

    if (filteredCoins.length === 0) {
      coinsSection.append(el('div', 'admin-empty', FR.admin.stats.emptyCoinEvents))
    } else {
      const wrap = el('div', 'stats-table-wrap')
      const table = el('table', 'stats-table')
      const thead = el('thead')
      const headRow = el('tr')
      headRow.append(
        el('th', undefined, FR.admin.stats.colDate),
        el('th', undefined, FR.admin.stats.colPlayer),
        el('th', 'stats-num', FR.admin.stats.colDelta),
        el('th', undefined, FR.admin.stats.colNote)
      )
      thead.append(headRow)
      table.append(thead)

      const tbody = el('tbody')
      for (const event of pagedCoins) {
        const row = el('tr')
        row.append(el('td', undefined, formatDateTime(event.createdAt)))

        const playerCell = el('td')
        const playerSpan = el('span', 'stats-player-cell')
        const dot = el('span', 'stats-pill-dot')
        dot.style.backgroundColor = playerColorById.get(event.playerId) ?? '#f5c423'
        playerSpan.append(dot, el('span', undefined, event.playerName))
        playerCell.append(playerSpan)
        row.append(playerCell)

        const deltaCell = el('td', 'stats-num')
        const deltaText = event.delta > 0 ? `+${String(event.delta)}` : String(event.delta)
        deltaCell.append(
          el(
            'span',
            event.delta > 0
              ? 'stats-delta-badge stats-delta-positive'
              : 'stats-delta-badge stats-delta-negative',
            deltaText
          )
        )
        row.append(deltaCell)

        row.append(el('td', undefined, formatCoinNote(event)))
        tbody.append(row)
      }
      table.append(tbody)
      wrap.append(table)
      coinsSection.append(wrap)
      const coinsNav = buildPaginationBar(state.coinsPage, filteredCoins.length, (nextPage) => {
        state.coinsPage = nextPage
        renderContent()
      })
      if (coinsNav) coinsSection.append(coinsNav)
    }

    clearAndAppend(contentHost, overviewSection, gamesSection, coinsSection)
  }

  const loadData = async (): Promise<void> => {
    setBanner('info', FR.common.loading)
    const result = await fetchAdminStats()
    if (!result.ok) {
      setBanner('error', result.error)
      return
    }
    state.data = result.value
    state.banner = null
    renderBanner()
    renderContent()
  }

  const renderLogin = (errorMessage: string | null): void => {
    const wrap = el('div', 'admin-login-wrap')
    const card = el('form', 'admin-login-card')

    card.append(el('h1', undefined, FR.admin.loginTitle), el('p', undefined, FR.admin.loginHint))

    if (errorMessage) {
      const errorBox = el('div', 'admin-banner admin-banner-error', errorMessage)
      errorBox.setAttribute('role', 'alert')
      card.append(errorBox)
    }

    const input = el('input', 'admin-input')
    input.type = 'password'
    input.autocomplete = 'current-password'
    input.required = true
    input.placeholder = FR.admin.passcodePlaceholder

    const submitBtn = el('button', 'admin-btn admin-btn-primary', FR.admin.loginButton)
    submitBtn.type = 'submit'

    card.append(input, submitBtn)
    card.addEventListener('submit', (event) => {
      event.preventDefault()
      const passcode = input.value
      submitBtn.disabled = true
      void (async () => {
        const result = await adminLogin(passcode)
        if (!result.ok || !result.value.authenticated) {
          renderLogin(result.ok ? FR.admin.loginError : result.error)
          return
        }
        state.authStatus = 'authenticated'
        renderDashboard()
        await loadData()
      })()
    })

    wrap.append(card)
    clearAndAppend(root, wrap)
    input.focus()
  }

  const renderDashboard = (): void => {
    const topbar = el('header', 'admin-topbar')

    const brand = el('div', 'admin-brand')
    brand.append(
      el('h1', undefined, FR.admin.stats.title),
      el('p', 'admin-subtitle', FR.admin.stats.subtitle)
    )

    const nav = el('nav', 'admin-nav')
    const arcadeLink = el('a', 'admin-link-btn', FR.admin.backToArcade)
    arcadeLink.href = '/'

    const adminLink = el('a', 'admin-link-btn admin-btn-primary', FR.admin.stats.backToAdmin)
    adminLink.href = '/admin/'

    const refreshBtn = el('button', 'admin-btn', FR.admin.refresh)
    refreshBtn.type = 'button'
    refreshBtn.addEventListener('click', () => {
      void loadData()
    })

    const logoutBtn = el('button', 'admin-btn admin-btn-ghost', FR.admin.logout)
    logoutBtn.type = 'button'
    logoutBtn.addEventListener('click', () => {
      logoutBtn.disabled = true
      void (async () => {
        const result = await adminLogout()
        if (!result.ok) {
          logoutBtn.disabled = false
          setBanner('error', result.error)
          return
        }
        state.authStatus = 'unauthenticated'
        state.banner = null
        state.data = null
        renderLogin(null)
      })()
    })

    nav.append(arcadeLink, adminLink, refreshBtn, logoutBtn)
    topbar.append(brand, nav)

    clearAndAppend(root, topbar, bannerHost, contentHost)
  }

  clearAndAppend(root, el('div', 'admin-empty', FR.common.loading))

  const meResult = await fetchAdminMe()
  if (meResult.ok && meResult.value.authenticated) {
    state.authStatus = 'authenticated'
    renderDashboard()
    await loadData()
  } else {
    state.authStatus = 'unauthenticated'
    renderLogin(null)
  }
}
