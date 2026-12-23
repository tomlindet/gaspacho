// Entry point for the family admin panel (/admin, Track E).
import { type Asset, FR, type Player } from '@gaspacho/shared'

import { adminLogin, fetchAdminMe } from '../api/client.ts'
import './admin.css'
import { adminLogout, fetchAdminAssets, fetchAdminPlayers } from './admin-api.ts'
import { type AssetsPanelState, renderAssetsPanel } from './assets-panel.ts'
import { clearAndAppend, el } from './dom.ts'
import { type PlayersPanelState, renderPlayersPanel } from './players-panel.ts'
import { renderStoryPanel } from './story-panel.ts'

type BannerState = {
  kind: 'error' | 'info' | 'success'
  message: string
}

type AdminAppState = {
  authStatus: 'authenticated' | 'checking' | 'unauthenticated'
  loadingData: boolean
  banner: BannerState | null
  playersPanel: PlayersPanelState
  assetsPanel: AssetsPanelState
}

const rootElement = document.querySelector<HTMLElement>('#admin-root')
if (rootElement) {
  document.title = FR.admin.title
  rootElement.className = 'admin-shell'
  void startAdminApp(rootElement)
}

async function startAdminApp(root: HTMLElement): Promise<void> {
  const state: AdminAppState = {
    assetsPanel: {
      assets: [],
      busyAssetId: null,
      categoryFilter: 'all',
      editingAssetId: null,
      showArchived: false
    },
    authStatus: 'checking',
    banner: null,
    loadingData: false,
    playersPanel: {
      assets: [],
      busyPlayerId: null,
      creating: false,
      editingPlayerId: null,
      players: [],
      showArchived: false
    }
  }

  const playersHost = el('div')
  const storyHost = el('div')
  const assetsHost = el('div')
  const bannerHost = el('div')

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

  const renderPlayers = (): void => {
    state.playersPanel.assets = state.assetsPanel.assets
    renderPlayersPanel(
      playersHost,
      state.playersPanel,
      {
        onNotify: setBanner,
        onPlayersChange: (nextPlayers: Player[]) => {
          state.playersPanel.players = nextPlayers
        }
      },
      renderPlayers
    )
  }

  const renderAssets = (): void => {
    renderStoryPanel(storyHost, state.assetsPanel.assets)
    renderAssetsPanel(
      assetsHost,
      state.assetsPanel,
      {
        onAssetsChange: (nextAssets: Asset[]) => {
          state.assetsPanel.assets = nextAssets
          renderStoryPanel(storyHost, nextAssets)
          renderPlayers()
        },
        onNotify: setBanner
      },
      renderAssets
    )
  }

  const loadData = async (): Promise<void> => {
    state.loadingData = true
    setBanner('info', FR.common.loading)

    const [playersResult, assetsResult] = await Promise.all([
      fetchAdminPlayers(true),
      fetchAdminAssets(true)
    ])

    state.loadingData = false

    const errors: string[] = []
    if (playersResult.ok) {
      state.playersPanel.players = playersResult.value.players
    } else {
      errors.push(playersResult.error)
    }

    if (assetsResult.ok) {
      state.assetsPanel.assets = assetsResult.value.assets
    } else {
      errors.push(assetsResult.error)
    }

    if (errors.length > 0) {
      setBanner('error', errors.join(' · '))
    } else {
      state.banner = null
      renderBanner()
    }

    renderPlayers()
    renderAssets()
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
    brand.append(el('h1', undefined, FR.admin.title), el('p', 'admin-subtitle', FR.admin.subtitle))

    const nav = el('nav', 'admin-nav')
    const arcadeLink = el('a', 'admin-link-btn', FR.admin.backToArcade)
    arcadeLink.href = '/'

    const scanLink = el('a', 'admin-link-btn admin-btn-primary', FR.admin.openScanner)
    scanLink.href = '/scan/'

    const statsLink = el('a', 'admin-link-btn', FR.admin.openStats)
    statsLink.href = '/admin/stats/'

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
        renderLogin(null)
      })()
    })

    nav.append(arcadeLink, scanLink, statsLink, refreshBtn, logoutBtn)
    topbar.append(brand, nav)

    clearAndAppend(root, topbar, bannerHost, playersHost, storyHost, assetsHost)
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
