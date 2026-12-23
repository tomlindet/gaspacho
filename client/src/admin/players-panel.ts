// Fixed 4-slot players & coins management panel for /admin with custom photo upload + palette fallback.
import {
  type Asset,
  FR,
  type Player,
  PLAYER_SLOT_COLORS,
  PLAYER_SLOTS_MAX,
  SESSION_MINUTES_DEFAULT,
  SESSION_MINUTES_MAX,
  SESSION_MINUTES_MIN
} from '@gaspacho/shared'

import { deletePlayerAvatar, grantCoins, updatePlayer, uploadPlayerAvatar } from '../api/client.ts'
import { createIcon } from '../hand-drawn.ts'
import { clearAndAppend, el, getInitial } from './dom.ts'

const COIN_DELTAS = [1, 3, 5, -1] as const
const AVATAR_EXPORT_PX = 384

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

function buildSlotAvatarNode(player: Player, slotIndex: number): HTMLElement {
  if (player.avatarUrl) {
    const img = el('img', 'admin-player-avatar')
    img.src = player.avatarUrl
    img.alt = player.name
    return img
  }
  const color = PLAYER_SLOT_COLORS[slotIndex % PLAYER_SLOT_COLORS.length] ?? '#f5c423'
  const badge = el('span', 'admin-player-initial', getInitial(player.name))
  badge.style.backgroundColor = color
  return badge
}

async function prepareAvatarBlob(file: File): Promise<{ blob: Blob; fileName: string }> {
  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const node = new Image()
      node.onload = () => {
        resolve(node)
      }
      node.onerror = () => {
        reject(new Error('LOAD_FAILED'))
      }
      node.src = objectUrl
    })

    const srcW = Math.max(1, img.naturalWidth)
    const srcH = Math.max(1, img.naturalHeight)
    const side = Math.min(srcW, srcH)
    const sx = (srcW - side) / 2
    const sy = (srcH - side) / 2
    const outSize = Math.min(AVATAR_EXPORT_PX, side)

    const canvas = document.createElement('canvas')
    canvas.width = outSize
    canvas.height = outSize
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      throw new Error('CANVAS_UNAVAILABLE')
    }
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, sx, sy, side, side, 0, 0, outSize, outSize)

    const webpBlob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/webp', 0.88)
    })
    if (webpBlob?.type === 'image/webp') {
      return { blob: webpBlob, fileName: 'avatar.webp' }
    }
    const jpegBlob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/jpeg', 0.88)
    })
    if (jpegBlob) {
      return { blob: jpegBlob, fileName: 'avatar.jpg' }
    }
    throw new Error('ENCODE_FAILED')
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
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
    top.append(buildSlotAvatarNode(player, slotIndex))

    const meta = el('div', 'admin-player-meta')
    meta.append(el('h3', 'admin-player-name', player.name))
    const badges = el('div', 'admin-badges')
    badges.append(
      el('span', 'admin-badge', FR.admin.playerSlotBadge(slotIndex + 1)),
      el('span', 'admin-badge', FR.admin.sessionMinutesBadge(player.sessionMinutes))
    )
    if (player.easyMode) {
      badges.append(el('span', 'admin-badge', FR.admin.easyModeBadge))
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

      const editEasyLabel = el('label', 'admin-checkbox-label')
      const editEasyInput = el('input')
      editEasyInput.type = 'checkbox'
      editEasyInput.checked = player.easyMode
      editEasyLabel.append(editEasyInput, el('span', undefined, FR.admin.easyModeLabel))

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

      editForm.append(
        editNameField,
        editDurationField,
        editEasyLabel,
        el('p', 'admin-safety-note', FR.admin.easyModeHint),
        editActions
      )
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
            easyMode: editEasyInput.checked,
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

    const uploadLabel = el('label', 'admin-btn admin-btn-sm admin-avatar-upload-btn')
    uploadLabel.append(createIcon('camera'), el('span', undefined, FR.admin.avatarUploadButton))
    const fileInput = el('input', 'admin-avatar-file-input')
    fileInput.type = 'file'
    fileInput.accept = 'image/*'
    fileInput.disabled = isBusy
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0]
      fileInput.value = ''
      if (!file) return
      state.busyPlayerId = player.id
      rerender()
      void (async () => {
        try {
          const prepared = await prepareAvatarBlob(file)
          const result = await uploadPlayerAvatar(player.id, prepared.blob, prepared.fileName)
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
          callbacks.onNotify('success', FR.admin.avatarUpdated(result.value.player.name))
        } catch {
          state.busyPlayerId = null
          callbacks.onNotify('error', FR.admin.avatarUploadError)
        }
        rerender()
      })()
    })
    uploadLabel.append(fileInput)
    actions.append(uploadLabel)

    if (player.avatarUrl) {
      const removePhotoBtn = el(
        'button',
        'admin-btn admin-btn-ghost admin-btn-sm',
        FR.admin.avatarRemoveButton
      )
      removePhotoBtn.type = 'button'
      removePhotoBtn.disabled = isBusy
      removePhotoBtn.addEventListener('click', () => {
        state.busyPlayerId = player.id
        rerender()
        void (async () => {
          const result = await deletePlayerAvatar(player.id)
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
          callbacks.onNotify('success', FR.admin.avatarRemoved(result.value.player.name))
          rerender()
        })()
      })
      actions.append(removePhotoBtn)
    }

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
