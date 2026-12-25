// Fixed 4-slot players & coins management panel for /admin with custom photo upload + palette fallback.
import {
  type Asset,
  FR,
  type Player,
  PLAYER_SLOT_COLORS,
  PLAYER_SLOTS_MAX,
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
  renamingPlayerId?: string | null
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

function savePlayerPatch(
  state: PlayersPanelState,
  callbacks: PlayersPanelCallbacks,
  rerender: () => void,
  playerId: string,
  patch: {
    easyMode?: boolean
    name?: string
    sessionMinutes?: number
    showPlayerBadges?: boolean
  }
): void {
  state.busyPlayerId = playerId
  rerender()
  void (async () => {
    const result = await updatePlayer(playerId, patch)
    state.busyPlayerId = null
    if (patch.name !== undefined) {
      state.renamingPlayerId = null
    }
    if (!result.ok) {
      callbacks.onNotify('error', result.error)
      rerender()
      return
    }
    state.players = state.players.map((item) => (item.id === playerId ? result.value.player : item))
    callbacks.onPlayersChange(state.players)
    callbacks.onNotify('success', FR.admin.playerUpdated(result.value.player.name))
    rerender()
  })()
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
    const isRenaming = state.renamingPlayerId === player.id

    const card = el('article', 'admin-player-card')

    const top = el('div', 'admin-player-top')
    top.append(buildSlotAvatarNode(player, slotIndex))

    const meta = el('div', 'admin-player-meta')
    if (isRenaming) {
      const renameInput = el('input', 'admin-player-name-input')
      renameInput.type = 'text'
      renameInput.maxLength = 40
      renameInput.value = player.name
      renameInput.disabled = isBusy
      renameInput.setAttribute('aria-label', FR.admin.nameLabel)

      let finished = false
      const cancelRename = (): void => {
        if (finished) return
        finished = true
        state.renamingPlayerId = null
        rerender()
      }
      const commitRename = (): void => {
        if (finished) return
        const nextName = renameInput.value.trim()
        if (!nextName) {
          callbacks.onNotify('error', FR.admin.playerNameRequired)
          cancelRename()
          return
        }
        if (nextName === player.name) {
          cancelRename()
          return
        }
        finished = true
        savePlayerPatch(state, callbacks, rerender, player.id, { name: nextName })
      }

      renameInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          commitRename()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          cancelRename()
        }
      })
      renameInput.addEventListener('blur', () => {
        commitRename()
      })

      meta.append(renameInput)
      queueMicrotask(() => {
        renameInput.focus()
        renameInput.select()
      })
    } else {
      const nameBtn = el('button', 'admin-player-name admin-player-name-btn', player.name)
      nameBtn.type = 'button'
      nameBtn.disabled = isBusy
      nameBtn.title = FR.admin.quickRenameHint
      nameBtn.addEventListener('click', () => {
        state.renamingPlayerId = player.id
        rerender()
      })
      meta.append(nameBtn)
    }

    const badges = el('div', 'admin-badges')
    badges.append(el('span', 'admin-badge', FR.admin.playerSlotBadge(slotIndex + 1)))
    meta.append(badges)
    top.append(meta)
    card.append(top)

    // Direct inline playtime & Easy Mode controls (saves immediately on change).
    const inlineControls = el('div', 'admin-player-inline-controls')

    const durationField = el('label', 'admin-inline-duration')
    durationField.append(el('span', undefined, FR.admin.sessionMinutesLabel))
    const durationSelect = el('select', 'admin-select admin-inline-select')
    durationSelect.disabled = isBusy
    for (let minutes = SESSION_MINUTES_MIN; minutes <= SESSION_MINUTES_MAX; minutes++) {
      const opt = el('option', undefined, FR.admin.sessionMinutesBadge(minutes))
      opt.value = String(minutes)
      if (minutes === player.sessionMinutes) {
        opt.selected = true
      }
      durationSelect.append(opt)
    }
    durationSelect.addEventListener('change', () => {
      const nextMinutes = Number.parseInt(durationSelect.value, 10)
      if (
        !Number.isFinite(nextMinutes) ||
        nextMinutes < SESSION_MINUTES_MIN ||
        nextMinutes > SESSION_MINUTES_MAX ||
        nextMinutes === player.sessionMinutes
      ) {
        return
      }
      savePlayerPatch(state, callbacks, rerender, player.id, { sessionMinutes: nextMinutes })
    })
    durationField.append(durationSelect)

    const easyLabel = el('label', 'admin-checkbox-label admin-inline-easy-toggle')
    easyLabel.title = FR.admin.easyModeHint
    const easyInput = el('input')
    easyInput.type = 'checkbox'
    easyInput.checked = player.easyMode
    easyInput.disabled = isBusy
    easyInput.addEventListener('change', () => {
      savePlayerPatch(state, callbacks, rerender, player.id, { easyMode: easyInput.checked })
    })
    easyLabel.append(easyInput, el('span', undefined, FR.admin.easyModeBadge))

    const badgesLabel = el('label', 'admin-checkbox-label admin-inline-easy-toggle')
    badgesLabel.title = FR.admin.playerBadgesHint
    const badgesInput = el('input')
    badgesInput.type = 'checkbox'
    badgesInput.checked = player.showPlayerBadges
    badgesInput.disabled = isBusy
    badgesInput.addEventListener('change', () => {
      savePlayerPatch(state, callbacks, rerender, player.id, {
        showPlayerBadges: badgesInput.checked
      })
    })
    badgesLabel.append(badgesInput, el('span', undefined, FR.admin.playerBadgesLabel))

    inlineControls.append(durationField, easyLabel, badgesLabel)
    card.append(inlineControls)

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

    card.append(actions)
    grid.append(card)
  })

  section.append(grid)
  clearAndAppend(container, section)
}
