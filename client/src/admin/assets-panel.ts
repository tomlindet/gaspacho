// Asset library management panel for /admin (filtering, metadata editing, soft-archive).
import {
  type Asset,
  ASSET_CATEGORIES,
  type AssetCategory,
  type AssetMeta,
  DECOR_AMOUNT_HINTS,
  DECOR_SCALE_HINTS,
  type DecorAmountHint,
  type DecorScaleHint,
  FOOD_EFFECTS,
  type FoodEffect,
  FR,
  STORY_ROLES,
  type StoryRole,
  WEAPON_KINDS,
  type WeaponKind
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
  renamingAssetId?: string | null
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

function isWeaponKind(value: string): value is WeaponKind {
  return (WEAPON_KINDS as readonly string[]).includes(value)
}

function isStoryRole(value: string): value is StoryRole {
  return (STORY_ROLES as readonly string[]).includes(value)
}

function isDecorScaleHint(value: string): value is DecorScaleHint {
  return (DECOR_SCALE_HINTS as readonly string[]).includes(value)
}

function isDecorAmountHint(value: string): value is DecorAmountHint {
  return (DECOR_AMOUNT_HINTS as readonly string[]).includes(value)
}

function buildMetaSummaryBadge(asset: Asset): string | null {
  switch (asset.category) {
    case 'decor': {
      const parts: string[] = []
      if (asset.meta.solid) parts.push(FR.admin.solidLabel)
      if (asset.meta.wide) parts.push(FR.admin.decorWideLabel)
      if (asset.meta.decorCluster) parts.push(FR.admin.decorClusterBadge)
      if (asset.meta.decorScale) parts.push(FR.labels.decorScale[asset.meta.decorScale])
      if (asset.meta.decorAmount) parts.push(FR.labels.decorAmount[asset.meta.decorAmount])
      return parts.length > 0 ? parts.join(' · ') : null
    }
    case 'enemy': {
      const parts = [`${FR.admin.enemyHpLabel}: ${String(asset.meta.enemyHp ?? ENEMY_HP_DEFAULT)}`]
      if (asset.meta.enemyBlob) parts.push(FR.admin.enemyBlobBadge)
      if (asset.meta.enemyExplodes) parts.push(FR.admin.enemyExplodesBadge)
      if (asset.meta.enemyTall) parts.push(FR.admin.enemyTallBadge)
      return parts.join(' · ')
    }
    case 'weapon': {
      const kind = asset.meta.weaponKind ?? 'blunt'
      const kindLabel = FR.labels.weaponKind[kind]
      if (kind === 'blunt') {
        return `${kindLabel} · ${String(asset.meta.weaponReachPx ?? WEAPON_REACH_DEFAULT_PX)} px`
      }
      return kindLabel
    }
    case 'food':
      return asset.meta.foodEffect ? FR.labels.foodEffect[asset.meta.foodEffect] : null
    case 'story':
      return asset.meta.storyRole ? FR.labels.storyRole[asset.meta.storyRole] : null
    case 'animal':
      return asset.meta.animalCluster ? FR.admin.animalClusterBadge : null
    case 'character':
    case 'ground':
    case 'letter':
    case 'mount':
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

  const visibleTabCategories = ASSET_CATEGORIES.filter(
    (category) => category !== 'ground' || state.assets.some((a) => a.category === 'ground')
  )
  for (const category of visibleTabCategories) {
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
    const isRenaming = state.renamingAssetId === asset.id

    const card = el('article', isArchived ? 'admin-asset-card is-archived' : 'admin-asset-card')

    const thumbWrap = el('div', 'admin-asset-thumb-wrap')
    const thumb = el('img', 'admin-asset-thumb')
    thumb.src = asset.spriteUrl
    thumb.alt = asset.name
    thumb.loading = 'lazy'
    thumbWrap.append(thumb)
    card.append(thumbWrap)

    const body = el('div', 'admin-asset-body')
    if (isRenaming) {
      const renameInput = el('input', 'admin-asset-name-input')
      renameInput.type = 'text'
      renameInput.maxLength = 60
      renameInput.value = asset.name
      renameInput.disabled = isBusy
      renameInput.setAttribute('aria-label', FR.admin.nameLabel)

      let finished = false
      const cancelRename = (): void => {
        if (finished) return
        finished = true
        state.renamingAssetId = null
        rerender()
      }
      const commitRename = (): void => {
        if (finished) return
        const nextName = renameInput.value.trim()
        if (!nextName || nextName === asset.name) {
          cancelRename()
          return
        }
        finished = true
        state.busyAssetId = asset.id
        rerender()
        void (async () => {
          const result = await updateAsset(asset.id, { name: nextName })
          state.busyAssetId = null
          state.renamingAssetId = null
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
        cancelRename()
      })

      body.append(renameInput)
      queueMicrotask(() => {
        renameInput.focus()
        renameInput.select()
      })
    } else {
      const nameBtn = el('button', 'admin-asset-name admin-asset-name-btn', asset.name)
      nameBtn.type = 'button'
      nameBtn.disabled = isBusy
      nameBtn.title = FR.admin.quickRenameHint
      nameBtn.addEventListener('click', () => {
        state.renamingAssetId = asset.id
        rerender()
      })
      body.append(nameBtn)
    }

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
      const editableCategories =
        asset.category === 'story'
          ? ASSET_CATEGORIES.filter((cat) => cat !== 'ground')
          : ASSET_CATEGORIES.filter(
              (cat) => cat !== 'story' && (cat !== 'ground' || asset.category === 'ground')
            )
      for (const category of editableCategories) {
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

            const wideLabel = el('label', 'admin-checkbox-label')
            const wideCheckbox = el('input')
            wideCheckbox.type = 'checkbox'
            wideCheckbox.checked = asset.meta.wide ?? false
            wideLabel.append(wideCheckbox, el('span', undefined, FR.admin.decorWideLabel))

            const clusterLabel = el('label', 'admin-checkbox-label')
            const clusterCheckbox = el('input')
            clusterCheckbox.type = 'checkbox'
            clusterCheckbox.checked = asset.meta.decorCluster ?? false
            clusterLabel.append(clusterCheckbox, el('span', undefined, FR.admin.decorClusterLabel))

            const scaleField = el('label', 'admin-field', FR.admin.decorScaleLabel)
            const scaleSelect = el('select', 'admin-select')
            const scaleNone = el('option', undefined, FR.admin.decorHintNone)
            scaleNone.value = ''
            scaleSelect.append(scaleNone)
            for (const hint of DECOR_SCALE_HINTS) {
              const option = el('option', undefined, FR.labels.decorScale[hint])
              option.value = hint
              if (asset.meta.decorScale === hint) {
                option.selected = true
              }
              scaleSelect.append(option)
            }
            scaleField.append(scaleSelect)

            const amountField = el('label', 'admin-field', FR.admin.decorAmountLabel)
            const amountSelect = el('select', 'admin-select')
            const amountNone = el('option', undefined, FR.admin.decorHintNone)
            amountNone.value = ''
            amountSelect.append(amountNone)
            for (const hint of DECOR_AMOUNT_HINTS) {
              const option = el('option', undefined, FR.labels.decorAmount[hint])
              option.value = hint
              if (asset.meta.decorAmount === hint) {
                option.selected = true
              }
              amountSelect.append(option)
            }
            amountField.append(amountSelect)

            metaContainer.append(
              solidLabel,
              el('p', 'admin-safety-note', FR.admin.solidHint),
              wideLabel,
              el('p', 'admin-safety-note', FR.admin.decorWideHint),
              clusterLabel,
              el('p', 'admin-safety-note', FR.admin.decorClusterHint),
              scaleField,
              amountField
            )
            readMeta = () => {
              const meta: AssetMeta = { solid: solidCheckbox.checked }
              if (wideCheckbox.checked) {
                meta.wide = true
              }
              if (clusterCheckbox.checked) {
                meta.decorCluster = true
              }
              if (isDecorScaleHint(scaleSelect.value)) {
                meta.decorScale = scaleSelect.value
              }
              if (isDecorAmountHint(amountSelect.value)) {
                meta.decorAmount = amountSelect.value
              }
              return meta
            }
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

            const blobLabel = el('label', 'admin-checkbox-label')
            const blobCheckbox = el('input')
            blobCheckbox.type = 'checkbox'
            blobCheckbox.checked = asset.meta.enemyBlob ?? false
            blobLabel.append(blobCheckbox, el('span', undefined, FR.admin.enemyBlobLabel))

            const explodesLabel = el('label', 'admin-checkbox-label')
            const explodesCheckbox = el('input')
            explodesCheckbox.type = 'checkbox'
            explodesCheckbox.checked = asset.meta.enemyExplodes ?? false
            explodesLabel.append(
              explodesCheckbox,
              el('span', undefined, FR.admin.enemyExplodesLabel)
            )

            const tallLabel = el('label', 'admin-checkbox-label')
            const tallCheckbox = el('input')
            tallCheckbox.type = 'checkbox'
            tallCheckbox.checked = asset.meta.enemyTall ?? false
            tallLabel.append(tallCheckbox, el('span', undefined, FR.admin.enemyTallLabel))

            metaContainer.append(
              hpField,
              blobLabel,
              el('p', 'admin-safety-note', FR.admin.enemyBlobHint),
              explodesLabel,
              el('p', 'admin-safety-note', FR.admin.enemyExplodesHint),
              tallLabel,
              el('p', 'admin-safety-note', FR.admin.enemyTallHint)
            )
            readMeta = () => {
              const meta: AssetMeta = {
                enemyHp: clampInt(hpInput.value, 1, 10, ENEMY_HP_DEFAULT)
              }
              if (blobCheckbox.checked) {
                meta.enemyBlob = true
              }
              if (explodesCheckbox.checked) {
                meta.enemyExplodes = true
              }
              if (tallCheckbox.checked) {
                meta.enemyTall = true
              }
              return meta
            }
            break
          }
          case 'weapon': {
            const kindField = el('label', 'admin-field', FR.admin.weaponKindLabel)
            const kindSelect = el('select', 'admin-select')
            const currentKind: WeaponKind = asset.meta.weaponKind ?? 'blunt'
            for (const kind of WEAPON_KINDS) {
              const option = el('option', undefined, FR.labels.weaponKind[kind])
              option.value = kind
              if (kind === currentKind) {
                option.selected = true
              }
              kindSelect.append(option)
            }
            kindField.append(kindSelect)

            const reachField = el('label', 'admin-field', FR.admin.weaponReachLabel)
            const reachInput = el('input', 'admin-input')
            reachInput.type = 'number'
            reachInput.min = '24'
            reachInput.max = '200'
            reachInput.step = '4'
            reachInput.value = String(asset.meta.weaponReachPx ?? WEAPON_REACH_DEFAULT_PX)
            reachField.append(reachInput)

            const ammoField = el('label', 'admin-field', FR.admin.weaponAmmoLabel)
            const ammoSelect = el('select', 'admin-select')
            const autoOpt = el('option', undefined, FR.admin.weaponAmmoAuto)
            autoOpt.value = ''
            ammoSelect.append(autoOpt)
            const throwableAssets = state.assets.filter(
              (a) =>
                a.deletedAt === null &&
                a.category === 'weapon' &&
                a.meta.weaponKind === 'throwable' &&
                a.id !== asset.id
            )
            for (const throwable of throwableAssets) {
              const option = el('option', undefined, throwable.name)
              option.value = throwable.id
              if (asset.meta.ammoAssetId === throwable.id) {
                option.selected = true
              }
              ammoSelect.append(option)
            }
            ammoField.append(ammoSelect)

            const syncWeaponFields = (): void => {
              const selectedKind = isWeaponKind(kindSelect.value) ? kindSelect.value : 'blunt'
              reachField.hidden = selectedKind !== 'blunt'
              ammoField.hidden = selectedKind !== 'shooting'
            }
            kindSelect.addEventListener('change', syncWeaponFields)
            syncWeaponFields()

            metaContainer.append(kindField, reachField, ammoField)
            readMeta = () => {
              const selectedKind = isWeaponKind(kindSelect.value) ? kindSelect.value : 'blunt'
              if (selectedKind === 'blunt') {
                return {
                  weaponKind: 'blunt',
                  weaponReachPx: clampInt(reachInput.value, 24, 200, WEAPON_REACH_DEFAULT_PX)
                }
              }
              if (selectedKind === 'shooting') {
                const chosenAmmo = ammoSelect.value.trim()
                return chosenAmmo
                  ? { ammoAssetId: chosenAmmo, weaponKind: 'shooting' }
                  : { weaponKind: 'shooting' }
              }
              return { weaponKind: 'throwable' }
            }
            break
          }
          case 'story': {
            const roleField = el('label', 'admin-field', FR.admin.storyRoleLabel)
            const roleSelect = el('select', 'admin-select')
            const noneOpt = el('option', undefined, FR.admin.storyRoleNone)
            noneOpt.value = ''
            roleSelect.append(noneOpt)
            for (const role of STORY_ROLES) {
              const option = el('option', undefined, FR.labels.storyRole[role])
              option.value = role
              if (asset.meta.storyRole === role) {
                option.selected = true
              }
              roleSelect.append(option)
            }
            roleField.append(roleSelect)
            metaContainer.append(roleField)
            readMeta = () => {
              const chosen = roleSelect.value
              return isStoryRole(chosen) ? { storyRole: chosen } : {}
            }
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
          case 'animal': {
            const clusterLabel = el('label', 'admin-checkbox-label')
            const clusterCheckbox = el('input')
            clusterCheckbox.type = 'checkbox'
            clusterCheckbox.checked = asset.meta.animalCluster ?? false
            clusterLabel.append(clusterCheckbox, el('span', undefined, FR.admin.animalClusterLabel))
            metaContainer.append(
              clusterLabel,
              el('p', 'admin-safety-note', FR.admin.animalClusterHint)
            )
            readMeta = () => (clusterCheckbox.checked ? { animalCluster: true } : {})
            break
          }
          case 'character':
          case 'ground':
          case 'letter':
          case 'mount': {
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

    const cutoutLink = el('a', 'admin-link-btn admin-btn-sm', FR.admin.editCutout)
    cutoutLink.href = `/scan/?assetId=${encodeURIComponent(asset.id)}`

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

    actions.append(editBtn, cutoutLink, archiveBtn)
    body.append(actions)
    card.append(body)
    grid.append(card)
  }

  section.append(grid)
  clearAndAppend(container, section)
}
