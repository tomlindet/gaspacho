// Entry point for the mobile-friendly drawing scanner & cutout editor (/scan).
import {
  apiErrorSchema,
  type Asset,
  ASSET_CATEGORIES,
  type AssetCategory,
  type AssetMeta,
  assetSchema,
  BATCH_UPLOAD_FILES_MAX,
  DECOR_AMOUNT_HINTS,
  DECOR_SCALE_HINTS,
  type DecorAmountHint,
  type DecorScaleHint,
  FOOD_EFFECTS,
  type FoodEffect,
  FR,
  generateRandomAssetName,
  pickRandomFoodEffect,
  type SourcePhoto,
  STORY_ROLES,
  type StoryRole,
  WEAPON_KINDS,
  type WeaponKind
} from '@gaspacho/shared'
import { z } from 'zod'

import {
  adminLogin,
  fetchAdminMe,
  fetchAdminSourcePhotos,
  fetchAssets,
  replaceSourcePhotoImage,
  updateSourcePhoto,
  uploadSourcePhoto
} from '../api/client.ts'
import {
  buildFinalSprite,
  type CroppedBuffer,
  DEFAULT_CROP,
  exportRawCropBlob,
  extractCroppedBuffer,
  FULL_CROP,
  type LoadedPhoto,
  loadPhotoFromFile,
  loadPhotoFromUrl,
  type NormalizedCrop,
  paintRgbaToCanvas,
  prepareSourcePhotoUpload,
  rotateCroppedBuffer,
  rotateLoadedPhoto
} from './canvas-export.ts'
import {
  applyBrushStrokeInPlace,
  applyCutoutEdits,
  applyStickerBorder,
  type CutoutEdit,
  removePaperBackground,
  type RgbColor,
  rotateCutoutEdits,
  rotateNormalizedCrop,
  type RotationDirection,
  STICKER_BORDER_PX_DEFAULT,
  type StrokePoint,
  TOLERANCE_DEFAULT,
  TOLERANCE_MAX,
  TOLERANCE_MIN
} from './cutout.ts'
import './scan.css'

type ScanStep = 'checking' | 'locked' | 'pick' | 'sheets' | 'crop' | 'cutout' | 'success'
type AfterUploadAction = 'new-sheet' | 'pick' | 'same-photo' | 'success'
type CropHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se'
type CutoutTool = 'magic-erase' | 'paint-out' | 'paint-in' | 'color-pen'
type BrushSizeKey = 'small' | 'medium' | 'large'
type PenColorKey = keyof typeof FR.scan.penColors

type BatchProgress = {
  done: number
  total: number
  fileName: string
}

type ScanState = {
  step: ScanStep
  editingAssetId: string | null
  errorMessage: string | null
  statusToast: string | null
  photo: LoadedPhoto | null
  activeSourcePhoto: SourcePhoto | null
  photoRotationDirty: boolean
  savingRotation: boolean
  cutoutRotationQuarterTurns: number
  editingRawModified: boolean
  sourcePhotos: SourcePhoto[]
  showArchivedSheets: boolean
  busySheetId: string | null
  batchProgress: BatchProgress | null
  batchNotice: string | null
  crop: NormalizedCrop
  cropped: CroppedBuffer | null
  tolerance: number
  stickerEdgeEnabled: boolean
  activeTool: CutoutTool
  brushSize: BrushSizeKey
  penColor: PenColorKey
  editHistory: CutoutEdit[]
  category: AssetCategory
  lockedStoryRole: StoryRole | null
  decorSolid: boolean
  decorWide: boolean
  decorCluster: boolean
  decorScale: DecorScaleHint | null
  decorAmount: DecorAmountHint | null
  enemyHp: number
  enemyBlob: boolean
  enemyExplodes: boolean
  enemyTall: boolean
  animalCluster: boolean
  foodEffect: FoodEffect
  weaponKind: WeaponKind
  ammoAssetId: string | null
  storyRole: StoryRole
  throwableAssets: Asset[]
  assetName: string
  nameIsCustom: boolean
  uploading: boolean
  savedPreviewUrl: string | null
  savedName: string
  savedWasUpdate: boolean
}

const MIN_CROP_SIZE = 0.1

const BRUSH_RADII_PX: Record<BrushSizeKey, number> = {
  large: 36,
  medium: 20,
  small: 9
}

const PEN_COLOR_SWATCHES: readonly { key: PenColorKey; hex: string; rgb: RgbColor }[] = [
  { hex: '#2b292d', key: 'black', rgb: { b: 45, g: 41, r: 43 } },
  { hex: '#fffdf7', key: 'white', rgb: { b: 247, g: 253, r: 255 } },
  { hex: '#df3b2c', key: 'red', rgb: { b: 44, g: 59, r: 223 } },
  { hex: '#f28c1b', key: 'orange', rgb: { b: 27, g: 140, r: 242 } },
  { hex: '#f5c423', key: 'yellow', rgb: { b: 35, g: 196, r: 245 } },
  { hex: '#4fa444', key: 'green', rgb: { b: 68, g: 164, r: 79 } },
  { hex: '#29a3d6', key: 'blue', rgb: { b: 214, g: 163, r: 41 } },
  { hex: '#ec88b2', key: 'pink', rgb: { b: 178, g: 136, r: 236 } }
]

const CATEGORY_ICON_PATHS: Record<AssetCategory, string> = {
  animal:
    '<circle cx="7" cy="8" r="2" fill="currentColor"/><circle cx="12" cy="6" r="2" fill="currentColor"/><circle cx="17" cy="8" r="2" fill="currentColor"/><path d="M12 11c-3.5 0-6 2.5-6 5.5 0 2 1.5 3.5 3.5 3.5h5c2 0 3.5-1.5 3.5-3.5 0-3-2.5-5.5-6-5.5z" fill="currentColor"/>',
  character:
    '<circle cx="12" cy="7" r="4" fill="currentColor"/><path d="M5 21v-2a7 7 0 0 1 14 0v2z" fill="currentColor"/>',
  decor: '<path d="M12 2L6 11h3l-3 6h5v5h2v-5h5l-3-6h3z" fill="currentColor"/>',
  enemy:
    '<path d="M12 3a8 8 0 0 0-8 8v9l3-2 2.5 2L12 18l2.5 2L17 18l3 2v-9a8 8 0 0 0-8-8zm-3 8a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zm6 0a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z" fill="currentColor"/>',
  food: '<path d="M12 6c-4 0-7 3.2-7 7.5C5 18 8 21 12 21s7-3 7-7.5C19 9.2 16 6 12 6zm0-3c1.5 0 2.5.8 3 2-1.5.5-2.5 0-3-1-.5 1-1.5 1.5-3 1 .5-1.2 1.5-2 3-2z" fill="currentColor"/>',
  ground:
    '<rect x="3" y="13" width="18" height="7" rx="2" fill="currentColor"/><path d="M7 13c0-3 2-5 5-5s5 2 5 5" fill="none" stroke="currentColor" stroke-width="2.2"/>',
  letter:
    '<path d="M10.4 4h3.2l5.6 16h-3.1l-1.2-3.7H9.1L7.9 20H4.8L10.4 4zm-.4 9.7h4L12 7.5l-2 6.2z" fill="currentColor"/>',
  mount:
    '<path d="M19 7l-3-3-3 2H8L4 10l2 3v7h3v-5h6v5h3v-7l2-3-1-3zm-4 3a1.2 1.2 0 1 1 0-2.4A1.2 1.2 0 0 1 15 10z" fill="currentColor"/>',
  story:
    '<path d="M12 2l2.4 6.2L21 9.5l-5 4.4 1.5 6.6L12 17l-5.5 3.5L8 13.9 3 9.5l6.6-1.3z" fill="currentColor"/>',
  weapon:
    '<path d="M19.5 3.5l-9 9-2.5-2.5-2 2 2.5 2.5-4.5 4.5 1.5 1.5 4.5-4.5 2.5 2.5 2-2-2.5-2.5 9-9z" fill="currentColor"/>'
}

const TOOL_ITEMS: readonly {
  id: CutoutTool
  label: string
  hint: string
  icon: string
}[] = [
  {
    hint: FR.scan.toolHints.paintIn,
    icon: '<path d="M12 3l2.6 5.4L20 9.3l-4 3.9.9 5.8-4.9-2.6L7.1 19l.9-5.8-4-3.9 5.4-.9z" fill="currentColor"/>',
    id: 'paint-in',
    label: FR.scan.tools.paintIn
  },
  {
    hint: FR.scan.toolHints.paintOut,
    icon: '<path d="M16.2 3.6l4.2 4.2a1.5 1.5 0 0 1 0 2.1l-9.2 9.2H5.6l-2-2a1.5 1.5 0 0 1 0-2.1L14.1 3.6a1.5 1.5 0 0 1 2.1 0zM4 20h16v2H4z" fill="currentColor"/>',
    id: 'paint-out',
    label: FR.scan.tools.paintOut
  },
  {
    hint: FR.scan.toolHints.magicErase,
    icon: '<path d="M7.5 5.6L10 7 8.6 4.5 10 2 7.5 3.4 5 2l1.4 2.5L5 7zm12 9.8L17 14l1.4 2.5L17 19l2.5-1.4L22 19l-1.4-2.5L22 14zM22 2l-2.5 1.4L17 2l1.4 2.5L17 7l2.5-1.4L22 7l-1.4-2.5zm-7.6 3.3a1 1 0 0 0-1.4 0L2.3 16a1 1 0 0 0 0 1.4l4.3 4.3a1 1 0 0 0 1.4 0L18.7 11a1 1 0 0 0 0-1.4l-4.3-4.3z" fill="currentColor"/>',
    id: 'magic-erase',
    label: FR.scan.tools.magicErase
  },
  {
    hint: FR.scan.toolHints.colorPen,
    icon: '<path d="M3 17.2V21h3.8l11-11-3.8-3.8-11 11zM20.7 7a1 1 0 0 0 0-1.4l-2.3-2.3a1 1 0 0 0-1.4 0l-1.8 1.8 3.8 3.8L20.7 7z" fill="currentColor"/>',
    id: 'color-pen',
    label: FR.scan.tools.colorPen
  }
]

const DEFAULT_META_BY_CATEGORY: Record<AssetCategory, AssetMeta> = {
  animal: {},
  character: {},
  decor: { solid: true },
  enemy: { enemyHp: 2 },
  food: { foodEffect: 'giant' },
  ground: {},
  letter: {},
  mount: {},
  story: {},
  weapon: { weaponKind: 'blunt', weaponReachPx: 72 }
}

const REGULAR_SCAN_CATEGORIES: readonly AssetCategory[] = ASSET_CATEGORIES.filter(
  (category) => category !== 'story' && category !== 'ground'
)
const ENEMY_HP_CHOICES = [1, 2, 3, 4, 5] as const

const singleAssetResponseSchema = z.object({ asset: assetSchema })

const initialUrlQuery = readInitialQuery()
const initialLockedStoryRole: StoryRole | null =
  initialUrlQuery.category === 'story' && initialUrlQuery.storyRole
    ? initialUrlQuery.storyRole
    : null
const initialCategory: AssetCategory = initialLockedStoryRole
  ? 'story'
  : initialUrlQuery.category && initialUrlQuery.category !== 'story'
    ? initialUrlQuery.category
    : 'character'

const state: ScanState = {
  activeSourcePhoto: null,
  activeTool: 'paint-in',
  ammoAssetId: null,
  assetName: '',
  batchNotice: null,
  batchProgress: null,
  brushSize: 'medium',
  busySheetId: null,
  category: initialCategory,
  crop: { ...DEFAULT_CROP },
  cropped: null,
  cutoutRotationQuarterTurns: 0,
  decorAmount: null,
  decorCluster: false,
  decorScale: null,
  decorSolid: true,
  decorWide: false,
  editHistory: [],
  editingAssetId: initialUrlQuery.assetId,
  editingRawModified: false,
  enemyBlob: false,
  enemyExplodes: false,
  enemyHp: 2,
  enemyTall: false,
  animalCluster: false,
  errorMessage: null,
  foodEffect: pickRandomFoodEffect(),
  lockedStoryRole: initialLockedStoryRole,
  nameIsCustom: false,
  penColor: 'black',
  photo: null,
  photoRotationDirty: false,
  savedName: '',
  savedPreviewUrl: null,
  savedWasUpdate: false,
  savingRotation: false,
  showArchivedSheets: false,
  sourcePhotos: [],
  statusToast: null,
  step: 'checking',
  stickerEdgeEnabled: true,
  storyRole: initialLockedStoryRole ?? 'fairy',
  throwableAssets: [],
  tolerance: TOLERANCE_DEFAULT,
  uploading: false,
  weaponKind: initialUrlQuery.weaponKind ?? 'blunt'
}

const rootEl = document.querySelector<HTMLElement>('#scan-root')
if (rootEl) {
  rootEl.className = 'scan-shell'
  runAsync(initializeScanner(rootEl))
}

async function initializeScanner(root: HTMLElement): Promise<void> {
  document.title = FR.scan.title
  render(root)

  const meResult = await fetchAdminMe()
  if (!meResult.ok || !meResult.value.authenticated) {
    state.step = 'locked'
    render(root)
    return
  }

  await openInitialAuthenticatedStep(root)
}

async function openInitialAuthenticatedStep(root: HTMLElement): Promise<void> {
  // Load existing throwables and batch-uploaded source photos in background.
  void fetchAssets().then((res) => {
    if (res.ok) {
      state.throwableAssets = res.value.assets.filter(
        (a) => a.deletedAt === null && a.category === 'weapon' && a.meta.weaponKind === 'throwable'
      )
    }
  })

  void refreshSourcePhotos(root)

  if (!state.editingAssetId) {
    state.step = initialUrlQuery.mode === 'sheets' ? 'sheets' : 'pick'
    render(root)
    return
  }

  state.step = 'checking'
  state.errorMessage = null
  render(root)

  try {
    const response = await fetch(`/api/admin/assets/${encodeURIComponent(state.editingAssetId)}`)
    if (response.status === 401) {
      state.step = 'locked'
      state.errorMessage = FR.scan.sessionExpired
      render(root)
      return
    }
    const body: unknown = await response.json().catch(() => null)
    const parsed = singleAssetResponseSchema.safeParse(body)
    if (!response.ok || !parsed.success) {
      state.editingAssetId = null
      state.step = 'pick'
      state.errorMessage = FR.scan.loadAssetError
      render(root)
      return
    }

    const asset = parsed.data.asset
    const loaded = await loadPhotoFromUrl(asset.rawUrl ?? asset.spriteUrl)
    releasePhoto()
    state.activeSourcePhoto = null
    state.photo = loaded
    state.photoRotationDirty = false
    state.cutoutRotationQuarterTurns = 0
    state.editingRawModified = false
    state.crop = { ...FULL_CROP }
    state.cropped = extractCroppedBuffer(loaded, state.crop)
    state.editHistory = []
    state.assetName = asset.name
    state.nameIsCustom = true
    state.category = asset.category
    state.lockedStoryRole = asset.category === 'story' ? (asset.meta.storyRole ?? 'fairy') : null
    state.decorSolid = asset.meta.solid ?? true
    state.decorWide = asset.meta.wide ?? false
    state.decorCluster = asset.meta.decorCluster ?? false
    state.decorScale = asset.meta.decorScale ?? null
    state.decorAmount = asset.meta.decorAmount ?? null
    state.enemyHp = asset.meta.enemyHp ?? 2
    state.enemyBlob = asset.meta.enemyBlob ?? false
    state.enemyExplodes = asset.meta.enemyExplodes ?? false
    state.enemyTall = asset.meta.enemyTall ?? false
    state.animalCluster = asset.meta.animalCluster ?? false
    state.foodEffect = asset.meta.foodEffect ?? pickRandomFoodEffect()
    state.weaponKind = asset.meta.weaponKind ?? 'blunt'
    state.ammoAssetId = asset.meta.ammoAssetId ?? null
    state.storyRole = asset.meta.storyRole ?? 'fairy'
    state.step = 'cutout'
  } catch {
    state.editingAssetId = null
    state.step = 'pick'
    state.errorMessage = FR.scan.loadAssetError
  }
  render(root)
}

async function refreshSourcePhotos(root: HTMLElement): Promise<void> {
  const result = await fetchAdminSourcePhotos(true)
  if (!result.ok) {
    return
  }
  state.sourcePhotos = result.value.photos
  if (state.step === 'pick' || state.step === 'sheets') {
    render(root)
  }
}

function render(root: HTMLElement): void {
  const isWideStep = state.step === 'cutout' || state.step === 'sheets' || state.step === 'crop'
  root.classList.toggle('is-wide', isWideStep)
  root.innerHTML = ''
  root.append(buildHeader())

  if (state.statusToast) {
    const toast = document.createElement('div')
    toast.className = 'scan-toast'
    toast.setAttribute('role', 'status')
    if (state.savedPreviewUrl) {
      const thumb = document.createElement('img')
      thumb.className = 'scan-toast-thumb'
      thumb.src = state.savedPreviewUrl
      thumb.alt = ''
      toast.append(thumb)
    }
    const text = document.createElement('span')
    text.textContent = `✓ ${state.statusToast}`
    toast.append(text)
    root.append(toast)
  }

  if (state.errorMessage) {
    const errorEl = document.createElement('p')
    errorEl.className = 'scan-error'
    errorEl.setAttribute('role', 'alert')
    errorEl.textContent = state.errorMessage
    root.append(errorEl)
  }

  switch (state.step) {
    case 'checking':
      root.append(buildLoadingCard())
      break
    case 'locked':
      root.append(buildLockedCard(root))
      break
    case 'pick':
      root.append(buildPickCard(root))
      break
    case 'sheets':
      root.append(buildSheetsCard(root))
      break
    case 'crop':
      root.append(buildCropCard(root))
      break
    case 'cutout':
      root.append(buildCutoutCard(root))
      break
    case 'success':
      root.append(buildSuccessCard(root))
      break
  }
}

function buildHeader(): HTMLElement {
  const header = document.createElement('header')
  header.className = 'scan-header'

  const title = document.createElement('h1')
  title.className = 'scan-title'
  title.textContent = state.editingAssetId ? FR.scan.editingExistingTitle : FR.scan.title

  const nav = document.createElement('nav')
  nav.className = 'scan-nav'

  const gameLink = document.createElement('a')
  gameLink.className = 'scan-nav-link'
  gameLink.href = '/'
  gameLink.textContent = FR.scan.backToGame

  const adminLink = document.createElement('a')
  adminLink.className = 'scan-nav-link'
  adminLink.href = '/admin/'
  adminLink.textContent = FR.scan.backToAdmin

  nav.append(gameLink, adminLink)
  header.append(title, nav)
  return header
}

function buildLoadingCard(): HTMLElement {
  const card = document.createElement('section')
  card.className = 'scan-card'
  const text = document.createElement('p')
  text.className = 'scan-hint scan-text-center'
  text.textContent = FR.common.loading
  card.append(text)
  return card
}

function buildLockedCard(root: HTMLElement): HTMLElement {
  const card = document.createElement('form')
  card.className = 'scan-card'

  const title = document.createElement('h2')
  title.className = 'scan-step-title'
  title.textContent = FR.admin.loginTitle

  const hint = document.createElement('p')
  hint.className = 'scan-hint'
  hint.textContent = FR.scan.passcodeHint

  const field = document.createElement('label')
  field.className = 'scan-field'

  const label = document.createElement('span')
  label.className = 'scan-label'
  label.textContent = FR.scan.passcodePrompt

  const input = document.createElement('input')
  input.className = 'scan-input'
  input.type = 'password'
  input.autocomplete = 'current-password'
  input.required = true
  input.placeholder = FR.admin.passcodePlaceholder

  field.append(label, input)

  const submit = document.createElement('button')
  submit.className = 'scan-btn scan-btn-primary'
  submit.type = 'submit'
  submit.textContent = FR.scan.passcodeSubmit

  card.addEventListener('submit', (event) => {
    event.preventDefault()
    const passcode = input.value.trim()
    if (!passcode) {
      return
    }
    submit.disabled = true
    runAsync(handleLogin(root, passcode))
  })

  card.append(title, hint, field, submit)
  return card
}

async function handleLogin(root: HTMLElement, passcode: string): Promise<void> {
  const result = await adminLogin(passcode)
  if (!result.ok || !result.value.authenticated) {
    state.errorMessage = FR.scan.passcodeError
    render(root)
    return
  }
  state.errorMessage = null
  await openInitialAuthenticatedStep(root)
}

function buildPickCard(root: HTMLElement): HTMLElement {
  const card = document.createElement('section')
  card.className = 'scan-card'

  const hint = document.createElement('p')
  hint.className = 'scan-hint scan-text-center'
  hint.textContent = FR.scan.choosePhotoHint

  const actions = document.createElement('div')
  actions.className = 'scan-pick-actions'

  const cameraBtn = buildPhotoPickerButton({
    capture: 'environment',
    className: 'scan-btn scan-btn-primary scan-file-label',
    iconMarkup:
      '<path d="M4 7h4l2-2h4l2 2h4a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zm8 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" fill="currentColor"/>',
    label: FR.scan.takePhoto,
    onSelect: (file) => {
      runAsync(handlePhotoSelected(root, file))
    }
  })

  const libraryBtn = buildPhotoPickerButton({
    className: 'scan-btn scan-file-label scan-file-label-secondary',
    iconMarkup:
      '<path d="M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zm1 11h14l-4.5-6-3.5 4.5-2.5-3L5 16zm3.5-8.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z" fill="currentColor"/>',
    label: FR.scan.chooseFromLibrary,
    onSelect: (file) => {
      runAsync(handlePhotoSelected(root, file))
    }
  })

  const activeSheetsCount = state.sourcePhotos.filter((photo) => photo.archivedAt === null).length
  const sheetsBtn = document.createElement('button')
  sheetsBtn.className = 'scan-btn scan-file-label scan-file-label-sheets'
  sheetsBtn.type = 'button'
  sheetsBtn.append(
    createSvgIcon(
      '<path d="M4 6a2 2 0 0 1 2-2h5l2 2h5a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6zm3 9h10l-3.2-4.2-2.6 3.3-1.8-2.2L7 15z" fill="currentColor"/>',
      'scan-icon-lg'
    )
  )
  const sheetsLabel = document.createElement('span')
  sheetsLabel.textContent = FR.scan.chooseFromUploaded
  const sheetsBadge = document.createElement('span')
  sheetsBadge.className = 'scan-pick-badge'
  sheetsBadge.textContent = FR.scan.chooseFromUploadedCount(activeSheetsCount)
  sheetsBtn.append(sheetsLabel, sheetsBadge)
  sheetsBtn.addEventListener('click', () => {
    state.errorMessage = null
    state.batchNotice = null
    state.step = 'sheets'
    render(root)
    runAsync(refreshSourcePhotos(root))
  })

  actions.append(cameraBtn, libraryBtn, sheetsBtn)
  const storyBanner = buildLockedStoryBanner()
  if (storyBanner) {
    card.append(storyBanner, hint, actions)
  } else {
    card.append(hint, actions)
  }
  return card
}

function buildSheetsCard(root: HTMLElement): HTMLElement {
  const card = document.createElement('section')
  card.className = 'scan-card'

  const topRow = document.createElement('div')
  topRow.className = 'scan-sheets-header'

  const title = document.createElement('h2')
  title.className = 'scan-step-title'
  title.textContent = FR.scan.sheetsTitle

  const backBtn = document.createElement('button')
  backBtn.className = 'scan-btn scan-btn-secondary scan-btn-compact'
  backBtn.type = 'button'
  backBtn.disabled = state.batchProgress !== null
  backBtn.textContent = FR.scan.backToPick
  backBtn.addEventListener('click', () => {
    state.batchNotice = null
    state.step = 'pick'
    render(root)
  })
  topRow.append(title, backBtn)

  const hint = document.createElement('p')
  hint.className = 'scan-hint'
  hint.textContent = FR.scan.batchEmptyHint

  // Multi-file batch uploader button
  const batchLabel = document.createElement('label')
  batchLabel.className = 'scan-btn scan-btn-primary scan-batch-upload-btn'
  if (state.batchProgress !== null) {
    batchLabel.classList.add('is-disabled')
  }
  const uploadIcon = createSvgIcon(
    '<path d="M12 3l5 5h-3v6h-4V8H7l5-5zm-7 14h14v2H5v-2z" fill="currentColor"/>',
    'scan-tool-icon'
  )
  const uploadText = document.createElement('span')
  uploadText.textContent = FR.scan.batchUploadButton
  const batchInput = document.createElement('input')
  batchInput.className = 'scan-file-input'
  batchInput.type = 'file'
  batchInput.accept = 'image/*'
  batchInput.multiple = true
  batchInput.disabled = state.batchProgress !== null
  batchInput.addEventListener('change', () => {
    const files = batchInput.files ? Array.from(batchInput.files) : []
    batchInput.value = ''
    if (files.length === 0) {
      return
    }
    runAsync(handleBatchUpload(root, files))
  })
  batchLabel.append(uploadIcon, uploadText, batchInput)

  card.append(topRow, hint, batchLabel)

  if (state.batchProgress) {
    const progressBox = document.createElement('div')
    progressBox.className = 'scan-progress-box'
    const pct = Math.round(
      (state.batchProgress.done / Math.max(1, state.batchProgress.total)) * 100
    )
    const label = document.createElement('p')
    label.className = 'scan-progress-label'
    label.textContent = FR.scan.batchUploadProgress(
      state.batchProgress.done,
      state.batchProgress.total,
      state.batchProgress.fileName
    )
    const track = document.createElement('div')
    track.className = 'scan-progress-track'
    const fill = document.createElement('div')
    fill.className = 'scan-progress-fill'
    fill.style.width = `${String(pct)}%`
    track.append(fill)
    progressBox.append(label, track)
    card.append(progressBox)
  } else if (state.batchNotice) {
    const notice = document.createElement('p')
    notice.className = 'scan-notice'
    notice.setAttribute('role', 'status')
    notice.textContent = state.batchNotice
    card.append(notice)
  }

  // Toggle to inspect completed/archived sheets
  const filterRow = document.createElement('label')
  filterRow.className = 'scan-checkbox-row'
  const showArchivedInput = document.createElement('input')
  showArchivedInput.type = 'checkbox'
  showArchivedInput.checked = state.showArchivedSheets
  showArchivedInput.addEventListener('change', () => {
    state.showArchivedSheets = showArchivedInput.checked
    render(root)
  })
  const showArchivedText = document.createElement('span')
  showArchivedText.textContent = FR.scan.sheetsShowArchived
  filterRow.append(showArchivedInput, showArchivedText)
  card.append(filterRow)

  const visiblePhotos = state.sourcePhotos.filter(
    (photo) => state.showArchivedSheets || photo.archivedAt === null
  )

  if (visiblePhotos.length === 0) {
    const empty = document.createElement('p')
    empty.className = 'scan-empty-box'
    empty.textContent = FR.scan.batchEmptyHint
    card.append(empty)
    return card
  }

  const grid = document.createElement('div')
  grid.className = 'scan-sheets-grid'

  for (const photo of visiblePhotos) {
    const isArchived = photo.archivedAt !== null
    const isBusy = state.busySheetId === photo.id || state.batchProgress !== null

    const tile = document.createElement('article')
    tile.className = isArchived ? 'scan-sheet-card is-archived' : 'scan-sheet-card'

    const thumbBtn = document.createElement('button')
    thumbBtn.className = 'scan-sheet-thumb-btn'
    thumbBtn.type = 'button'
    thumbBtn.disabled = isBusy
    const thumb = document.createElement('img')
    thumb.className = 'scan-sheet-thumb'
    thumb.src = photo.url
    thumb.alt = photo.label
    thumb.loading = 'lazy'
    thumbBtn.append(thumb)
    thumbBtn.addEventListener('click', () => {
      runAsync(handleSelectSourcePhoto(root, photo))
    })

    const meta = document.createElement('div')
    meta.className = 'scan-sheet-meta'

    const nameEl = document.createElement('div')
    nameEl.className = 'scan-sheet-name'
    nameEl.textContent = photo.label
    nameEl.title = photo.label

    const badges = document.createElement('div')
    badges.className = 'scan-sheet-badges'
    const countBadge = document.createElement('span')
    countBadge.className =
      photo.elementsCount === 0
        ? 'scan-sheet-badge scan-sheet-badge-todo'
        : 'scan-sheet-badge scan-sheet-badge-done'
    countBadge.textContent = FR.scan.sheetCountBadge(photo.elementsCount)
    badges.append(countBadge)

    if (isArchived) {
      const archivedBadge = document.createElement('span')
      archivedBadge.className = 'scan-sheet-badge'
      archivedBadge.textContent = FR.scan.sheetArchivedBadge
      badges.append(archivedBadge)
    }

    const rowActions = document.createElement('div')
    rowActions.className = 'scan-sheet-actions'

    const cutBtn = document.createElement('button')
    cutBtn.className = 'scan-btn scan-btn-primary scan-btn-compact'
    cutBtn.type = 'button'
    cutBtn.disabled = isBusy
    cutBtn.textContent = FR.scan.cutFromSheet
    cutBtn.addEventListener('click', () => {
      runAsync(handleSelectSourcePhoto(root, photo))
    })

    const rotateLeftBtn = document.createElement('button')
    rotateLeftBtn.className = 'scan-btn scan-btn-secondary scan-btn-compact scan-btn-icon'
    rotateLeftBtn.type = 'button'
    rotateLeftBtn.disabled = isBusy
    rotateLeftBtn.title = FR.scan.rotateLeftLabel
    rotateLeftBtn.setAttribute('aria-label', FR.scan.rotateLeftLabel)
    rotateLeftBtn.textContent = '↶'
    rotateLeftBtn.addEventListener('click', () => {
      runAsync(handleRotateSourcePhotoCard(root, photo, 'ccw'))
    })

    const rotateRightBtn = document.createElement('button')
    rotateRightBtn.className = 'scan-btn scan-btn-secondary scan-btn-compact scan-btn-icon'
    rotateRightBtn.type = 'button'
    rotateRightBtn.disabled = isBusy
    rotateRightBtn.title = FR.scan.rotateRightLabel
    rotateRightBtn.setAttribute('aria-label', FR.scan.rotateRightLabel)
    rotateRightBtn.textContent = '↷'
    rotateRightBtn.addEventListener('click', () => {
      runAsync(handleRotateSourcePhotoCard(root, photo, 'cw'))
    })

    const archiveBtn = document.createElement('button')
    archiveBtn.className = 'scan-btn scan-btn-secondary scan-btn-compact'
    archiveBtn.type = 'button'
    archiveBtn.disabled = isBusy
    archiveBtn.textContent = isArchived ? FR.scan.sheetRestore : FR.scan.sheetArchive
    archiveBtn.addEventListener('click', () => {
      runAsync(handleToggleArchiveSourcePhoto(root, photo))
    })

    rowActions.append(cutBtn, rotateLeftBtn, rotateRightBtn, archiveBtn)
    meta.append(nameEl, badges, rowActions)
    tile.append(thumbBtn, meta)
    grid.append(tile)
  }

  card.append(grid)
  return card
}

async function handleBatchUpload(root: HTMLElement, rawFiles: File[]): Promise<void> {
  const files = rawFiles.slice(0, BATCH_UPLOAD_FILES_MAX)
  state.errorMessage = null
  state.batchNotice = null
  let okCount = 0
  let failCount = 0

  for (let i = 0; i < files.length; i++) {
    const file = files[i]
    if (!file) continue
    state.batchProgress = { done: i, fileName: file.name, total: files.length }
    render(root)

    try {
      const prepared = await prepareSourcePhotoUpload(file)
      const label = stripFileExtension(file.name).slice(0, 80) || `Photo ${String(i + 1)}`
      const uploadRes = await uploadSourcePhoto({
        blob: prepared.blob,
        fileName: `sheet.${prepared.extension}`,
        heightPx: prepared.heightPx,
        label,
        widthPx: prepared.widthPx
      })
      if (uploadRes.ok) {
        okCount += 1
        state.sourcePhotos = [uploadRes.value.photo, ...state.sourcePhotos]
      } else {
        failCount += 1
      }
    } catch {
      failCount += 1
    }
  }

  state.batchProgress = null
  state.batchNotice = FR.scan.batchUploadDone(okCount, failCount)
  render(root)
}

async function handleSelectSourcePhoto(root: HTMLElement, photo: SourcePhoto): Promise<void> {
  state.errorMessage = null
  state.batchNotice = null
  state.step = 'checking'
  render(root)

  try {
    const loaded = await loadPhotoFromUrl(photo.url)
    releasePhoto()
    state.editingAssetId = null
    state.activeSourcePhoto = photo
    state.photo = loaded
    state.photoRotationDirty = false
    state.cutoutRotationQuarterTurns = 0
    state.editingRawModified = false
    state.crop = { ...DEFAULT_CROP }
    state.cropped = null
    state.editHistory = []
    state.assetName = ''
    state.step = 'crop'
  } catch {
    state.step = 'sheets'
    state.errorMessage = FR.scan.loadImageError
  }
  render(root)
}

async function handleRotateSourcePhotoCard(
  root: HTMLElement,
  photo: SourcePhoto,
  direction: RotationDirection
): Promise<void> {
  state.busySheetId = photo.id
  state.errorMessage = null
  state.batchNotice = null
  render(root)

  let loaded: LoadedPhoto | null = null
  let rotated: LoadedPhoto | null = null
  try {
    loaded = await loadPhotoFromUrl(photo.url)
    rotated = await rotateLoadedPhoto(loaded, direction)
    const exported = await exportRawCropBlob(rotated, FULL_CROP)
    const result = await replaceSourcePhotoImage(photo.id, {
      blob: exported.blob,
      fileName: `sheet.${exported.extension}`,
      heightPx: rotated.height,
      widthPx: rotated.width
    })
    if (!result.ok) {
      state.errorMessage = result.error
    } else {
      state.sourcePhotos = state.sourcePhotos.map((item) =>
        item.id === photo.id ? result.value.photo : item
      )
      state.batchNotice = FR.scan.rotateSavedToast
    }
  } catch {
    state.errorMessage = FR.scan.rotateError
  } finally {
    loaded?.cleanup()
    rotated?.cleanup()
    state.busySheetId = null
  }
  render(root)
}

async function handleToggleArchiveSourcePhoto(
  root: HTMLElement,
  photo: SourcePhoto
): Promise<void> {
  state.busySheetId = photo.id
  state.errorMessage = null
  render(root)

  const result = await updateSourcePhoto(photo.id, { archived: photo.archivedAt === null })
  state.busySheetId = null
  if (!result.ok) {
    state.errorMessage = result.error
  } else {
    state.sourcePhotos = state.sourcePhotos.map((item) =>
      item.id === photo.id ? result.value.photo : item
    )
  }
  render(root)
}

function buildPhotoPickerButton(options: {
  label: string
  iconMarkup: string
  className: string
  capture?: 'environment' | 'user'
  onSelect: (file: File) => void
}): HTMLLabelElement {
  const fileLabel = document.createElement('label')
  fileLabel.className = options.className

  const icon = createSvgIcon(options.iconMarkup, 'scan-icon-lg')

  const text = document.createElement('span')
  text.textContent = options.label

  const input = document.createElement('input')
  input.className = 'scan-file-input'
  input.type = 'file'
  input.accept = 'image/*'
  if (options.capture) {
    input.capture = options.capture
  }
  input.addEventListener('change', () => {
    const file = input.files?.[0]
    input.value = ''
    if (!file) {
      return
    }
    options.onSelect(file)
  })

  fileLabel.append(icon, text, input)
  return fileLabel
}

async function handlePhotoSelected(root: HTMLElement, file: File): Promise<void> {
  state.errorMessage = null
  state.step = 'checking'
  render(root)

  try {
    const loaded = await loadPhotoFromFile(file)
    releasePhoto()
    state.editingAssetId = null
    state.activeSourcePhoto = null
    state.photo = loaded
    state.photoRotationDirty = false
    state.cutoutRotationQuarterTurns = 0
    state.editingRawModified = false
    state.crop = { ...DEFAULT_CROP }
    state.cropped = null
    state.editHistory = []
    state.step = 'crop'
  } catch (error) {
    state.step = 'pick'
    state.errorMessage =
      error instanceof Error && error.message === 'FILE_TOO_LARGE'
        ? FR.scan.fileTooLarge
        : FR.scan.loadImageError
  }
  render(root)
}

function buildCropCard(root: HTMLElement): HTMLElement {
  const card = document.createElement('section')
  card.className = 'scan-card'

  const title = document.createElement('h2')
  title.className = 'scan-step-title'
  title.textContent = FR.scan.cropTitle

  const activeBanner = buildActiveSourceBanner()

  const hint = document.createElement('p')
  hint.className = 'scan-hint'
  hint.textContent = FR.scan.cropHint

  const stage = document.createElement('div')
  stage.className = 'scan-crop-stage'

  const img = document.createElement('img')
  img.className = 'scan-crop-image'
  img.alt = FR.scan.cropTitle
  if (state.photo) {
    img.src = state.photo.previewUrl
  }

  const cropBox = document.createElement('div')
  cropBox.className = 'scan-crop-box'
  cropBox.dataset.handle = 'move'

  const handles: CropHandle[] = ['nw', 'ne', 'sw', 'se']
  for (const handleName of handles) {
    const handle = document.createElement('div')
    handle.className = 'scan-crop-handle'
    handle.dataset.handle = handleName
    cropBox.append(handle)
  }

  const syncCropBox = (): void => {
    cropBox.style.left = `${String(state.crop.x * 100)}%`
    cropBox.style.top = `${String(state.crop.y * 100)}%`
    cropBox.style.width = `${String(state.crop.w * 100)}%`
    cropBox.style.height = `${String(state.crop.h * 100)}%`
  }
  syncCropBox()
  bindCropInteractions(stage, cropBox, syncCropBox)

  stage.append(img, cropBox)

  const rotateRow = document.createElement('div')
  rotateRow.className = 'scan-rotate-row'

  const rotateLeftBtn = document.createElement('button')
  rotateLeftBtn.className = 'scan-btn scan-btn-secondary scan-btn-compact'
  rotateLeftBtn.type = 'button'
  rotateLeftBtn.disabled = state.savingRotation
  rotateLeftBtn.title = FR.scan.rotateLeftLabel
  rotateLeftBtn.textContent = FR.scan.rotateLeft
  rotateLeftBtn.addEventListener('click', () => {
    runAsync(handleRotateLoadedPhoto(root, 'ccw'))
  })

  const rotateRightBtn = document.createElement('button')
  rotateRightBtn.className = 'scan-btn scan-btn-secondary scan-btn-compact'
  rotateRightBtn.type = 'button'
  rotateRightBtn.disabled = state.savingRotation
  rotateRightBtn.title = FR.scan.rotateRightLabel
  rotateRightBtn.textContent = FR.scan.rotateRight
  rotateRightBtn.addEventListener('click', () => {
    runAsync(handleRotateLoadedPhoto(root, 'cw'))
  })

  rotateRow.append(rotateLeftBtn, rotateRightBtn)

  if (state.activeSourcePhoto) {
    const saveRotBtn = document.createElement('button')
    saveRotBtn.className = state.photoRotationDirty
      ? 'scan-btn scan-btn-success scan-btn-compact'
      : 'scan-btn scan-btn-secondary scan-btn-compact'
    saveRotBtn.type = 'button'
    saveRotBtn.disabled = !state.photoRotationDirty || state.savingRotation
    saveRotBtn.textContent = state.savingRotation ? FR.scan.rotateSaving : FR.scan.rotateSaveButton
    saveRotBtn.addEventListener('click', () => {
      runAsync(handleSaveActiveSourcePhotoRotation(root))
    })
    rotateRow.append(saveRotBtn)
  }

  const applyBtn = document.createElement('button')
  applyBtn.className = 'scan-btn scan-btn-primary'
  applyBtn.type = 'button'
  applyBtn.disabled = state.savingRotation
  applyBtn.textContent = FR.scan.applyCrop
  applyBtn.addEventListener('click', () => {
    if (!state.photo) {
      return
    }
    try {
      state.cropped = extractCroppedBuffer(state.photo, state.crop)
      state.cutoutRotationQuarterTurns = 0
      state.editHistory = []
      if (!state.editingAssetId) {
        prepareFreshCutoutDefaults()
      }
      state.statusToast = null
      state.errorMessage = null
      state.step = 'cutout'
    } catch {
      state.errorMessage = FR.scan.loadImageError
    }
    render(root)
  })

  const secondaryRow = document.createElement('div')
  secondaryRow.className = 'scan-actions'

  const resetBtn = document.createElement('button')
  resetBtn.className = 'scan-btn scan-btn-secondary'
  resetBtn.type = 'button'
  resetBtn.textContent = FR.scan.resetCrop
  resetBtn.addEventListener('click', () => {
    state.crop = state.editingAssetId ? { ...FULL_CROP } : { ...DEFAULT_CROP }
    syncCropBox()
  })

  const changeBtn = document.createElement('button')
  changeBtn.className = 'scan-btn scan-btn-secondary'
  changeBtn.type = 'button'
  changeBtn.textContent = state.activeSourcePhoto ? FR.scan.backToSheets : FR.scan.changePhoto
  changeBtn.addEventListener('click', () => {
    if (state.activeSourcePhoto) {
      returnToSheetsStep(root)
    } else {
      resetScannerState()
      render(root)
    }
  })

  secondaryRow.append(resetBtn, changeBtn)
  if (activeBanner) {
    card.append(title, activeBanner, hint, stage, rotateRow, applyBtn, secondaryRow)
  } else {
    card.append(title, hint, stage, rotateRow, applyBtn, secondaryRow)
  }
  return card
}

async function handleRotateLoadedPhoto(
  root: HTMLElement,
  direction: RotationDirection
): Promise<void> {
  if (!state.photo || state.savingRotation) return
  state.errorMessage = null
  state.statusToast = null
  const previous = state.photo
  try {
    const rotated = await rotateLoadedPhoto(previous, direction)
    previous.cleanup()
    state.photo = rotated
    state.crop = rotateNormalizedCrop(state.crop, direction)
    if (state.activeSourcePhoto) {
      state.photoRotationDirty = true
    }
    if (state.editingAssetId) {
      state.editingRawModified = true
    }
  } catch {
    state.errorMessage = FR.scan.rotateError
  }
  render(root)
}

async function handleSaveActiveSourcePhotoRotation(root: HTMLElement): Promise<void> {
  if (!state.photo || !state.activeSourcePhoto || state.savingRotation) return
  state.savingRotation = true
  state.errorMessage = null
  state.statusToast = null
  render(root)

  try {
    const exported = await exportRawCropBlob(state.photo, FULL_CROP)
    const result = await replaceSourcePhotoImage(state.activeSourcePhoto.id, {
      blob: exported.blob,
      fileName: `sheet.${exported.extension}`,
      heightPx: state.photo.height,
      widthPx: state.photo.width
    })
    if (!result.ok) {
      state.errorMessage = result.error
    } else {
      state.activeSourcePhoto = result.value.photo
      state.sourcePhotos = state.sourcePhotos.map((item) =>
        item.id === result.value.photo.id ? result.value.photo : item
      )
      state.photoRotationDirty = false
      releaseSavedPreview()
      state.statusToast = FR.scan.rotateSavedToast
    }
  } catch {
    state.errorMessage = FR.scan.rotateError
  } finally {
    state.savingRotation = false
  }
  render(root)
}

function bindCropInteractions(
  stage: HTMLElement,
  cropBox: HTMLElement,
  syncCropBox: () => void
): void {
  let activeHandle: CropHandle | null = null
  let startPointerX = 0
  let startPointerY = 0
  let startCrop: NormalizedCrop = { ...state.crop }

  cropBox.addEventListener('pointerdown', (event) => {
    const target = event.target instanceof HTMLElement ? event.target : null
    const handleAttr = target?.dataset.handle
    if (!isCropHandle(handleAttr)) {
      return
    }
    event.preventDefault()
    activeHandle = handleAttr
    startPointerX = event.clientX
    startPointerY = event.clientY
    startCrop = { ...state.crop }
    cropBox.setPointerCapture(event.pointerId)
  })

  cropBox.addEventListener('pointermove', (event) => {
    if (!activeHandle) {
      return
    }
    const rect = stage.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) {
      return
    }
    const dx = (event.clientX - startPointerX) / rect.width
    const dy = (event.clientY - startPointerY) / rect.height
    state.crop = computeDraggedCrop(startCrop, activeHandle, dx, dy)
    syncCropBox()
  })

  const endDrag = (): void => {
    activeHandle = null
  }
  cropBox.addEventListener('pointerup', endDrag)
  cropBox.addEventListener('pointercancel', endDrag)
}

function computeDraggedCrop(
  start: NormalizedCrop,
  handle: CropHandle,
  dx: number,
  dy: number
): NormalizedCrop {
  if (handle === 'move') {
    return {
      h: start.h,
      w: start.w,
      x: clamp(start.x + dx, 0, 1 - start.w),
      y: clamp(start.y + dy, 0, 1 - start.h)
    }
  }

  let left = start.x
  let right = start.x + start.w
  let top = start.y
  let bottom = start.y + start.h

  if (handle === 'nw' || handle === 'sw') {
    left = clamp(start.x + dx, 0, right - MIN_CROP_SIZE)
  }
  if (handle === 'ne' || handle === 'se') {
    right = clamp(start.x + start.w + dx, left + MIN_CROP_SIZE, 1)
  }
  if (handle === 'nw' || handle === 'ne') {
    top = clamp(start.y + dy, 0, bottom - MIN_CROP_SIZE)
  }
  if (handle === 'sw' || handle === 'se') {
    bottom = clamp(start.y + start.h + dy, top + MIN_CROP_SIZE, 1)
  }

  return { h: bottom - top, w: right - left, x: left, y: top }
}

function buildCutoutCard(root: HTMLElement): HTMLElement {
  const card = document.createElement('section')
  card.className = 'scan-card'

  const title = document.createElement('h2')
  title.className = 'scan-step-title'
  title.textContent = FR.scan.cutoutTitle

  const previewWrap = document.createElement('div')
  previewWrap.className = 'scan-preview-wrap'

  const canvasStage = document.createElement('div')
  canvasStage.className = 'scan-canvas-stage'

  const canvas = document.createElement('canvas')
  canvas.className = 'scan-preview-canvas is-interactive'
  canvas.setAttribute('aria-label', FR.scan.previewAlt)

  const brushCursor = document.createElement('div')
  brushCursor.className = 'scan-brush-cursor'
  brushCursor.hidden = true

  canvasStage.append(canvas, brushCursor)
  previewWrap.append(canvasStage)

  // Cache the border flood-fill result per tolerance so finger painting stays smooth at 60fps.
  let cachedTolerance = -1
  let cachedBaseCutout: Uint8ClampedArray | null = null
  let currentEditedRgba: Uint8ClampedArray | null = null

  const getBaseCutout = (): Uint8ClampedArray | null => {
    const cropped = state.cropped
    if (!cropped) return null
    if (!cachedBaseCutout || cachedTolerance !== state.tolerance) {
      cachedBaseCutout = removePaperBackground(
        cropped.rgba,
        cropped.width,
        cropped.height,
        state.tolerance
      )
      cachedTolerance = state.tolerance
    }
    return cachedBaseCutout
  }

  const renderPreview = (skipStickerBorder = false): void => {
    const cropped = state.cropped
    const base = getBaseCutout()
    if (!cropped || !base) return

    const edited = applyCutoutEdits(
      base,
      cropped.rgba,
      cropped.width,
      cropped.height,
      state.editHistory
    )
    currentEditedRgba = edited

    const displayed =
      !skipStickerBorder && state.stickerEdgeEnabled
        ? applyStickerBorder(edited, cropped.width, cropped.height, STICKER_BORDER_PX_DEFAULT)
        : edited
    paintRgbaToCanvas(canvas, displayed, cropped.width, cropped.height)
  }

  const syncHistoryButtons = (): void => {
    const hasEdits = state.editHistory.length > 0
    undoBtn.disabled = !hasEdits
    clearEditsBtn.disabled = !hasEdits
  }

  // Interactive finger tools: magic-erase (tap), paint-out / paint-in / color-pen (drag strokes).
  let activeStroke: Extract<CutoutEdit, { points: StrokePoint[] }> | null = null
  let liveStrokeRgba: Uint8ClampedArray | null = null
  let activePointerId: number | null = null
  let lastPointerClient: { x: number; y: number } | null = null

  const getCanvasPoint = (event: PointerEvent): StrokePoint | null => {
    const cropped = state.cropped
    if (!cropped) return null
    const rect = canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    return {
      x: ((event.clientX - rect.left) / rect.width) * cropped.width,
      y: ((event.clientY - rect.top) / rect.height) * cropped.height
    }
  }

  const getScaledBrushRadiusPx = (): number => {
    const cropped = state.cropped
    const baseRadius = BRUSH_RADII_PX[state.brushSize]
    if (!cropped) return baseRadius
    // Scale radius gently relative to a 512px reference so brush feels consistent across crops.
    const refScale = Math.max(cropped.width, cropped.height) / 512
    return Math.max(3, Math.round(baseRadius * refScale))
  }

  const hideBrushCursor = (): void => {
    brushCursor.hidden = true
    canvas.classList.remove('has-brush-cursor')
  }

  const syncBrushCursor = (clientX?: number, clientY?: number): void => {
    if (clientX !== undefined && clientY !== undefined) {
      lastPointerClient = { x: clientX, y: clientY }
    }
    const cropped = state.cropped
    if (state.activeTool === 'magic-erase' || !cropped || !lastPointerClient) {
      hideBrushCursor()
      return
    }
    const rect = canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) {
      hideBrushCursor()
      return
    }
    const relX = lastPointerClient.x - rect.left
    const relY = lastPointerClient.y - rect.top
    if (relX < 0 || relY < 0 || relX > rect.width || relY > rect.height) {
      if (!activeStroke) {
        hideBrushCursor()
        return
      }
    }
    const scaleX = rect.width / cropped.width
    const diameterPx = Math.max(6, getScaledBrushRadiusPx() * 2 * scaleX)
    brushCursor.style.left = `${String(relX)}px`
    brushCursor.style.top = `${String(relY)}px`
    brushCursor.style.width = `${String(diameterPx)}px`
    brushCursor.style.height = `${String(diameterPx)}px`
    if (state.activeTool === 'color-pen') {
      const swatch = PEN_COLOR_SWATCHES.find((item) => item.key === state.penColor)
      brushCursor.style.borderColor = swatch?.hex ?? '#2b292d'
    } else if (state.activeTool === 'paint-out') {
      brushCursor.style.borderColor = '#df3b2c'
    } else {
      brushCursor.style.borderColor = '#4fa444'
    }
    brushCursor.hidden = false
    canvas.classList.add('has-brush-cursor')
  }

  canvas.addEventListener('pointerdown', (event) => {
    const cropped = state.cropped
    const point = getCanvasPoint(event)
    if (!cropped || !point) return

    event.preventDefault()
    if (event.pointerType === 'touch') {
      lastPointerClient = null
      hideBrushCursor()
    } else {
      syncBrushCursor(event.clientX, event.clientY)
    }

    if (state.activeTool === 'magic-erase') {
      state.editHistory.push({
        kind: 'magic-erase',
        tolerance: state.tolerance,
        x: point.x,
        y: point.y
      })
      syncHistoryButtons()
      renderPreview()
      return
    }

    const radiusPx = getScaledBrushRadiusPx()
    const nextStroke: Extract<CutoutEdit, { points: StrokePoint[] }> =
      state.activeTool === 'color-pen'
        ? {
            color: getSelectedPenRgb(),
            kind: 'color-pen',
            points: [point],
            radiusPx
          }
        : {
            kind: state.activeTool,
            points: [point],
            radiusPx
          }

    activeStroke = nextStroke
    activePointerId = event.pointerId
    canvas.setPointerCapture(event.pointerId)

    const baseBuffer = currentEditedRgba ?? getBaseCutout()
    if (!baseBuffer) return
    liveStrokeRgba = new Uint8ClampedArray(baseBuffer)
    applyBrushStrokeInPlace(liveStrokeRgba, cropped.rgba, cropped.width, cropped.height, nextStroke)
    paintRgbaToCanvas(canvas, liveStrokeRgba, cropped.width, cropped.height)
  })

  canvas.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch') {
      lastPointerClient = null
      hideBrushCursor()
    } else {
      syncBrushCursor(event.clientX, event.clientY)
    }
    if (!activeStroke || !liveStrokeRgba || activePointerId !== event.pointerId) return
    const cropped = state.cropped
    const point = getCanvasPoint(event)
    if (!cropped || !point) return

    event.preventDefault()
    const prev = activeStroke.points[activeStroke.points.length - 1]
    if (prev && Math.hypot(point.x - prev.x, point.y - prev.y) < 1.5) {
      return
    }
    activeStroke.points.push(point)

    const segmentEdit: Extract<CutoutEdit, { points: StrokePoint[] }> =
      activeStroke.kind === 'color-pen'
        ? {
            color: activeStroke.color,
            kind: 'color-pen',
            points: prev ? [prev, point] : [point],
            radiusPx: activeStroke.radiusPx
          }
        : {
            kind: activeStroke.kind,
            points: prev ? [prev, point] : [point],
            radiusPx: activeStroke.radiusPx
          }

    applyBrushStrokeInPlace(
      liveStrokeRgba,
      cropped.rgba,
      cropped.width,
      cropped.height,
      segmentEdit
    )
    paintRgbaToCanvas(canvas, liveStrokeRgba, cropped.width, cropped.height)
  })

  const finishStroke = (event: PointerEvent): void => {
    if (!activeStroke || activePointerId !== event.pointerId) return
    state.editHistory.push(activeStroke)
    activeStroke = null
    liveStrokeRgba = null
    activePointerId = null
    syncHistoryButtons()
    renderPreview()
  }

  canvas.addEventListener('pointerup', finishStroke)
  canvas.addEventListener('pointercancel', finishStroke)
  canvas.addEventListener('pointerleave', () => {
    lastPointerClient = null
    if (!activeStroke) {
      hideBrushCursor()
    }
  })

  // Finger tools bar
  const toolsField = document.createElement('div')
  toolsField.className = 'scan-field'

  const toolsLabel = document.createElement('span')
  toolsLabel.className = 'scan-label'
  toolsLabel.textContent = FR.scan.toolsLabel

  const toolsRow = document.createElement('div')
  toolsRow.className = 'scan-tools-bar'

  const toolHintEl = document.createElement('p')
  toolHintEl.className = 'scan-hint'

  const brushOptionsWrap = document.createElement('div')
  brushOptionsWrap.className = 'scan-brush-options'

  const colorOptionsWrap = document.createElement('div')
  colorOptionsWrap.className = 'scan-color-options'

  const toolButtons = new Map<CutoutTool, HTMLButtonElement>()
  const syncToolUi = (): void => {
    for (const item of TOOL_ITEMS) {
      const btn = toolButtons.get(item.id)
      btn?.setAttribute('aria-pressed', String(state.activeTool === item.id))
      if (state.activeTool === item.id) {
        toolHintEl.textContent = item.hint
      }
    }
    brushOptionsWrap.hidden = state.activeTool === 'magic-erase'
    colorOptionsWrap.hidden = state.activeTool !== 'color-pen'
    syncBrushCursor()
  }

  for (const item of TOOL_ITEMS) {
    const btn = document.createElement('button')
    btn.className = 'scan-tool-btn'
    btn.type = 'button'
    btn.setAttribute('aria-pressed', String(state.activeTool === item.id))

    const icon = createSvgIcon(item.icon, 'scan-tool-icon')
    const labelSpan = document.createElement('span')
    labelSpan.textContent = item.label
    btn.append(icon, labelSpan)

    btn.addEventListener('click', () => {
      state.activeTool = item.id
      syncToolUi()
    })
    toolButtons.set(item.id, btn)
    toolsRow.append(btn)
  }

  // Brush sizes (Petit / Moyen / Gros)
  const brushSizeLabel = document.createElement('span')
  brushSizeLabel.className = 'scan-sub-label'
  brushSizeLabel.textContent = FR.scan.brushSizeLabel

  const brushSizeRow = document.createElement('div')
  brushSizeRow.className = 'scan-size-row'
  const sizeEntries: readonly { key: BrushSizeKey; label: string; dotPx: number }[] = [
    { dotPx: 8, key: 'small', label: FR.scan.brushSizeSmall },
    { dotPx: 14, key: 'medium', label: FR.scan.brushSizeMedium },
    { dotPx: 20, key: 'large', label: FR.scan.brushSizeLarge }
  ]
  const sizeButtons = new Map<BrushSizeKey, HTMLButtonElement>()
  for (const entry of sizeEntries) {
    const btn = document.createElement('button')
    btn.className = 'scan-pill-btn'
    btn.type = 'button'
    btn.setAttribute('aria-pressed', String(state.brushSize === entry.key))

    const dot = document.createElement('span')
    dot.className = 'scan-size-dot'
    dot.style.width = `${String(entry.dotPx)}px`
    dot.style.height = `${String(entry.dotPx)}px`

    const txt = document.createElement('span')
    txt.textContent = entry.label
    btn.append(dot, txt)

    btn.addEventListener('click', () => {
      state.brushSize = entry.key
      for (const [k, b] of sizeButtons) {
        b.setAttribute('aria-pressed', String(k === state.brushSize))
      }
      syncBrushCursor()
    })
    sizeButtons.set(entry.key, btn)
    brushSizeRow.append(btn)
  }
  brushOptionsWrap.append(brushSizeLabel, brushSizeRow)

  // Color swatches for Stylo
  const penColorLabel = document.createElement('span')
  penColorLabel.className = 'scan-sub-label'
  penColorLabel.textContent = FR.scan.penColorLabel

  const swatchRow = document.createElement('div')
  swatchRow.className = 'scan-swatch-row'
  const swatchButtons = new Map<PenColorKey, HTMLButtonElement>()
  for (const swatch of PEN_COLOR_SWATCHES) {
    const btn = document.createElement('button')
    btn.className = 'scan-swatch-btn'
    btn.type = 'button'
    btn.style.backgroundColor = swatch.hex
    btn.title = FR.scan.penColors[swatch.key]
    btn.setAttribute('aria-label', FR.scan.penColors[swatch.key])
    btn.setAttribute('aria-pressed', String(state.penColor === swatch.key))
    btn.addEventListener('click', () => {
      state.penColor = swatch.key
      for (const [k, b] of swatchButtons) {
        b.setAttribute('aria-pressed', String(k === state.penColor))
      }
      syncBrushCursor()
    })
    swatchButtons.set(swatch.key, btn)
    swatchRow.append(btn)
  }
  colorOptionsWrap.append(penColorLabel, swatchRow)

  // Undo + Clear edits row
  const historyRow = document.createElement('div')
  historyRow.className = 'scan-actions'

  const undoBtn = document.createElement('button')
  undoBtn.className = 'scan-btn scan-btn-secondary'
  undoBtn.type = 'button'
  undoBtn.textContent = FR.scan.undoErase
  undoBtn.addEventListener('click', () => {
    state.editHistory.pop()
    syncHistoryButtons()
    renderPreview()
  })

  const clearEditsBtn = document.createElement('button')
  clearEditsBtn.className = 'scan-btn scan-btn-secondary'
  clearEditsBtn.type = 'button'
  clearEditsBtn.textContent = FR.scan.clearEdits
  clearEditsBtn.addEventListener('click', () => {
    state.editHistory = []
    syncHistoryButtons()
    renderPreview()
  })

  historyRow.append(undoBtn, clearEditsBtn)
  syncToolUi()
  syncHistoryButtons()
  toolsField.append(
    toolsLabel,
    toolsRow,
    toolHintEl,
    brushOptionsWrap,
    colorOptionsWrap,
    historyRow
  )

  // Tolerance slider
  const toleranceField = document.createElement('div')
  toleranceField.className = 'scan-field'

  const toleranceLabel = document.createElement('label')
  toleranceLabel.className = 'scan-label'
  toleranceLabel.htmlFor = 'scan-tolerance'
  toleranceLabel.textContent = FR.scan.toleranceLabel

  const rangeRow = document.createElement('div')
  rangeRow.className = 'scan-range-row'

  const slider = document.createElement('input')
  slider.id = 'scan-tolerance'
  slider.className = 'scan-range'
  slider.type = 'range'
  slider.min = String(TOLERANCE_MIN)
  slider.max = String(TOLERANCE_MAX)
  slider.value = String(state.tolerance)

  const valueBadge = document.createElement('span')
  valueBadge.className = 'scan-range-value'
  valueBadge.textContent = String(state.tolerance)

  slider.addEventListener('input', () => {
    state.tolerance = Number(slider.value)
    valueBadge.textContent = slider.value
    renderPreview()
  })

  rangeRow.append(slider, valueBadge)
  toleranceField.append(toleranceLabel, rangeRow)

  // Sticker border toggle
  const stickerCard = document.createElement('div')
  stickerCard.className = 'scan-tool-card'

  const stickerToggle = document.createElement('button')
  stickerToggle.className = 'scan-btn scan-btn-toggle'
  stickerToggle.type = 'button'
  stickerToggle.setAttribute('aria-pressed', String(state.stickerEdgeEnabled))
  stickerToggle.textContent = FR.scan.stickerEdgeToggle
  stickerToggle.addEventListener('click', () => {
    state.stickerEdgeEnabled = !state.stickerEdgeEnabled
    stickerToggle.setAttribute('aria-pressed', String(state.stickerEdgeEnabled))
    renderPreview()
  })

  const stickerHint = document.createElement('p')
  stickerHint.className = 'scan-hint'
  stickerHint.textContent = FR.scan.stickerEdgeHint
  stickerCard.append(stickerToggle, stickerHint)

  // Category selector (regular categories only; Story specials are locked from their /admin cards).
  const categoryField = document.createElement('div')
  categoryField.className = 'scan-field'

  const animalOptionsWrap = document.createElement('div')
  animalOptionsWrap.className = 'scan-field'
  const decorOptionsWrap = document.createElement('div')
  decorOptionsWrap.className = 'scan-field'
  const enemyOptionsWrap = document.createElement('div')
  enemyOptionsWrap.className = 'scan-field'
  const foodOptionsWrap = document.createElement('div')
  foodOptionsWrap.className = 'scan-field'
  const weaponOptionsWrap = document.createElement('div')
  weaponOptionsWrap.className = 'scan-field'

  const syncCategorySubOptions = (): void => {
    animalOptionsWrap.hidden = state.category !== 'animal'
    decorOptionsWrap.hidden = state.category !== 'decor'
    enemyOptionsWrap.hidden = state.category !== 'enemy'
    foodOptionsWrap.hidden = state.category !== 'food'
    weaponOptionsWrap.hidden = state.category !== 'weapon'
  }

  // Name input (declared early so category/weapon switches can refresh auto-generated names).
  const nameField = document.createElement('div')
  nameField.className = 'scan-field'

  const nameLabel = document.createElement('label')
  nameLabel.className = 'scan-label'
  nameLabel.htmlFor = 'scan-asset-name'
  nameLabel.textContent = FR.scan.nameLabel

  const nameRow = document.createElement('div')
  nameRow.className = 'scan-name-row'

  const nameInput = document.createElement('input')
  nameInput.id = 'scan-asset-name'
  nameInput.className = 'scan-input'
  nameInput.type = 'text'
  nameInput.maxLength = 60
  nameInput.placeholder = FR.scan.namePlaceholder
  if (!state.assetName.trim()) {
    state.assetName = generateAutoName()
  }
  nameInput.value = state.assetName
  nameInput.addEventListener('input', () => {
    state.assetName = nameInput.value
    state.nameIsCustom = nameInput.value.trim().length > 0
  })

  const refreshAutoNameIfNeeded = (force = false): void => {
    if (!force && state.nameIsCustom) return
    state.assetName = generateAutoName(force ? state.assetName : undefined)
    state.nameIsCustom = false
    nameInput.value = state.assetName
  }

  const rerollNameBtn = document.createElement('button')
  rerollNameBtn.className = 'scan-btn scan-btn-secondary scan-reroll-btn'
  rerollNameBtn.type = 'button'
  rerollNameBtn.title = FR.scan.rerollName
  rerollNameBtn.textContent = `🎲 ${FR.scan.rerollName}`
  rerollNameBtn.addEventListener('click', () => {
    refreshAutoNameIfNeeded(true)
  })
  nameRow.append(nameInput, rerollNameBtn)
  nameField.append(nameLabel, nameRow)

  if (state.lockedStoryRole) {
    const lockedBanner = buildLockedStoryBanner()
    if (lockedBanner) {
      categoryField.append(lockedBanner)
    }
  } else {
    const categoryLabel = document.createElement('span')
    categoryLabel.className = 'scan-label'
    categoryLabel.textContent = FR.scan.categoryLabel

    const categoryGrid = document.createElement('div')
    categoryGrid.className = 'scan-category-grid'

    const categoryButtons = new Map<AssetCategory, HTMLButtonElement>()
    for (const cat of REGULAR_SCAN_CATEGORIES) {
      const btn = document.createElement('button')
      btn.className = 'scan-cat-btn'
      btn.type = 'button'
      btn.setAttribute('aria-pressed', String(state.category === cat))

      const icon = createSvgIcon(CATEGORY_ICON_PATHS[cat], 'scan-cat-icon')
      const labelText = document.createElement('span')
      labelText.textContent = FR.labels.category[cat]
      btn.append(icon, labelText)

      btn.addEventListener('click', () => {
        state.category = cat
        for (const [key, catBtn] of categoryButtons) {
          catBtn.setAttribute('aria-pressed', String(key === state.category))
        }
        syncCategorySubOptions()
        refreshAutoNameIfNeeded(false)
      })
      categoryButtons.set(cat, btn)
      categoryGrid.append(btn)
    }
    categoryField.append(categoryLabel, categoryGrid)
  }

  // Enemy HP selector + mechanic toggles (only shown for enemy).
  const enemyHpLabel = document.createElement('span')
  enemyHpLabel.className = 'scan-label'
  enemyHpLabel.textContent = FR.scan.enemyHpLabel
  const enemyHpRow = document.createElement('div')
  enemyHpRow.className = 'scan-hp-row'
  const enemyHpButtons = new Map<number, HTMLButtonElement>()
  for (const hp of ENEMY_HP_CHOICES) {
    const btn = document.createElement('button')
    btn.className = 'scan-pill-btn'
    btn.type = 'button'
    btn.textContent = String(hp)
    btn.setAttribute('aria-pressed', String(state.enemyHp === hp))
    btn.addEventListener('click', () => {
      state.enemyHp = hp
      for (const [val, b] of enemyHpButtons) {
        b.setAttribute('aria-pressed', String(val === state.enemyHp))
      }
    })
    enemyHpButtons.set(hp, btn)
    enemyHpRow.append(btn)
  }

  const enemyBlobRow = document.createElement('label')
  enemyBlobRow.className = 'scan-checkbox-row'
  const enemyBlobInput = document.createElement('input')
  enemyBlobInput.type = 'checkbox'
  enemyBlobInput.checked = state.enemyBlob
  enemyBlobInput.addEventListener('change', () => {
    state.enemyBlob = enemyBlobInput.checked
  })
  const enemyBlobText = document.createElement('span')
  enemyBlobText.textContent = FR.scan.enemyBlobLabel
  enemyBlobRow.append(enemyBlobInput, enemyBlobText)

  const enemyExplodesRow = document.createElement('label')
  enemyExplodesRow.className = 'scan-checkbox-row'
  const enemyExplodesInput = document.createElement('input')
  enemyExplodesInput.type = 'checkbox'
  enemyExplodesInput.checked = state.enemyExplodes
  enemyExplodesInput.addEventListener('change', () => {
    state.enemyExplodes = enemyExplodesInput.checked
  })
  const enemyExplodesText = document.createElement('span')
  enemyExplodesText.textContent = FR.scan.enemyExplodesLabel
  enemyExplodesRow.append(enemyExplodesInput, enemyExplodesText)

  const enemyTallRow = document.createElement('label')
  enemyTallRow.className = 'scan-checkbox-row'
  const enemyTallInput = document.createElement('input')
  enemyTallInput.type = 'checkbox'
  enemyTallInput.checked = state.enemyTall
  enemyTallInput.addEventListener('change', () => {
    state.enemyTall = enemyTallInput.checked
  })
  const enemyTallText = document.createElement('span')
  enemyTallText.textContent = FR.scan.enemyTallLabel
  enemyTallRow.append(enemyTallInput, enemyTallText)

  enemyOptionsWrap.append(enemyHpLabel, enemyHpRow, enemyBlobRow, enemyExplodesRow, enemyTallRow)

  const animalClusterRow = document.createElement('label')
  animalClusterRow.className = 'scan-checkbox-row'
  const animalClusterInput = document.createElement('input')
  animalClusterInput.type = 'checkbox'
  animalClusterInput.checked = state.animalCluster
  animalClusterInput.addEventListener('change', () => {
    state.animalCluster = animalClusterInput.checked
  })
  const animalClusterText = document.createElement('span')
  animalClusterText.textContent = FR.scan.animalClusterLabel
  animalClusterRow.append(animalClusterInput, animalClusterText)
  animalOptionsWrap.append(animalClusterRow)

  // Food effect selector (pre-picked at random on each new addition, still selectable).
  const foodEffectLabel = document.createElement('span')
  foodEffectLabel.className = 'scan-label'
  foodEffectLabel.textContent = FR.scan.foodEffectLabel
  const foodEffectGrid = document.createElement('div')
  foodEffectGrid.className = 'scan-category-grid'
  const foodEffectButtons = new Map<FoodEffect, HTMLButtonElement>()
  for (const effect of FOOD_EFFECTS) {
    const btn = document.createElement('button')
    btn.className = 'scan-pill-btn'
    btn.type = 'button'
    btn.textContent = FR.labels.foodEffect[effect]
    btn.setAttribute('aria-pressed', String(state.foodEffect === effect))
    btn.addEventListener('click', () => {
      state.foodEffect = effect
      for (const [eff, b] of foodEffectButtons) {
        b.setAttribute('aria-pressed', String(eff === state.foodEffect))
      }
    })
    foodEffectButtons.set(effect, btn)
    foodEffectGrid.append(btn)
  }
  foodOptionsWrap.append(foodEffectLabel, foodEffectGrid)

  // Weapon kind selector (blunt / shooting / throwable) + ammo picker for shooting weapons
  const weaponKindLabel = document.createElement('span')
  weaponKindLabel.className = 'scan-label'
  weaponKindLabel.textContent = FR.scan.weaponKindLabel

  const weaponKindRow = document.createElement('div')
  weaponKindRow.className = 'scan-size-row'
  const weaponKindButtons = new Map<WeaponKind, HTMLButtonElement>()

  const ammoField = document.createElement('label')
  ammoField.className = 'scan-field'
  const ammoLabel = document.createElement('span')
  ammoLabel.className = 'scan-sub-label'
  ammoLabel.textContent = FR.scan.weaponAmmoLabel
  const ammoSelect = document.createElement('select')
  ammoSelect.className = 'scan-input'
  const ammoAutoOpt = document.createElement('option')
  ammoAutoOpt.value = ''
  ammoAutoOpt.textContent = FR.scan.weaponAmmoAuto
  ammoSelect.append(ammoAutoOpt)
  for (const throwable of state.throwableAssets) {
    const opt = document.createElement('option')
    opt.value = throwable.id
    opt.textContent = throwable.name
    if (state.ammoAssetId === throwable.id) {
      opt.selected = true
    }
    ammoSelect.append(opt)
  }
  ammoSelect.addEventListener('change', () => {
    state.ammoAssetId = ammoSelect.value.trim() || null
  })
  ammoField.append(ammoLabel, ammoSelect)

  const syncAmmoVisibility = (): void => {
    ammoField.hidden = state.weaponKind !== 'shooting'
  }

  for (const kind of WEAPON_KINDS) {
    const btn = document.createElement('button')
    btn.className = 'scan-pill-btn'
    btn.type = 'button'
    btn.textContent = FR.labels.weaponKind[kind]
    btn.setAttribute('aria-pressed', String(state.weaponKind === kind))
    btn.addEventListener('click', () => {
      state.weaponKind = kind
      for (const [k, b] of weaponKindButtons) {
        b.setAttribute('aria-pressed', String(k === state.weaponKind))
      }
      syncAmmoVisibility()
      refreshAutoNameIfNeeded(false)
    })
    weaponKindButtons.set(kind, btn)
    weaponKindRow.append(btn)
  }
  syncAmmoVisibility()
  weaponOptionsWrap.append(weaponKindLabel, weaponKindRow, ammoField)

  // Decor optional hints: solid obstacle + scale hint (small/medium/large) + amount hint (unique/few/lots)
  const decorSolidRow = document.createElement('label')
  decorSolidRow.className = 'scan-checkbox-row'
  const decorSolidInput = document.createElement('input')
  decorSolidInput.type = 'checkbox'
  decorSolidInput.checked = state.decorSolid
  decorSolidInput.addEventListener('change', () => {
    state.decorSolid = decorSolidInput.checked
  })
  const decorSolidText = document.createElement('span')
  decorSolidText.textContent = FR.scan.decorSolidLabel
  decorSolidRow.append(decorSolidInput, decorSolidText)

  const decorWideRow = document.createElement('label')
  decorWideRow.className = 'scan-checkbox-row'
  const decorWideInput = document.createElement('input')
  decorWideInput.type = 'checkbox'
  decorWideInput.checked = state.decorWide
  decorWideInput.addEventListener('change', () => {
    state.decorWide = decorWideInput.checked
  })
  const decorWideText = document.createElement('span')
  decorWideText.textContent = FR.scan.decorWideLabel
  decorWideRow.append(decorWideInput, decorWideText)

  const decorClusterRow = document.createElement('label')
  decorClusterRow.className = 'scan-checkbox-row'
  const decorClusterInput = document.createElement('input')
  decorClusterInput.type = 'checkbox'
  decorClusterInput.checked = state.decorCluster
  decorClusterInput.addEventListener('change', () => {
    state.decorCluster = decorClusterInput.checked
  })
  const decorClusterText = document.createElement('span')
  decorClusterText.textContent = FR.scan.decorClusterLabel
  decorClusterRow.append(decorClusterInput, decorClusterText)

  const decorScaleLabel = document.createElement('span')
  decorScaleLabel.className = 'scan-sub-label'
  decorScaleLabel.textContent = FR.scan.decorScaleLabel
  const decorScaleRow = document.createElement('div')
  decorScaleRow.className = 'scan-hint-pills'
  const decorScaleChoices: readonly { value: DecorScaleHint | null; label: string }[] = [
    { label: FR.scan.decorHintAuto, value: null },
    ...DECOR_SCALE_HINTS.map((hint) => ({ label: FR.labels.decorScale[hint], value: hint }))
  ]
  const decorScaleButtons = new Map<DecorScaleHint | null, HTMLButtonElement>()
  for (const choice of decorScaleChoices) {
    const btn = document.createElement('button')
    btn.className = 'scan-pill-btn'
    btn.type = 'button'
    btn.textContent = choice.label
    btn.setAttribute('aria-pressed', String(state.decorScale === choice.value))
    btn.addEventListener('click', () => {
      state.decorScale = choice.value
      for (const [k, b] of decorScaleButtons) {
        b.setAttribute('aria-pressed', String(k === state.decorScale))
      }
    })
    decorScaleButtons.set(choice.value, btn)
    decorScaleRow.append(btn)
  }

  const decorAmountLabel = document.createElement('span')
  decorAmountLabel.className = 'scan-sub-label'
  decorAmountLabel.textContent = FR.scan.decorAmountLabel
  const decorAmountRow = document.createElement('div')
  decorAmountRow.className = 'scan-hint-pills'
  const decorAmountChoices: readonly { value: DecorAmountHint | null; label: string }[] = [
    { label: FR.scan.decorHintAuto, value: null },
    ...DECOR_AMOUNT_HINTS.map((hint) => ({ label: FR.labels.decorAmount[hint], value: hint }))
  ]
  const decorAmountButtons = new Map<DecorAmountHint | null, HTMLButtonElement>()
  for (const choice of decorAmountChoices) {
    const btn = document.createElement('button')
    btn.className = 'scan-pill-btn'
    btn.type = 'button'
    btn.textContent = choice.label
    btn.setAttribute('aria-pressed', String(state.decorAmount === choice.value))
    btn.addEventListener('click', () => {
      state.decorAmount = choice.value
      for (const [k, b] of decorAmountButtons) {
        b.setAttribute('aria-pressed', String(k === state.decorAmount))
      }
    })
    decorAmountButtons.set(choice.value, btn)
    decorAmountRow.append(btn)
  }

  decorOptionsWrap.append(
    decorSolidRow,
    decorWideRow,
    decorClusterRow,
    decorScaleLabel,
    decorScaleRow,
    decorAmountLabel,
    decorAmountRow
  )

  syncCategorySubOptions()

  categoryField.append(
    animalOptionsWrap,
    decorOptionsWrap,
    enemyOptionsWrap,
    foodOptionsWrap,
    weaponOptionsWrap
  )

  // Primary & QoL save actions
  const submitWrap = document.createElement('div')
  submitWrap.className = 'scan-submit-group'

  if (state.editingAssetId || state.lockedStoryRole) {
    const uploadBtn = document.createElement('button')
    uploadBtn.className = 'scan-btn scan-btn-success'
    uploadBtn.type = 'button'
    uploadBtn.disabled = state.uploading
    const label = state.editingAssetId ? FR.scan.updateButton : FR.scan.saveAndPick
    uploadBtn.textContent = state.uploading ? FR.scan.uploading : label
    uploadBtn.addEventListener('click', () => {
      if (state.uploading) return
      runAsync(handleUpload(root, 'success'))
    })
    submitWrap.append(uploadBtn)
  } else {
    const savePickBtn = document.createElement('button')
    savePickBtn.className = 'scan-btn scan-btn-success'
    savePickBtn.type = 'button'
    savePickBtn.disabled = state.uploading
    savePickBtn.textContent = state.uploading ? FR.scan.uploading : FR.scan.saveAndPick
    savePickBtn.addEventListener('click', () => {
      if (state.uploading) return
      runAsync(handleUpload(root, 'pick'))
    })

    const qolRow = document.createElement('div')
    qolRow.className = 'scan-actions'

    const saveSameBtn = document.createElement('button')
    saveSameBtn.className = 'scan-btn scan-btn-primary scan-btn-compact'
    saveSameBtn.type = 'button'
    saveSameBtn.disabled = state.uploading
    saveSameBtn.title = FR.scan.saveAndSamePhotoHint
    saveSameBtn.textContent = FR.scan.saveAndSamePhoto
    saveSameBtn.addEventListener('click', () => {
      if (state.uploading) return
      runAsync(handleUpload(root, 'same-photo'))
    })

    const saveNewBtn = document.createElement('button')
    saveNewBtn.className = 'scan-btn scan-btn-secondary scan-btn-compact'
    saveNewBtn.type = 'button'
    saveNewBtn.disabled = state.uploading
    saveNewBtn.title = FR.scan.saveAndAnotherPhotoHint
    saveNewBtn.textContent = FR.scan.saveAndAnotherPhoto
    saveNewBtn.addEventListener('click', () => {
      if (state.uploading) return
      runAsync(handleUpload(root, 'new-sheet'))
    })

    qolRow.append(saveSameBtn, saveNewBtn)
    submitWrap.append(savePickBtn, qolRow)
  }

  // Secondary navigation back to crop / photo picker
  const footerActions = document.createElement('div')
  footerActions.className = 'scan-actions'

  const editCropBtn = document.createElement('button')
  editCropBtn.className = 'scan-btn scan-btn-secondary scan-btn-compact'
  editCropBtn.type = 'button'
  editCropBtn.disabled = state.uploading
  editCropBtn.textContent = FR.scan.editCrop
  editCropBtn.addEventListener('click', () => {
    state.statusToast = null
    state.step = 'crop'
    render(root)
  })

  const changePhotoBtn = document.createElement('button')
  changePhotoBtn.className = 'scan-btn scan-btn-secondary scan-btn-compact'
  changePhotoBtn.type = 'button'
  changePhotoBtn.disabled = state.uploading
  changePhotoBtn.textContent = state.activeSourcePhoto ? FR.scan.backToSheets : FR.scan.changePhoto
  changePhotoBtn.addEventListener('click', () => {
    state.statusToast = null
    if (state.activeSourcePhoto) {
      returnToSheetsStep(root)
    } else {
      resetScannerState()
      render(root)
    }
  })

  footerActions.append(editCropBtn, changePhotoBtn)

  // Two-column desktop layout: image + cutout tools on the left, category + metadata + save on the right.
  card.classList.add('is-cutout-card')
  const layout = document.createElement('div')
  layout.className = 'scan-cutout-layout'

  const leftCol = document.createElement('div')
  leftCol.className = 'scan-cutout-col scan-cutout-left'

  const leftHead = document.createElement('div')
  leftHead.className = 'scan-cutout-head'
  leftHead.append(title)

  const cutoutRotateWrap = document.createElement('div')
  cutoutRotateWrap.className = 'scan-cutout-rotate'

  const rotateCutout = (direction: RotationDirection): void => {
    if (!state.cropped) return
    const prevW = state.cropped.width
    const prevH = state.cropped.height
    state.cropped = rotateCroppedBuffer(state.cropped, direction)
    state.editHistory = rotateCutoutEdits(state.editHistory, prevW, prevH, direction)
    state.cutoutRotationQuarterTurns =
      (state.cutoutRotationQuarterTurns + (direction === 'cw' ? 1 : 3)) % 4
    if (state.editingAssetId) {
      state.editingRawModified = true
    }
    cachedTolerance = -1
    cachedBaseCutout = null
    renderPreview()
  }

  const cutoutRotLeftBtn = document.createElement('button')
  cutoutRotLeftBtn.className = 'scan-btn scan-btn-secondary scan-btn-compact'
  cutoutRotLeftBtn.type = 'button'
  cutoutRotLeftBtn.disabled = state.uploading
  cutoutRotLeftBtn.title = FR.scan.rotateLeftLabel
  cutoutRotLeftBtn.textContent = FR.scan.rotateLeft
  cutoutRotLeftBtn.addEventListener('click', () => {
    rotateCutout('ccw')
  })

  const cutoutRotRightBtn = document.createElement('button')
  cutoutRotRightBtn.className = 'scan-btn scan-btn-secondary scan-btn-compact'
  cutoutRotRightBtn.type = 'button'
  cutoutRotRightBtn.disabled = state.uploading
  cutoutRotRightBtn.title = FR.scan.rotateRightLabel
  cutoutRotRightBtn.textContent = FR.scan.rotateRight
  cutoutRotRightBtn.addEventListener('click', () => {
    rotateCutout('cw')
  })

  cutoutRotateWrap.append(cutoutRotLeftBtn, cutoutRotRightBtn)
  leftHead.append(cutoutRotateWrap)

  const activeBanner = buildActiveSourceBanner()
  if (activeBanner) {
    leftHead.append(activeBanner)
  }

  const adjustRow = document.createElement('div')
  adjustRow.className = 'scan-adjust-row'
  adjustRow.append(toleranceField, stickerCard)

  leftCol.append(leftHead, previewWrap, adjustRow, toolsField)

  const rightCol = document.createElement('div')
  rightCol.className = 'scan-cutout-col scan-cutout-right'
  rightCol.append(categoryField, nameField, submitWrap, footerActions)

  layout.append(leftCol, rightCol)
  card.append(layout)
  renderPreview()
  return card
}

async function handleUpload(root: HTMLElement, afterAction: AfterUploadAction): Promise<void> {
  if (!state.photo || !state.cropped) {
    return
  }

  state.uploading = true
  state.errorMessage = null
  state.statusToast = null
  render(root)

  try {
    const sprite = await buildFinalSprite(
      state.cropped,
      {
        stickerBorderPx: state.stickerEdgeEnabled ? STICKER_BORDER_PX_DEFAULT : 0,
        tolerance: state.tolerance
      },
      state.editHistory
    )

    if (!sprite) {
      state.uploading = false
      state.errorMessage = FR.scan.uploadEmptyError
      render(root)
      return
    }

    const finalName = state.assetName.trim() || generateAutoName()
    const meta = buildUploadMeta()
    let response: Response

    if (state.editingAssetId) {
      const formData = new FormData()
      formData.append('sprite', sprite.blob, `sprite.${sprite.extension}`)
      if (state.editingRawModified) {
        const raw = await exportRawCropBlob(
          state.photo,
          state.crop,
          state.cutoutRotationQuarterTurns
        )
        formData.append('raw', raw.blob, `raw.${raw.extension}`)
      }
      formData.append('name', finalName)
      formData.append('category', state.category)
      formData.append('widthPx', String(sprite.widthPx))
      formData.append('heightPx', String(sprite.heightPx))
      formData.append('metaJson', JSON.stringify(meta))

      response = await fetch(
        `/api/admin/assets/${encodeURIComponent(state.editingAssetId)}/sprite`,
        {
          body: formData,
          method: 'PUT'
        }
      )
    } else {
      const raw = await exportRawCropBlob(state.photo, state.crop, state.cutoutRotationQuarterTurns)

      const formData = new FormData()
      formData.append('raw', raw.blob, `raw.${raw.extension}`)
      formData.append('sprite', sprite.blob, `sprite.${sprite.extension}`)
      formData.append('name', finalName)
      formData.append('category', state.category)
      formData.append('widthPx', String(sprite.widthPx))
      formData.append('heightPx', String(sprite.heightPx))
      formData.append('metaJson', JSON.stringify(meta))
      if (state.activeSourcePhoto) {
        formData.append('sourcePhotoId', state.activeSourcePhoto.id)
      }

      response = await fetch('/api/admin/assets', {
        body: formData,
        method: 'POST'
      })
    }

    if (response.status === 401) {
      state.uploading = false
      state.step = 'locked'
      state.errorMessage = FR.scan.sessionExpired
      render(root)
      return
    }

    if (!response.ok) {
      const body: unknown = await response.json().catch(() => null)
      const parsedError = apiErrorSchema.safeParse(body)
      state.uploading = false
      state.errorMessage = parsedError.success ? parsedError.data.error : FR.scan.uploadError
      render(root)
      return
    }

    if (!state.editingAssetId && state.activeSourcePhoto) {
      const nextCount = state.activeSourcePhoto.elementsCount + 1
      const updatedSource: SourcePhoto = {
        ...state.activeSourcePhoto,
        elementsCount: nextCount
      }
      state.activeSourcePhoto = updatedSource
      state.sourcePhotos = state.sourcePhotos.map((item) =>
        item.id === updatedSource.id ? updatedSource : item
      )
    }

    if (state.category === 'weapon' && state.weaponKind === 'throwable') {
      void fetchAssets().then((res) => {
        if (res.ok) {
          state.throwableAssets = res.value.assets.filter(
            (a) =>
              a.deletedAt === null && a.category === 'weapon' && a.meta.weaponKind === 'throwable'
          )
        }
      })
    }

    releaseSavedPreview()
    state.savedPreviewUrl = URL.createObjectURL(sprite.blob)
    state.savedName = finalName
    state.savedWasUpdate = state.editingAssetId !== null
    state.uploading = false

    if (afterAction === 'same-photo') {
      // Keep the loaded photo + current cutout & category settings, just reset crop & generate a new name!
      state.statusToast = FR.scan.savedToast(finalName)
      state.crop = { ...DEFAULT_CROP }
      state.cropped = null
      state.cutoutRotationQuarterTurns = 0
      state.editHistory = []
      state.assetName = ''
      state.nameIsCustom = false
      state.step = 'crop'
    } else if (afterAction === 'new-sheet') {
      releasePhoto()
      state.activeSourcePhoto = null
      state.editingAssetId = null
      state.photoRotationDirty = false
      state.cutoutRotationQuarterTurns = 0
      state.editingRawModified = false
      state.crop = { ...DEFAULT_CROP }
      state.cropped = null
      state.editHistory = []
      state.assetName = ''
      state.nameIsCustom = false
      state.statusToast = FR.scan.savedToast(finalName)
      state.step = 'sheets'
      runAsync(refreshSourcePhotos(root))
    } else if (afterAction === 'pick') {
      releasePhoto()
      state.activeSourcePhoto = null
      state.editingAssetId = null
      state.photoRotationDirty = false
      state.cutoutRotationQuarterTurns = 0
      state.editingRawModified = false
      state.crop = { ...DEFAULT_CROP }
      state.cropped = null
      state.editHistory = []
      state.assetName = ''
      state.nameIsCustom = false
      state.statusToast = FR.scan.savedToast(finalName)
      state.step = 'pick'
    } else {
      state.editingRawModified = false
      state.step = 'success'
    }
  } catch {
    state.uploading = false
    state.errorMessage = FR.scan.uploadError
  }

  render(root)
}

function buildSuccessCard(root: HTMLElement): HTMLElement {
  const card = document.createElement('section')
  card.className = 'scan-card'

  const title = document.createElement('h2')
  title.className = 'scan-success-title'
  title.textContent = state.savedWasUpdate ? FR.scan.savedUpdateSuccess : FR.scan.savedSuccess

  const previewWrap = document.createElement('div')
  previewWrap.className = 'scan-preview-wrap'
  if (state.savedPreviewUrl) {
    const img = document.createElement('img')
    img.className = 'scan-success-thumb'
    img.src = state.savedPreviewUrl
    img.alt = state.savedName || FR.scan.previewAlt
    previewWrap.append(img)
  }

  const hint = document.createElement('p')
  hint.className = 'scan-hint scan-text-center'
  hint.textContent = FR.scan.savedHint

  const activeBanner = buildActiveSourceBanner()

  const actionsStack = document.createElement('div')
  actionsStack.className = 'scan-actions-single'

  if (state.activeSourcePhoto && state.photo) {
    const samePhotoBtn = document.createElement('button')
    samePhotoBtn.className = 'scan-btn scan-btn-primary'
    samePhotoBtn.type = 'button'
    samePhotoBtn.textContent = FR.scan.cropAnotherFromSamePhoto
    samePhotoBtn.addEventListener('click', () => {
      continueCuttingSameSourcePhoto(root)
    })

    const otherSheetBtn = document.createElement('button')
    otherSheetBtn.className = 'scan-btn scan-btn-secondary'
    otherSheetBtn.type = 'button'
    otherSheetBtn.textContent = FR.scan.backToSheets
    otherSheetBtn.addEventListener('click', () => {
      returnToSheetsStep(root)
    })

    actionsStack.append(samePhotoBtn, otherSheetBtn)
  } else {
    const anotherBtn = document.createElement('button')
    anotherBtn.className = 'scan-btn scan-btn-primary'
    anotherBtn.type = 'button'
    anotherBtn.textContent = FR.scan.scanAnother
    anotherBtn.addEventListener('click', () => {
      resetScannerState()
      render(root)
    })
    actionsStack.append(anotherBtn)
  }

  const navRow = document.createElement('div')
  navRow.className = 'scan-actions'

  const gameLink = document.createElement('a')
  gameLink.className = 'scan-btn scan-btn-secondary scan-nav-link'
  gameLink.href = '/'
  gameLink.textContent = FR.scan.backToGame

  const adminLink = document.createElement('a')
  adminLink.className = 'scan-btn scan-btn-secondary scan-nav-link'
  adminLink.href = '/admin/'
  adminLink.textContent = FR.scan.backToAdmin

  navRow.append(gameLink, adminLink)
  if (activeBanner) {
    card.append(title, activeBanner, previewWrap, hint, actionsStack, navRow)
  } else {
    card.append(title, previewWrap, hint, actionsStack, navRow)
  }
  return card
}

function buildActiveSourceBanner(): HTMLElement | null {
  if (!state.activeSourcePhoto) return null
  const banner = document.createElement('p')
  banner.className = 'scan-source-banner'
  banner.textContent = FR.scan.activeSourcePhotoBanner(
    state.activeSourcePhoto.label,
    state.activeSourcePhoto.elementsCount
  )
  return banner
}

function buildLockedStoryBanner(): HTMLElement | null {
  if (!state.lockedStoryRole) return null
  const banner = document.createElement('p')
  banner.className = 'scan-story-banner'
  banner.textContent = `⭐ ${FR.scan.storyLockedBanner(FR.labels.storyRole[state.lockedStoryRole])}`
  return banner
}

function generateAutoName(avoid?: string): string {
  return generateRandomAssetName(state.category, {
    avoid,
    storyRole: state.lockedStoryRole ?? state.storyRole,
    weaponKind: state.weaponKind
  })
}

function prepareFreshCutoutDefaults(): void {
  state.foodEffect = pickRandomFoodEffect()
  state.nameIsCustom = false
  state.assetName = generateAutoName()
}

function continueCuttingSameSourcePhoto(root: HTMLElement): void {
  releaseSavedPreview()
  state.crop = { ...DEFAULT_CROP }
  state.cropped = null
  state.cutoutRotationQuarterTurns = 0
  state.editHistory = []
  state.assetName = ''
  state.nameIsCustom = false
  if (state.lockedStoryRole) {
    state.lockedStoryRole = null
    state.category = 'character'
  }
  state.savedName = ''
  state.savedWasUpdate = false
  state.errorMessage = null
  state.uploading = false
  state.step = 'crop'
  render(root)
}

function returnToSheetsStep(root: HTMLElement): void {
  releasePhoto()
  releaseSavedPreview()
  state.activeSourcePhoto = null
  state.editingAssetId = null
  state.photoRotationDirty = false
  state.cutoutRotationQuarterTurns = 0
  state.editingRawModified = false
  clearAssetIdFromUrl()
  state.crop = { ...DEFAULT_CROP }
  state.cropped = null
  state.editHistory = []
  state.assetName = ''
  state.nameIsCustom = false
  state.savedName = ''
  state.savedWasUpdate = false
  state.errorMessage = null
  state.uploading = false
  state.step = 'sheets'
  render(root)
  runAsync(refreshSourcePhotos(root))
}

function resetScannerState(): void {
  releasePhoto()
  releaseSavedPreview()
  state.activeSourcePhoto = null
  state.editingAssetId = null
  state.photoRotationDirty = false
  state.cutoutRotationQuarterTurns = 0
  state.editingRawModified = false
  state.lockedStoryRole = null
  if (state.category === 'story') {
    state.category = 'character'
  }
  clearAssetIdFromUrl()
  state.crop = { ...DEFAULT_CROP }
  state.cropped = null
  state.editHistory = []
  state.assetName = ''
  state.nameIsCustom = false
  state.savedName = ''
  state.savedWasUpdate = false
  state.errorMessage = null
  state.activeTool = 'paint-in'
  state.brushSize = 'medium'
  state.decorWide = false
  state.decorCluster = false
  state.enemyBlob = false
  state.enemyExplodes = false
  state.enemyTall = false
  state.animalCluster = false
  state.tolerance = TOLERANCE_DEFAULT
  state.uploading = false
  state.step = 'pick'
}

function releasePhoto(): void {
  if (state.photo) {
    state.photo.cleanup()
    state.photo = null
  }
}

function releaseSavedPreview(): void {
  if (state.savedPreviewUrl) {
    URL.revokeObjectURL(state.savedPreviewUrl)
    state.savedPreviewUrl = null
  }
}

function getSelectedPenRgb(): RgbColor {
  const found = PEN_COLOR_SWATCHES.find((item) => item.key === state.penColor)
  return found?.rgb ?? { b: 24, g: 27, r: 30 }
}

function buildUploadMeta(): AssetMeta {
  if (state.category === 'decor') {
    const meta: AssetMeta = { solid: state.decorSolid }
    if (state.decorWide) {
      meta.wide = true
    }
    if (state.decorCluster) {
      meta.decorCluster = true
    }
    if (state.decorScale) {
      meta.decorScale = state.decorScale
    }
    if (state.decorAmount) {
      meta.decorAmount = state.decorAmount
    }
    return meta
  }
  if (state.category === 'animal') {
    return state.animalCluster ? { animalCluster: true } : {}
  }
  if (state.category === 'enemy') {
    const meta: AssetMeta = { enemyHp: state.enemyHp }
    if (state.enemyBlob) {
      meta.enemyBlob = true
    }
    if (state.enemyExplodes) {
      meta.enemyExplodes = true
    }
    if (state.enemyTall) {
      meta.enemyTall = true
    }
    return meta
  }
  if (state.category === 'food') {
    return { foodEffect: state.foodEffect }
  }
  if (state.category === 'weapon') {
    if (state.weaponKind === 'shooting') {
      return state.ammoAssetId
        ? { ammoAssetId: state.ammoAssetId, weaponKind: 'shooting' }
        : { weaponKind: 'shooting' }
    }
    if (state.weaponKind === 'throwable') {
      return { weaponKind: 'throwable' }
    }
    return { weaponKind: 'blunt', weaponReachPx: 72 }
  }
  if (state.category === 'story') {
    return { storyRole: state.lockedStoryRole ?? state.storyRole }
  }
  return DEFAULT_META_BY_CATEGORY[state.category]
}

function readInitialQuery(): {
  assetId: string | null
  category: AssetCategory | null
  mode: 'sheets' | null
  storyRole: StoryRole | null
  weaponKind: WeaponKind | null
} {
  const params = new URLSearchParams(window.location.search)
  const rawAssetId = params.get('assetId')?.trim()
  const rawCat = params.get('category')?.trim()
  const rawMode = params.get('mode')?.trim()
  const rawRole = params.get('storyRole')?.trim()
  const rawKind = params.get('weaponKind')?.trim()

  return {
    assetId: rawAssetId && rawAssetId.length > 0 ? rawAssetId : null,
    category:
      rawCat && (ASSET_CATEGORIES as readonly string[]).includes(rawCat)
        ? (rawCat as AssetCategory)
        : null,
    mode: rawMode === 'sheets' ? 'sheets' : null,
    storyRole:
      rawRole && (STORY_ROLES as readonly string[]).includes(rawRole)
        ? (rawRole as StoryRole)
        : null,
    weaponKind:
      rawKind && (WEAPON_KINDS as readonly string[]).includes(rawKind)
        ? (rawKind as WeaponKind)
        : null
  }
}

function stripFileExtension(fileName: string): string {
  const trimmed = fileName.trim()
  const lastDot = trimmed.lastIndexOf('.')
  return lastDot > 0 ? trimmed.slice(0, lastDot) : trimmed
}

function clearAssetIdFromUrl(): void {
  if (!window.location.search.includes('assetId=')) return
  const url = new URL(window.location.href)
  url.searchParams.delete('assetId')
  window.history.replaceState(null, '', url.toString())
}

function createSvgIcon(innerMarkup: string, className: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.classList.add(className)
  svg.innerHTML = innerMarkup
  return svg
}

function isCropHandle(value: string | undefined): value is CropHandle {
  return value === 'move' || value === 'nw' || value === 'ne' || value === 'sw' || value === 'se'
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min
  if (value > max) return max
  return value
}

function runAsync(promise: Promise<void>): void {
  promise.catch((error: unknown) => {
    console.warn('Scanner error:', error)
  })
}
