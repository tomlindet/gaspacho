// Fixed 4-slot players & coins management panel for /admin with pre-set happy DiceBear avatars.
import {
  type Asset,
  FR,
  type Player,
  PLAYER_SLOT_AVATAR_URLS,
  PLAYER_SLOTS_MAX,
  SESSION_MINUTES_DEFAULT,
  SESSION_MINUTES_MAX,
  SESSION_MINUTES_MIN
} from '@gaspacho/shared'

import { grantCoins, updatePlayer } from '../api/client.ts'
import { clearAndAppend, el } from './dom.ts'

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

function buildSlotAvatarNode(playerName: string, slotIndex: number): HTMLElement {
  const avatarUrl =
    PLAYER_SLOT_AVATAR_URLS[slotIndex % PLAYER_SLOT_AVATAR_URLS.length] ?? '/avatars/slot-1.svg'
  const img = el('img', 'admin-player-avatar')
  img.src = avatarUrl
  img.alt = playerName
  return img
}

export function renderPlayersPanel(
  container: HTMLElement,
  state: PlayersPanelState,
  callbacks: PlayersPanelCallbacks,
  rerender: () => void
): void {
  const section = el('section', 'admin-section')
  const customCoinAsset = findCustomCoinAsset(state.assets)

  const header = el('div', 'admin-section-header')
  header.append(el('h2', undefined, FR.admin.playersTitle))
  section.append(header)

  const slotPlayers = state.players
    .filter((player) => player.archivedAt === null)
    .slice(0, PLAYER_SLOTS_MAX)

  if (slotPlayers.length === 0) {
    section.append(el('div', 'admin-empty', FR.admin.noPlayers))
    clearAndAppend(container, section)
    return
  }

  const grid = el('div', 'admin-players-grid')

  slotPlayers.forEach((player, slotIndex) => {
    const isBusy = state.busyPlayerId === player.id
    const isEditing = state.editingPlayerId === player.id

    const card = el('article', 'admin-player-card')

    const top = el('div', 'admin-player-top')
    top.append(buildSlotAvatarNode(player.name, slotIndex))

    const meta = el('div', 'admin-player-meta')
    meta.append(el('h3', 'admin-player-name', player.name))
    const badges = el('div', 'admin-badges')
    badges.append(
      el('span', 'admin-badge', FR.admin.playerSlotBadge(slotIndex + 1)),
      el('span', 'admin-badge', FR.admin.sessionMinutesBadge(player.sessionMinutes))
    )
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

      editForm.append(editNameField, editDurationField, editActions)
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
            name: updatedName,
            sessionMinutes: clampInt(
              editDurationInput.value,
              SESSION_MINUTES_MIN,
              SESSION_MINUTES_MAX,
              SESSION_MINUTES_DEFAULT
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

    actions.append(editBtn)
    card.append(actions)
    grid.append(card)
  })

  section.append(grid)
  clearAndAppend(container, section)
}
