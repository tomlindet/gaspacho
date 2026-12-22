// Asset library management panel for /admin (filtering, metadata editing, soft-archive).
import {
  type Asset,
  ASSET_CATEGORIES,
  type AssetCategory,
  type AssetMeta,
  FOOD_EFFECTS,
  type FoodEffect,
  FR
} from '@gaspacho/shared'

import { updateAsset } from '../api/client.ts'
import { clearAndAppend, el } from './dom.ts'

const ENEMY_HP_DEFAULT = 3
const WEAPON_REACH_DEFAULT_PX = 72

export type AssetsPanelCallbacks = {
  onAssetsChange: (assets: Asset[]) => void
  onNotify: (kind: 'error' | 'info' | 'success', message: string) => void
}

export type AssetsPanelState = {
  assets: Asset[]
  categoryFilter: AssetCategory | 'all'
  showArchived: boolean
  editingAssetId: string | null
  busyAssetId: string | null
}

function clampInt(raw: string, min: number, max: number, fallback: number): number {
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed)) {
    return fallback
  }
  return Math.min(max, Math.max(min, parsed))
}

function isFoodEffect(value: string): value is FoodEffect {
  return (FOOD_EFFECTS as readonly string[]).includes(value)
}

function isAssetCategory(value: string): value is AssetCategory {
  return (ASSET_CATEGORIES as readonly string[]).includes(value)
}

function buildMetaSummaryBadge(asset: Asset): string | null {
  switch (asset.category) {
    case 'decor':
      return asset.meta.solid ? FR.admin.solidLabel : null
    case 'enemy':
      return `${FR.admin.enemyHpLabel}: ${String(asset.meta.enemyHp ?? ENEMY_HP_DEFAULT)}`
    case 'weapon':
      return `${String(asset.meta.weaponReachPx ?? WEAPON_REACH_DEFAULT_PX)} px`
    case 'food':
      return asset.meta.foodEffect ? FR.labels.foodEffect[asset.meta.foodEffect] : null
    case 'character':
    case 'ground':
      return null
  }
}

export function renderAssetsPanel(
  container: HTMLElement,
  state: AssetsPanelState,
  callbacks: AssetsPanelCallbacks,
  rerender: () => void
): void {
  const section = el('section', 'admin-section')

  const header = el('div', 'admin-section-header')
  header.append(el('h2', undefined, FR.admin.assetsTitle))

  const tools = el('div', 'admin-section-tools')
  const archiveLabel = el('label', 'admin-checkbox-label')
  const archiveCheckbox = el('input')
  archiveCheckbox.type = 'checkbox'
  archiveCheckbox.checked = state.showArchived
  archiveCheckbox.addEventListener('change', () => {
    state.showArchived = archiveCheckbox.checked
    rerender()
  })
  archiveLabel.append(archiveCheckbox, el('span', undefined, FR.admin.showArchived))
  tools.append(archiveLabel)
  header.append(tools)
  section.append(header)

  // Category filter tabs.
  const tabs = el('div', 'admin-filter-tabs')
  const allTab = el(
    'button',
    state.categoryFilter === 'all' ? 'admin-tab is-active' : 'admin-tab',
    FR.admin.categoryAll
  )
  allTab.type = 'button'
  allTab.addEventListener('click', () => {
    state.categoryFilter = 'all'
    rerender()
  })
  tabs.append(allTab)

  for (const category of ASSET_CATEGORIES) {
    const tab = el(
      'button',
      state.categoryFilter === category ? 'admin-tab is-active' : 'admin-tab',
      FR.labels.category[category]
    )
    tab.type = 'button'
    tab.addEventListener('click', () => {
      state.categoryFilter = category
      rerender()
    })
    tabs.append(tab)
  }
  section.append(tabs)

  const filteredAssets = state.assets.filter((asset) => {
    if (!state.showArchived && asset.deletedAt !== null) {
      return false
    }
    if (state.categoryFilter !== 'all' && asset.category !== state.categoryFilter) {
      return false
    }
    return true
  })

  const metaLine = el(
    'p',
    'admin-safety-note',
    `${FR.admin.assetsCount(filteredAssets.length)} · ${FR.admin.deleteNotice}`
  )
  section.append(metaLine)

  if (filteredAssets.length === 0) {
    const message = state.assets.length === 0 ? FR.admin.noAssets : FR.admin.emptyFilteredAssets
    section.append(el('div', 'admin-empty', message))
    clearAndAppend(container, section)
    return
  }

  const grid = el('div', 'admin-assets-grid')

  for (const asset of filteredAssets) {
    const isArchived = asset.deletedAt !== null
    const isBusy = state.busyAssetId === asset.id
    const isEditing = state.editingAssetId === asset.id

    const card = el('article', isArchived ? 'admin-asset-card is-archived' : 'admin-asset-card')

    const thumbWrap = el('div', 'admin-asset-thumb-wrap')
    const thumb = el('img', 'admin-asset-thumb')
    thumb.src = asset.spriteUrl
    thumb.alt = asset.name
    thumb.loading = 'lazy'
    thumbWrap.append(thumb)
    card.append(thumbWrap)

    const body = el('div', 'admin-asset-body')
    body.append(el('h3', 'admin-asset-name', asset.name))

    const badges = el('div', 'admin-badges')
    badges.append(el('span', 'admin-badge', FR.labels.category[asset.category]))
    const summaryText = buildMetaSummaryBadge(asset)
    if (summaryText) {
      badges.append(el('span', 'admin-badge', summaryText))
    }
    if (isArchived) {
      badges.append(el('span', 'admin-badge admin-badge-archived', FR.admin.archivedBadge))
    }
    body.append(badges)

    if (isEditing) {
      const editForm = el('form', 'admin-inline-edit')

      const nameField = el('label', 'admin-field', FR.admin.nameLabel)
      const nameInput = el('input', 'admin-input')
      nameInput.type = 'text'
      nameInput.maxLength = 60
      nameInput.required = true
      nameInput.value = asset.name
      nameField.append(nameInput)

      const categoryField = el('label', 'admin-field', FR.admin.categoryLabel)
      const categorySelect = el('select', 'admin-select')
      for (const category of ASSET_CATEGORIES) {
        const option = el('option', undefined, FR.labels.category[category])
        option.value = category
        if (category === asset.category) {
          option.selected = true
        }
        categorySelect.append(option)
      }
      categoryField.append(categorySelect)

      const metaContainer = el('div')
      let readMeta: () => AssetMeta = () => ({})

      const renderMetaControls = (category: AssetCategory): void => {
        metaContainer.replaceChildren()
        switch (category) {
          case 'decor': {
            const solidLabel = el('label', 'admin-checkbox-label')
            const solidCheckbox = el('input')
            solidCheckbox.type = 'checkbox'
            solidCheckbox.checked = asset.meta.solid ?? false
            solidLabel.append(solidCheckbox, el('span', undefined, FR.admin.solidLabel))
            metaContainer.append(solidLabel, el('p', 'admin-safety-note', FR.admin.solidHint))
            readMeta = () => ({ solid: solidCheckbox.checked })
            break
          }
          case 'enemy': {
            const hpField = el('label', 'admin-field', FR.admin.enemyHpLabel)
            const hpInput = el('input', 'admin-input')
            hpInput.type = 'number'
            hpInput.min = '1'
            hpInput.max = '10'
            hpInput.step = '1'
            hpInput.value = String(asset.meta.enemyHp ?? ENEMY_HP_DEFAULT)
            hpField.append(hpInput)
            metaContainer.append(hpField)
            readMeta = () => ({
              enemyHp: clampInt(hpInput.value, 1, 10, ENEMY_HP_DEFAULT)
            })
            break
          }
          case 'weapon': {
            const reachField = el('label', 'admin-field', FR.admin.weaponReachLabel)
            const reachInput = el('input', 'admin-input')
            reachInput.type = 'number'
            reachInput.min = '24'
            reachInput.max = '200'
            reachInput.step = '4'
            reachInput.value = String(asset.meta.weaponReachPx ?? WEAPON_REACH_DEFAULT_PX)
            reachField.append(reachInput)
            metaContainer.append(reachField)
            readMeta = () => ({
              weaponReachPx: clampInt(reachInput.value, 24, 200, WEAPON_REACH_DEFAULT_PX)
            })
            break
          }
          case 'food': {
            const effectField = el('label', 'admin-field', FR.admin.foodEffectLabel)
            const effectSelect = el('select', 'admin-select')
            const defaultOpt = el('option', undefined, FR.admin.foodEffectNone)
            defaultOpt.value = ''
            effectSelect.append(defaultOpt)
            for (const effect of FOOD_EFFECTS) {
              const option = el('option', undefined, FR.labels.foodEffect[effect])
              option.value = effect
              if (asset.meta.foodEffect === effect) {
                option.selected = true
              }
              effectSelect.append(option)
            }
            effectField.append(effectSelect)
            metaContainer.append(effectField)
            readMeta = () => {
              const chosen = effectSelect.value
              return isFoodEffect(chosen) ? { foodEffect: chosen } : {}
            }
            break
          }
          case 'character':
          case 'ground': {
            readMeta = () => ({})
            break
          }
        }
      }

      categorySelect.addEventListener('change', () => {
        if (isAssetCategory(categorySelect.value)) {
          renderMetaControls(categorySelect.value)
        }
      })
      renderMetaControls(asset.category)

      const editActions = el('div', 'admin-card-actions')
      const cancelBtn = el('button', 'admin-btn admin-btn-ghost admin-btn-sm', FR.common.cancel)
      cancelBtn.type = 'button'
      cancelBtn.addEventListener('click', () => {
        state.editingAssetId = null
        rerender()
      })
      const saveBtn = el('button', 'admin-btn admin-btn-primary admin-btn-sm', FR.common.save)
      saveBtn.type = 'submit'
      saveBtn.disabled = isBusy
      editActions.append(cancelBtn, saveBtn)

      editForm.append(nameField, categoryField, metaContainer, editActions)
      editForm.addEventListener('submit', (event) => {
        event.preventDefault()
        const updatedName = nameInput.value.trim()
        const updatedCategory = isAssetCategory(categorySelect.value)
          ? categorySelect.value
          : asset.category
        if (!updatedName) {
          callbacks.onNotify('error', FR.common.errorGeneric)
          return
        }
        state.busyAssetId = asset.id
        rerender()
        void (async () => {
          const result = await updateAsset(asset.id, {
            category: updatedCategory,
            meta: readMeta(),
            name: updatedName
          })
          state.busyAssetId = null
          if (!result.ok) {
            callbacks.onNotify('error', result.error)
            rerender()
            return
          }
          state.editingAssetId = null
          state.assets = state.assets.map((item) =>
            item.id === asset.id ? result.value.asset : item
          )
          callbacks.onAssetsChange(state.assets)
          callbacks.onNotify('success', FR.admin.savedAsset(result.value.asset.name))
          rerender()
        })()
      })
      body.append(editForm)
    }

    const actions = el('div', 'admin-card-actions')
    const editBtn = el('button', 'admin-btn admin-btn-sm', FR.admin.editAsset)
    editBtn.type = 'button'
    editBtn.disabled = isBusy
    editBtn.addEventListener('click', () => {
      state.editingAssetId = isEditing ? null : asset.id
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
      state.busyAssetId = asset.id
      rerender()
      void (async () => {
        const result = await updateAsset(asset.id, { archived: !isArchived })
        state.busyAssetId = null
        if (!result.ok) {
          callbacks.onNotify('error', result.error)
          rerender()
          return
        }
        state.assets = state.assets.map((item) =>
          item.id === asset.id ? result.value.asset : item
        )
        callbacks.onAssetsChange(state.assets)
        callbacks.onNotify('success', FR.admin.savedAsset(result.value.asset.name))
        rerender()
      })()
    })

    actions.append(editBtn, archiveBtn)
    body.append(actions)
    card.append(body)
    grid.append(card)
  }

  section.append(grid)
  clearAndAppend(container, section)
}
