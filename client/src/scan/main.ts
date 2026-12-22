// Entry point for the mobile-friendly drawing scanner (/scan, Track D).
import {
  apiErrorSchema,
  ASSET_CATEGORIES,
  type AssetCategory,
  type AssetMeta,
  FR
} from '@gaspacho/shared'

import { adminLogin, fetchAdminMe } from '../api/client.ts'
import {
  buildFinalSprite,
  type CroppedBuffer,
  DEFAULT_CROP,
  exportRawCropBlob,
  extractCroppedBuffer,
  type LoadedPhoto,
  loadPhotoFromFile,
  type NormalizedCrop,
  paintRgbaToCanvas
} from './canvas-export.ts'
import {
  type ErasePoint,
  runCutoutPipeline,
  STICKER_BORDER_PX_DEFAULT,
  TOLERANCE_DEFAULT,
  TOLERANCE_MAX,
  TOLERANCE_MIN
} from './cutout.ts'
import './scan.css'

type ScanStep = 'checking' | 'locked' | 'pick' | 'crop' | 'cutout' | 'success'
type CropHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se'

type ScanState = {
  step: ScanStep
  errorMessage: string | null
  photo: LoadedPhoto | null
  photoPreviewUrl: string | null
  crop: NormalizedCrop
  cropped: CroppedBuffer | null
  tolerance: number
  stickerEdgeEnabled: boolean
  tapEraseEnabled: boolean
  eraseHistory: ErasePoint[]
  category: AssetCategory
  assetName: string
  uploading: boolean
  savedPreviewUrl: string | null
  savedName: string
}

const MIN_CROP_SIZE = 0.1
const CATEGORY_ICON_PATHS: Record<AssetCategory, string> = {
  character:
    '<circle cx="12" cy="7" r="4" fill="currentColor"/><path d="M5 21v-2a7 7 0 0 1 14 0v2z" fill="currentColor"/>',
  decor: '<path d="M12 2L6 11h3l-3 6h5v5h2v-5h5l-3-6h3z" fill="currentColor"/>',
  enemy:
    '<path d="M12 3a8 8 0 0 0-8 8v9l3-2 2.5 2L12 18l2.5 2L17 18l3 2v-9a8 8 0 0 0-8-8zm-3 8a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zm6 0a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z" fill="currentColor"/>',
  food: '<path d="M12 6c-4 0-7 3.2-7 7.5C5 18 8 21 12 21s7-3 7-7.5C19 9.2 16 6 12 6zm0-3c1.5 0 2.5.8 3 2-1.5.5-2.5 0-3-1-.5 1-1.5 1.5-3 1 .5-1.2 1.5-2 3-2z" fill="currentColor"/>',
  ground:
    '<rect x="3" y="13" width="18" height="7" rx="2" fill="currentColor"/><path d="M7 13c0-3 2-5 5-5s5 2 5 5" fill="none" stroke="currentColor" stroke-width="2.2"/>',
  weapon:
    '<path d="M19.5 3.5l-9 9-2.5-2.5-2 2 2.5 2.5-4.5 4.5 1.5 1.5 4.5-4.5 2.5 2.5 2-2-2.5-2.5 9-9z" fill="currentColor"/>'
}

const DEFAULT_META_BY_CATEGORY: Record<AssetCategory, AssetMeta> = {
  character: {},
  decor: { solid: true },
  enemy: { enemyHp: 2 },
  food: { foodEffect: 'giant' },
  ground: {},
  weapon: { weaponReachPx: 72 }
}

const state: ScanState = {
  assetName: '',
  category: 'character',
  crop: { ...DEFAULT_CROP },
  cropped: null,
  eraseHistory: [],
  errorMessage: null,
  photo: null,
  photoPreviewUrl: null,
  savedName: '',
  savedPreviewUrl: null,
  step: 'checking',
  stickerEdgeEnabled: true,
  tapEraseEnabled: false,
  tolerance: TOLERANCE_DEFAULT,
  uploading: false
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
  if (meResult.ok && meResult.value.authenticated) {
    state.step = 'pick'
  } else {
    state.step = 'locked'
  }
  render(root)
}

function render(root: HTMLElement): void {
  root.innerHTML = ''
  root.append(buildHeader())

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
  title.textContent = FR.scan.title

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
  state.step = 'pick'
  render(root)
}

function buildPickCard(root: HTMLElement): HTMLElement {
  const card = document.createElement('section')
  card.className = 'scan-card'

  const hint = document.createElement('p')
  hint.className = 'scan-hint scan-text-center'
  hint.textContent = FR.scan.choosePhotoHint

  const fileLabel = document.createElement('label')
  fileLabel.className = 'scan-btn scan-file-label'

  const icon = createSvgIcon(
    '<path d="M4 7h4l2-2h4l2 2h4a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zm8 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" fill="currentColor"/>',
    'scan-icon-lg'
  )

  const text = document.createElement('span')
  text.textContent = FR.scan.choosePhoto

  const input = document.createElement('input')
  input.className = 'scan-file-input'
  input.type = 'file'
  input.accept = 'image/*'
  input.addEventListener('change', () => {
    const file = input.files?.[0]
    if (!file) {
      return
    }
    runAsync(handlePhotoSelected(root, file))
  })

  fileLabel.append(icon, text, input)
  card.append(hint, fileLabel)
  return card
}

async function handlePhotoSelected(root: HTMLElement, file: File): Promise<void> {
  state.errorMessage = null
  try {
    const loaded = await loadPhotoFromFile(file)
    releasePhoto()
    state.photo = loaded
    state.photoPreviewUrl = URL.createObjectURL(file)
    state.crop = { ...DEFAULT_CROP }
    state.cropped = null
    state.eraseHistory = []
    state.step = 'crop'
  } catch (error) {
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

  const hint = document.createElement('p')
  hint.className = 'scan-hint'
  hint.textContent = FR.scan.cropHint

  const stage = document.createElement('div')
  stage.className = 'scan-crop-stage'

  const img = document.createElement('img')
  img.className = 'scan-crop-image'
  img.alt = FR.scan.cropTitle
  if (state.photoPreviewUrl) {
    img.src = state.photoPreviewUrl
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

  const applyBtn = document.createElement('button')
  applyBtn.className = 'scan-btn scan-btn-primary'
  applyBtn.type = 'button'
  applyBtn.textContent = FR.scan.applyCrop
  applyBtn.addEventListener('click', () => {
    if (!state.photo) {
      return
    }
    try {
      state.cropped = extractCroppedBuffer(state.photo, state.crop)
      state.eraseHistory = []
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
    state.crop = { ...DEFAULT_CROP }
    syncCropBox()
  })

  const changeBtn = document.createElement('button')
  changeBtn.className = 'scan-btn scan-btn-secondary'
  changeBtn.type = 'button'
  changeBtn.textContent = FR.scan.changePhoto
  changeBtn.addEventListener('click', () => {
    resetScannerState()
    render(root)
  })

  secondaryRow.append(resetBtn, changeBtn)
  card.append(title, hint, stage, applyBtn, secondaryRow)
  return card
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

  const canvas = document.createElement('canvas')
  canvas.className = 'scan-preview-canvas'
  canvas.setAttribute('aria-label', FR.scan.previewAlt)
  previewWrap.append(canvas)

  const renderPreview = (): void => {
    const cropped = state.cropped
    if (!cropped) {
      return
    }
    const processed = runCutoutPipeline(
      cropped.rgba,
      cropped.width,
      cropped.height,
      {
        stickerBorderPx: state.stickerEdgeEnabled ? STICKER_BORDER_PX_DEFAULT : 0,
        tolerance: state.tolerance
      },
      state.eraseHistory
    )
    paintRgbaToCanvas(canvas, processed, cropped.width, cropped.height)
    canvas.classList.toggle('is-erasing', state.tapEraseEnabled)
  }
  renderPreview()

  canvas.addEventListener('pointerdown', (event) => {
    if (!state.tapEraseEnabled || !state.cropped) {
      return
    }
    const rect = canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) {
      return
    }
    const px = ((event.clientX - rect.left) / rect.width) * state.cropped.width
    const py = ((event.clientY - rect.top) / rect.height) * state.cropped.height
    state.eraseHistory.push({ tolerance: state.tolerance, x: px, y: py })
    undoBtn.disabled = false
    renderPreview()
  })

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

  // Magic eraser + sticker border toggles
  const toolGrid = document.createElement('div')
  toolGrid.className = 'scan-tool-grid'

  const eraseCard = document.createElement('div')
  eraseCard.className = 'scan-tool-card'

  const eraseToggle = document.createElement('button')
  eraseToggle.className = 'scan-btn scan-btn-toggle'
  eraseToggle.type = 'button'
  eraseToggle.setAttribute('aria-pressed', String(state.tapEraseEnabled))
  eraseToggle.textContent = FR.scan.tapToEraseToggle
  eraseToggle.addEventListener('click', () => {
    state.tapEraseEnabled = !state.tapEraseEnabled
    eraseToggle.setAttribute('aria-pressed', String(state.tapEraseEnabled))
    canvas.classList.toggle('is-erasing', state.tapEraseEnabled)
  })

  const eraseHint = document.createElement('p')
  eraseHint.className = 'scan-hint'
  eraseHint.textContent = FR.scan.tapToEraseHint

  const undoBtn = document.createElement('button')
  undoBtn.className = 'scan-btn scan-btn-secondary'
  undoBtn.type = 'button'
  undoBtn.textContent = FR.scan.undoErase
  undoBtn.disabled = state.eraseHistory.length === 0
  undoBtn.addEventListener('click', () => {
    state.eraseHistory.pop()
    undoBtn.disabled = state.eraseHistory.length === 0
    renderPreview()
  })

  eraseCard.append(eraseToggle, eraseHint, undoBtn)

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
  toolGrid.append(eraseCard, stickerCard)

  // Category buttons
  const categoryField = document.createElement('div')
  categoryField.className = 'scan-field'

  const categoryLabel = document.createElement('span')
  categoryLabel.className = 'scan-label'
  categoryLabel.textContent = FR.scan.categoryLabel

  const categoryGrid = document.createElement('div')
  categoryGrid.className = 'scan-category-grid'

  const categoryButtons: HTMLButtonElement[] = []
  for (const cat of ASSET_CATEGORIES) {
    const btn = document.createElement('button')
    btn.className = 'scan-cat-btn'
    btn.type = 'button'
    btn.setAttribute('aria-pressed', String(state.category === cat))

    const icon = createSvgIcon(CATEGORY_ICON_PATHS[cat], 'scan-cat-icon')
    const label = document.createElement('span')
    label.textContent = FR.labels.category[cat]

    btn.append(icon, label)
    btn.addEventListener('click', () => {
      state.category = cat
      for (const other of categoryButtons) {
        other.setAttribute('aria-pressed', 'false')
      }
      btn.setAttribute('aria-pressed', 'true')
    })

    categoryButtons.push(btn)
    categoryGrid.append(btn)
  }

  categoryField.append(categoryLabel, categoryGrid)

  // Optional name input
  const nameField = document.createElement('label')
  nameField.className = 'scan-field'

  const nameLabel = document.createElement('span')
  nameLabel.className = 'scan-label'
  nameLabel.textContent = FR.scan.nameLabel

  const nameInput = document.createElement('input')
  nameInput.className = 'scan-input'
  nameInput.type = 'text'
  nameInput.maxLength = 60
  nameInput.placeholder = FR.scan.namePlaceholder
  nameInput.value = state.assetName
  nameInput.addEventListener('input', () => {
    state.assetName = nameInput.value
  })

  nameField.append(nameLabel, nameInput)

  // Actions
  const uploadBtn = document.createElement('button')
  uploadBtn.className = 'scan-btn scan-btn-success'
  uploadBtn.type = 'button'
  uploadBtn.disabled = state.uploading
  uploadBtn.textContent = state.uploading ? FR.scan.uploading : FR.scan.uploadButton
  uploadBtn.addEventListener('click', () => {
    if (state.uploading) {
      return
    }
    runAsync(handleUpload(root))
  })

  const backBtn = document.createElement('button')
  backBtn.className = 'scan-btn scan-btn-secondary'
  backBtn.type = 'button'
  backBtn.disabled = state.uploading
  backBtn.textContent = FR.scan.editCrop
  backBtn.addEventListener('click', () => {
    state.step = 'crop'
    state.errorMessage = null
    render(root)
  })

  card.append(
    title,
    previewWrap,
    toleranceField,
    toolGrid,
    categoryField,
    nameField,
    uploadBtn,
    backBtn
  )
  return card
}

async function handleUpload(root: HTMLElement): Promise<void> {
  if (!state.photo || !state.cropped) {
    return
  }

  state.uploading = true
  state.errorMessage = null
  render(root)

  try {
    const sprite = await buildFinalSprite(
      state.cropped,
      {
        stickerBorderPx: state.stickerEdgeEnabled ? STICKER_BORDER_PX_DEFAULT : 0,
        tolerance: state.tolerance
      },
      state.eraseHistory
    )

    if (!sprite) {
      state.uploading = false
      state.errorMessage = FR.scan.uploadEmptyError
      render(root)
      return
    }

    const raw = await exportRawCropBlob(state.photo, state.crop)
    const finalName = state.assetName.trim() || FR.labels.category[state.category]
    const meta = DEFAULT_META_BY_CATEGORY[state.category]

    const formData = new FormData()
    formData.append('raw', raw.blob, `raw.${raw.extension}`)
    formData.append('sprite', sprite.blob, `sprite.${sprite.extension}`)
    formData.append('name', finalName)
    formData.append('category', state.category)
    formData.append('widthPx', String(sprite.widthPx))
    formData.append('heightPx', String(sprite.heightPx))
    formData.append('metaJson', JSON.stringify(meta))

    const response = await fetch('/api/admin/assets', {
      body: formData,
      method: 'POST'
    })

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

    releaseSavedPreview()
    state.savedPreviewUrl = URL.createObjectURL(sprite.blob)
    state.savedName = finalName
    state.uploading = false
    state.step = 'success'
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
  title.textContent = FR.scan.savedSuccess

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

  const anotherBtn = document.createElement('button')
  anotherBtn.className = 'scan-btn scan-btn-primary'
  anotherBtn.type = 'button'
  anotherBtn.textContent = FR.scan.scanAnother
  anotherBtn.addEventListener('click', () => {
    resetScannerState()
    render(root)
  })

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
  card.append(title, previewWrap, hint, anotherBtn, navRow)
  return card
}

function resetScannerState(): void {
  releasePhoto()
  releaseSavedPreview()
  state.crop = { ...DEFAULT_CROP }
  state.cropped = null
  state.eraseHistory = []
  state.assetName = ''
  state.savedName = ''
  state.errorMessage = null
  state.tapEraseEnabled = false
  state.tolerance = TOLERANCE_DEFAULT
  state.uploading = false
  state.step = 'pick'
}

function releasePhoto(): void {
  if (state.photo) {
    state.photo.cleanup()
    state.photo = null
  }
  if (state.photoPreviewUrl) {
    URL.revokeObjectURL(state.photoPreviewUrl)
    state.photoPreviewUrl = null
  }
}

function releaseSavedPreview(): void {
  if (state.savedPreviewUrl) {
    URL.revokeObjectURL(state.savedPreviewUrl)
    state.savedPreviewUrl = null
  }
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
