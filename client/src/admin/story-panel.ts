// Dedicated Story ("Histoire") section in /admin for special unique world sprites.
import { type Asset, FR, STORY_ROLES, type StoryRole } from '@gaspacho/shared'

import { createIcon, type IconName } from '../hand-drawn.ts'
import { clearAndAppend, el } from './dom.ts'

const STORY_ROLE_ICON: Record<StoryRole, IconName> = {
  arcade_coin: 'star',
  chest: 'chest',
  crystal: 'crystal',
  crystal_cave: 'torch',
  fairy: 'fairy',
  magician: 'wand',
  splash_tomato: 'tomato'
}

function findLatestStoryAsset(assets: readonly Asset[], role: StoryRole): Asset | null {
  let best: Asset | null = null
  for (const asset of assets) {
    if (asset.deletedAt !== null || asset.category !== 'story') continue
    if (asset.meta.storyRole !== role) continue
    if (!best || asset.createdAt >= best.createdAt) {
      best = asset
    }
  }
  return best
}

export function renderStoryPanel(container: HTMLElement, assets: readonly Asset[]): void {
  const section = el('section', 'admin-section')

  const header = el('div', 'admin-section-header')
  header.append(el('h2', undefined, FR.admin.storySectionTitle))
  section.append(header, el('p', 'admin-safety-note', FR.admin.storySectionHint))

  const grid = el('div', 'admin-assets-grid')

  for (const role of STORY_ROLES) {
    const activeAsset = findLatestStoryAsset(assets, role)
    const card = el('article', 'admin-asset-card')

    const thumbWrap = el('div', 'admin-asset-thumb-wrap')
    if (activeAsset) {
      const img = el('img', 'admin-asset-thumb')
      img.src = activeAsset.spriteUrl
      img.alt = activeAsset.name
      img.loading = 'lazy'
      thumbWrap.append(img)
    } else {
      const placeholder = el('div', 'admin-empty')
      placeholder.append(createIcon(STORY_ROLE_ICON[role]), ` ${FR.admin.storyEmptySlot}`)
      thumbWrap.append(placeholder)
    }
    card.append(thumbWrap)

    const body = el('div', 'admin-asset-body')
    const head = el('div', 'admin-asset-head')
    const name = el('div', 'admin-asset-name')
    name.append(createIcon(STORY_ROLE_ICON[role]), ` ${FR.labels.storyRole[role]}`)
    head.append(name)
    if (activeAsset) {
      head.append(el('span', 'admin-badge', activeAsset.name))
    }
    body.append(head)

    const actions = el('div', 'admin-card-actions')
    const scanLink = el(
      'a',
      'admin-link-btn admin-btn-primary admin-btn-sm',
      activeAsset ? FR.admin.storyReplaceSprite : FR.admin.storyAddSprite
    )
    scanLink.href = `/scan/?category=story&storyRole=${encodeURIComponent(role)}`
    actions.append(scanLink)

    if (activeAsset) {
      const cutoutLink = el('a', 'admin-link-btn admin-btn-sm', FR.admin.editCutout)
      cutoutLink.href = `/scan/?assetId=${encodeURIComponent(activeAsset.id)}`
      actions.append(cutoutLink)
    }

    body.append(actions)
    card.append(body)
    grid.append(card)
  }

  section.append(grid)
  clearAndAppend(container, section)
}
