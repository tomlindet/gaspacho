// Players and arcade coins management panel for /admin.
import {
  type Asset,
  FR,
  type Player,
  SESSION_MINUTES_DEFAULT,
  SESSION_MINUTES_MAX,
  SESSION_MINUTES_MIN
} from '@gaspacho/shared'

import { createPlayer, grantCoins, updatePlayer } from '../api/client.ts'
import { clearAndAppend, el, getInitial, pickInitialColor } from './dom.ts'

const INITIAL_COINS_MAX = 20
const COIN_DELTAS = [1, 3, 5, -1] as const

export type PlayersPanelCallbacks = {
  onPlayersChange: (players: Player[]) => void
  onNotify: (kind: 'error' | 'info' | 'success', message: string) => void
}

export type PlayersPanelState = {
  players: Player[]
  assets: Asset[]
  showArchived: boolean
  editingPlayerId: string | null
  busyPlayerId: string | null
  creating: boolean
}

function getActiveCharacters(assets: Asset[]): Asset[] {
  return assets.filter((asset) => asset.category === 'character' && asset.deletedAt === null)
}

function findCustomCoinAsset(assets: readonly Asset[]): Asset | null {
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
  return best
}

function clampInt(raw: string, min: number, max: number, fallback: number): number {
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed)) {
    return fallback
  }
  return Math.min(max, Math.max(min, parsed))
}

function buildAvatarSelect(
  characters: Asset[],
  selectedAssetId: string | null
): { select: HTMLSelectElement; preview: HTMLImageElement } {
  const select = el('select', 'admin-select')
  const noneOption = el('option', undefined, FR.admin.avatarNone)
  noneOption.value = ''
  select.append(noneOption)

  for (const character of characters) {
    const option = el('option', undefined, character.name)
    option.value = character.id
    if (character.id === selectedAssetId) {
      option.selected = true
    }
    select.append(option)
  }

  const preview = el('img', 'admin-avatar-preview')
  const updatePreview = (): void => {
    const chosen = characters.find((item) => item.id === select.value)
    if (chosen) {
      preview.src = chosen.spriteUrl
      preview.alt = chosen.name
      preview.hidden = false
    } else {
      preview.removeAttribute('src')
      preview.alt = ''
      preview.hidden = true
    }
  }
  select.addEventListener('change', updatePreview)
  updatePreview()

  return { preview, select }
}

function buildAvatarNode(player: Player, assetsById: Map<string, Asset>): HTMLElement {
  const avatarAsset = player.avatarAssetId ? assetsById.get(player.avatarAssetId) : undefined
  if (avatarAsset) {
    const img = el('img', 'admin-player-avatar')
    img.src = avatarAsset.spriteUrl
    img.alt = avatarAsset.name
    return img
  }
  const badge = el('div', 'admin-player-initial', getInitial(player.name))
  badge.style.backgroundColor = pickInitialColor(player.name)
  return badge
}

export function renderPlayersPanel(
  container: HTMLElement,
  state: PlayersPanelState,
  callbacks: PlayersPanelCallbacks,
  rerender: () => void
): void {
  const section = el('section', 'admin-section')
  const activeCharacters = getActiveCharacters(state.assets)
  const customCoinAsset = findCustomCoinAsset(state.assets)
  const assetsById = new Map(state.assets.map((asset) => [asset.id, asset]))

  const header = el('div', 'admin-section-header')
  header.append(el('h2', undefined, FR.admin.playersTitle))

  const tools = el('div', 'admin-section-tools')
  const archiveToggleLabel = el('label', 'admin-checkbox-label')
  const archiveToggle = el('input')
  archiveToggle.type = 'checkbox'
  archiveToggle.checked = state.showArchived
  archiveToggle.addEventListener('change', () => {
    state.showArchived = archiveToggle.checked
    rerender()
  })
  archiveToggleLabel.append(archiveToggle, el('span', undefined, FR.admin.showArchived))
  tools.append(archiveToggleLabel)
  header.append(tools)
  section.append(header)

  // Add player form.
  const formCard = el('form', 'admin-form-card')
  formCard.append(el('h3', undefined, FR.admin.addPlayer))

  const formGrid = el('div', 'admin-form-grid')

  const nameField = el('label', 'admin-field', FR.admin.nameLabel)
  const nameInput = el('input', 'admin-input')
  nameInput.type = 'text'
  nameInput.maxLength = 40
  nameInput.required = true
  nameInput.placeholder = FR.admin.playerNamePlaceholder
  nameField.append(nameInput)

  const avatarField = el('label', 'admin-field', FR.admin.avatarLabel)
  const { preview: newAvatarPreview, select: newAvatarSelect } = buildAvatarSelect(
    activeCharacters,
    null
  )
  const avatarPreviewRow = el('div', 'admin-avatar-preview-row')
  avatarPreviewRow.append(newAvatarPreview, newAvatarSelect)
  avatarField.append(avatarPreviewRow)

  const coinsField = el('label', 'admin-field', FR.admin.initialCoinsLabel)
  const coinsInput = el('input', 'admin-input')
  coinsInput.type = 'number'
  coinsInput.min = '0'
  coinsInput.max = String(INITIAL_COINS_MAX)
  coinsInput.step = '1'
  coinsInput.value = '3'
  coinsField.append(coinsInput)

  const durationField = el('label', 'admin-field', FR.admin.sessionMinutesLabel)
  const durationInput = el('input', 'admin-input')
  durationInput.type = 'number'
  durationInput.min = String(SESSION_MINUTES_MIN)
  durationInput.max = String(SESSION_MINUTES_MAX)
  durationInput.step = '1'
  durationInput.value = String(SESSION_MINUTES_DEFAULT)
  durationField.append(durationInput)

  const submitBtn = el('button', 'admin-btn admin-btn-primary', FR.admin.addPlayerSubmit)
  submitBtn.type = 'submit'
  submitBtn.disabled = state.creating

  formGrid.append(nameField, avatarField, coinsField, durationField, submitBtn)
  formCard.append(formGrid)
  if (activeCharacters.length === 0) {
    formCard.append(el('p', 'admin-safety-note', FR.admin.noCharacterAssets))
  }

  formCard.addEventListener('submit', (event) => {
    event.preventDefault()
    const name = nameInput.value.trim()
    if (!name) {
      callbacks.onNotify('error', FR.admin.playerNameRequired)
      return
    }
    state.creating = true
    submitBtn.disabled = true
    void (async () => {
      const result = await createPlayer({
        avatarAssetId: newAvatarSelect.value || null,
        coins: clampInt(coinsInput.value, 0, INITIAL_COINS_MAX, 0),
        name,
        sessionMinutes: clampInt(
          durationInput.value,
          SESSION_MINUTES_MIN,
          SESSION_MINUTES_MAX,
          SESSION_MINUTES_DEFAULT
        )
      })
      state.creating = false
      if (!result.ok) {
        submitBtn.disabled = false
        callbacks.onNotify('error', result.error)
        return
      }
      state.players = [result.value.player, ...state.players]
      callbacks.onPlayersChange(state.players)
      callbacks.onNotify('success', FR.admin.playerCreated(result.value.player.name))
      rerender()
    })()
  })

  section.append(formCard)

  // Player list.
  const visiblePlayers = state.showArchived
    ? state.players
    : state.players.filter((player) => player.archivedAt === null)

  if (visiblePlayers.length === 0) {
    section.append(el('div', 'admin-empty', FR.admin.noPlayers))
    clearAndAppend(container, section)
    return
  }

  const grid = el('div', 'admin-players-grid')

  for (const player of visiblePlayers) {
    const isArchived = player.archivedAt !== null
    const isBusy = state.busyPlayerId === player.id
    const isEditing = state.editingPlayerId === player.id

    const card = el('article', isArchived ? 'admin-player-card is-archived' : 'admin-player-card')

    const top = el('div', 'admin-player-top')
    top.append(buildAvatarNode(player, assetsById))

    const meta = el('div', 'admin-player-meta')
    meta.append(el('h3', 'admin-player-name', player.name))
    const badges = el('div', 'admin-badges')
    badges.append(el('span', 'admin-badge', FR.admin.sessionMinutesBadge(player.sessionMinutes)))
    if (isArchived) {
      badges.append(el('span', 'admin-badge admin-badge-archived', FR.admin.archivedBadge))
    }
    meta.append(badges)
    top.append(meta)
    card.append(top)

    // Golden coin jar & tactile buttons.
    const jar = el('div', 'admin-coin-jar')
    const countWrap = el('div', 'admin-coin-count-wrap')
    if (customCoinAsset) {
      const coinImg = el('img', 'admin-coin-sprite')
      coinImg.src = customCoinAsset.spriteUrl
      coinImg.alt = ''
      countWrap.append(coinImg)
    }
    countWrap.append(
      el('span', 'admin-coin-count', String(player.coins)),
      el('span', 'admin-coin-label', FR.admin.coinsLabel)
    )
    jar.append(countWrap)

    const coinActions = el('div', 'admin-coin-actions')
    for (const delta of COIN_DELTAS) {
      const btn = el(
        'button',
        delta < 0 ? 'admin-coin-btn admin-coin-btn-minus' : 'admin-coin-btn',
        FR.admin.grantCoins(delta)
      )
      btn.type = 'button'
      btn.disabled = isBusy || (delta < 0 && player.coins <= 0)
      btn.addEventListener('click', () => {
        state.busyPlayerId = player.id
        rerender()
        void (async () => {
          const result = await grantCoins(player.id, { delta })
          state.busyPlayerId = null
          if (!result.ok) {
            callbacks.onNotify('error', result.error)
            rerender()
            return
          }
          state.players = state.players.map((item) =>
            item.id === player.id ? result.value.player : item
          )
          callbacks.onPlayersChange(state.players)
          callbacks.onNotify('success', FR.admin.coinsAdded(result.value.player.name, delta))
          rerender()
        })()
      })
      coinActions.append(btn)
    }
    jar.append(coinActions)
    card.append(jar)

    if (isEditing) {
      const editForm = el('form', 'admin-inline-edit')

      const editNameField = el('label', 'admin-field', FR.admin.nameLabel)
      const editNameInput = el('input', 'admin-input')
      editNameInput.type = 'text'
      editNameInput.maxLength = 40
      editNameInput.required = true
      editNameInput.value = player.name
      editNameField.append(editNameInput)

      const editDurationField = el('label', 'admin-field', FR.admin.sessionMinutesLabel)
      const editDurationInput = el('input', 'admin-input')
      editDurationInput.type = 'number'
      editDurationInput.min = String(SESSION_MINUTES_MIN)
      editDurationInput.max = String(SESSION_MINUTES_MAX)
      editDurationInput.step = '1'
      editDurationInput.value = String(player.sessionMinutes)
      editDurationField.append(editDurationInput)

      const editAvatarField = el('label', 'admin-field', FR.admin.avatarLabel)
      const { preview: editPreview, select: editAvatarSelect } = buildAvatarSelect(
        activeCharacters,
        player.avatarAssetId
      )
      const editAvatarRow = el('div', 'admin-avatar-preview-row')
      editAvatarRow.append(editPreview, editAvatarSelect)
      editAvatarField.append(editAvatarRow)

      const editActions = el('div', 'admin-card-actions')
      const cancelBtn = el('button', 'admin-btn admin-btn-ghost admin-btn-sm', FR.common.cancel)
      cancelBtn.type = 'button'
      cancelBtn.addEventListener('click', () => {
        state.editingPlayerId = null
        rerender()
      })
      const saveBtn = el('button', 'admin-btn admin-btn-primary admin-btn-sm', FR.common.save)
      saveBtn.type = 'submit'
      saveBtn.disabled = isBusy
      editActions.append(cancelBtn, saveBtn)

      editForm.append(editNameField, editDurationField, editAvatarField, editActions)
      editForm.addEventListener('submit', (event) => {
        event.preventDefault()
        const updatedName = editNameInput.value.trim()
        if (!updatedName) {
          callbacks.onNotify('error', FR.admin.playerNameRequired)
          return
        }
        state.busyPlayerId = player.id
        rerender()
        void (async () => {
          const result = await updatePlayer(player.id, {
            avatarAssetId: editAvatarSelect.value || null,
            name: updatedName,
            sessionMinutes: clampInt(
              editDurationInput.value,
              SESSION_MINUTES_MIN,
              SESSION_MINUTES_MAX,
              player.sessionMinutes
            )
          })
          state.busyPlayerId = null
          if (!result.ok) {
            callbacks.onNotify('error', result.error)
            rerender()
            return
          }
          state.editingPlayerId = null
          state.players = state.players.map((item) =>
            item.id === player.id ? result.value.player : item
          )
          callbacks.onPlayersChange(state.players)
          callbacks.onNotify('success', FR.admin.playerUpdated(result.value.player.name))
          rerender()
        })()
      })

      card.append(editForm)
    }

    const actions = el('div', 'admin-card-actions')
    const editBtn = el('button', 'admin-btn admin-btn-sm', FR.admin.editPlayer)
    editBtn.type = 'button'
    editBtn.disabled = isBusy
    editBtn.addEventListener('click', () => {
      state.editingPlayerId = isEditing ? null : player.id
      rerender()
    })

    const archiveBtn = el(
      'button',
      isArchived ? 'admin-btn admin-btn-sm' : 'admin-btn admin-btn-danger admin-btn-sm',
      isArchived ? FR.admin.restore : FR.admin.archive
    )
    archiveBtn.type = 'button'
    archiveBtn.disabled = isBusy
    archiveBtn.addEventListener('click', () => {
      state.busyPlayerId = player.id
      rerender()
      void (async () => {
        const result = await updatePlayer(player.id, { archived: !isArchived })
        state.busyPlayerId = null
        if (!result.ok) {
          callbacks.onNotify('error', result.error)
          rerender()
          return
        }
        state.players = state.players.map((item) =>
          item.id === player.id ? result.value.player : item
        )
        callbacks.onPlayersChange(state.players)
        callbacks.onNotify('success', FR.admin.playerUpdated(result.value.player.name))
        rerender()
      })()
    })

    actions.append(editBtn, archiveBtn)
    card.append(actions)
    grid.append(card)
  }

  section.append(grid)
  clearAndAppend(container, section)
}
