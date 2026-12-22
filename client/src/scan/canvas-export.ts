// Browser <canvas> helpers for loading phone photos (immediately downscaled to avoid mobile RAM
// crashes), loading saved R2 raw drawings, cropping, running the cutout + finger-edit engine,
// and encoding WebP/PNG upload blobs.
import { SPRITE_DIM_PX_MAX } from '@gaspacho/shared'

import {
  applyCutoutEdits,
  applyStickerBorder,
  computeScaledDimensions,
  computeTrimBounds,
  type CutoutEdit,
  type CutoutOptions,
  hasOpaquePixels,
  type NormalizedCropRect,
  removePaperBackground,
  type RotationDirection
} from './cutout.ts'

export type NormalizedCrop = NormalizedCropRect

export type LoadedPhoto = {
  source: HTMLCanvasElement
  previewUrl: string
  width: number
  height: number
  cleanup: () => void
}

export type CroppedBuffer = {
  canvas: HTMLCanvasElement
  rgba: Uint8ClampedArray
  width: number
  height: number
}

export type ExportedSprite = {
  blob: Blob
  widthPx: number
  heightPx: number
  mimeType: string
  extension: string
}

// Raw phone camera shots (e.g. 48 MP HEIC/JPEG) can exceed 10 MB before downscaling; accept up to
// 50 MB locally and immediately downscale to RAW_EXPORT_DIM_PX_MAX before storing or displaying.
const CAMERA_INPUT_BYTES_MAX = 50 * 1024 * 1024
const WORKING_DIM_PX_MAX = 768
const RAW_EXPORT_DIM_PX_MAX = 1600
const TRIM_PADDING_PX = 2
const WEBP_QUALITY = 0.9
const JPEG_QUALITY = 0.86

export const DEFAULT_CROP: NormalizedCrop = { h: 0.85, w: 0.85, x: 0.075, y: 0.075 }
export const FULL_CROP: NormalizedCrop = { h: 1, w: 1, x: 0, y: 0 }

/**
 * Decodes a selected image file honoring phone EXIF orientation and immediately downscales to a
 * single bounded canvas so mobile Safari/Chrome never runs out of memory after camera capture.
 */
export async function loadPhotoFromFile(file: File): Promise<LoadedPhoto> {
  if (file.size > CAMERA_INPUT_BYTES_MAX) {
    throw new Error('FILE_TOO_LARGE')
  }

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
      try {
        return await downscaleIntoLoadedPhoto(bitmap, bitmap.width, bitmap.height)
      } finally {
        bitmap.close()
      }
    } catch {
      // Fall back to HTMLImageElement if createImageBitmap fails for this file.
    }
  }

  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await loadHtmlImage(objectUrl)
    return await downscaleIntoLoadedPhoto(img, img.naturalWidth, img.naturalHeight)
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

/**
 * Loads an already-uploaded raw drawing or batch sheet photo URL from /media/*.
 */
export async function loadPhotoFromUrl(url: string): Promise<LoadedPhoto> {
  const img = await loadHtmlImage(url)
  return downscaleIntoLoadedPhoto(img, img.naturalWidth, img.naturalHeight)
}

/**
 * Downscales a raw photo file for batch sheet upload, returning a bounded JPEG/PNG blob and pixel
 * dimensions while immediately releasing temporary bitmaps to stay safe on mobile RAM.
 */
export async function prepareSourcePhotoUpload(file: File): Promise<{
  blob: Blob
  extension: string
  widthPx: number
  heightPx: number
}> {
  const loaded = await loadPhotoFromFile(file)
  try {
    const exported = await exportRawCropBlob(loaded, FULL_CROP)
    return {
      blob: exported.blob,
      extension: exported.extension,
      heightPx: loaded.height,
      widthPx: loaded.width
    }
  } finally {
    loaded.cleanup()
  }
}

/**
 * Extracts a bounded working RGBA buffer from the user-selected crop rectangle.
 */
export function extractCroppedBuffer(photo: LoadedPhoto, crop: NormalizedCrop): CroppedBuffer {
  const safeCrop = clampCrop(crop)
  const srcX = Math.round(safeCrop.x * photo.width)
  const srcY = Math.round(safeCrop.y * photo.height)
  const srcW = Math.max(1, Math.round(safeCrop.w * photo.width))
  const srcH = Math.max(1, Math.round(safeCrop.h * photo.height))
  const target = computeScaledDimensions(srcW, srcH, WORKING_DIM_PX_MAX)

  const canvas = document.createElement('canvas')
  canvas.width = target.w
  canvas.height = target.h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) {
    throw new Error('CANVAS_UNAVAILABLE')
  }

  ctx.drawImage(photo.source, srcX, srcY, srcW, srcH, 0, 0, target.w, target.h)
  const imageData = ctx.getImageData(0, 0, target.w, target.h)

  return {
    canvas,
    height: target.h,
    rgba: imageData.data,
    width: target.w
  }
}

/**
 * Rotates a loaded photo by 90 degrees CW or CCW into a fresh bounded canvas and preview blob.
 * Caller is responsible for calling cleanup() on the old LoadedPhoto after replacing it.
 */
export async function rotateLoadedPhoto(
  photo: LoadedPhoto,
  direction: RotationDirection
): Promise<LoadedPhoto> {
  const nextW = photo.height
  const nextH = photo.width
  const canvas = document.createElement('canvas')
  canvas.width = nextW
  canvas.height = nextH
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('CANVAS_UNAVAILABLE')
  }

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, nextW, nextH)
  if (direction === 'cw') {
    ctx.translate(nextW, 0)
    ctx.rotate(Math.PI / 2)
  } else {
    ctx.translate(0, nextH)
    ctx.rotate(-Math.PI / 2)
  }
  ctx.drawImage(photo.source, 0, 0)

  const previewBlob = await canvasToBlob(canvas, 'image/jpeg', JPEG_QUALITY)
  const previewUrl = previewBlob
    ? URL.createObjectURL(previewBlob)
    : canvas.toDataURL('image/jpeg', JPEG_QUALITY)
  const isObjectUrl = previewBlob !== null

  return {
    cleanup: () => {
      if (isObjectUrl) {
        URL.revokeObjectURL(previewUrl)
      }
      canvas.width = 1
      canvas.height = 1
    },
    height: nextH,
    previewUrl,
    source: canvas,
    width: nextW
  }
}

/**
 * Rotates a cropped working RGBA buffer by 90 degrees CW or CCW.
 */
export function rotateCroppedBuffer(
  cropped: CroppedBuffer,
  direction: RotationDirection
): CroppedBuffer {
  const nextW = cropped.height
  const nextH = cropped.width
  const canvas = document.createElement('canvas')
  canvas.width = nextW
  canvas.height = nextH
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) {
    throw new Error('CANVAS_UNAVAILABLE')
  }

  if (direction === 'cw') {
    ctx.translate(nextW, 0)
    ctx.rotate(Math.PI / 2)
  } else {
    ctx.translate(0, nextH)
    ctx.rotate(-Math.PI / 2)
  }
  ctx.drawImage(cropped.canvas, 0, 0)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  const imageData = ctx.getImageData(0, 0, nextW, nextH)

  return {
    canvas,
    height: nextH,
    rgba: imageData.data,
    width: nextW
  }
}

/**
 * Encodes the cropped original backup photo as JPEG (or WebP/PNG fallback),
 * optionally rotated by `quarterTurnsCw` clockwise 90-degree steps (0..3).
 */
export async function exportRawCropBlob(
  photo: LoadedPhoto,
  crop: NormalizedCrop,
  quarterTurnsCw = 0
): Promise<{ blob: Blob; extension: string }> {
  const safeCrop = clampCrop(crop)
  const srcX = Math.round(safeCrop.x * photo.width)
  const srcY = Math.round(safeCrop.y * photo.height)
  const srcW = Math.max(1, Math.round(safeCrop.w * photo.width))
  const srcH = Math.max(1, Math.round(safeCrop.h * photo.height))
  const target = computeScaledDimensions(srcW, srcH, RAW_EXPORT_DIM_PX_MAX)
  const turns = ((Math.round(quarterTurnsCw) % 4) + 4) % 4
  const swapped = turns === 1 || turns === 3

  const canvas = document.createElement('canvas')
  canvas.width = swapped ? target.h : target.w
  canvas.height = swapped ? target.w : target.h
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('CANVAS_UNAVAILABLE')
  }

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  if (turns === 1) {
    ctx.translate(canvas.width, 0)
    ctx.rotate(Math.PI / 2)
  } else if (turns === 2) {
    ctx.translate(canvas.width, canvas.height)
    ctx.rotate(Math.PI)
  } else if (turns === 3) {
    ctx.translate(0, canvas.height)
    ctx.rotate(-Math.PI / 2)
  }
  ctx.drawImage(photo.source, srcX, srcY, srcW, srcH, 0, 0, target.w, target.h)

  const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', JPEG_QUALITY)
  if (jpegBlob?.type === 'image/jpeg') {
    return { blob: jpegBlob, extension: 'jpg' }
  }

  const fallback = await encodeTransparentBlob(canvas)
  return { blob: fallback.blob, extension: fallback.extension }
}

/**
 * Builds the trimmed, sticker-bordered (optional), downscaled transparent game sprite.
 * Pads around the trimmed silhouette before applying the sticker rim so halos never clip.
 */
export async function buildFinalSprite(
  cropped: CroppedBuffer,
  options: CutoutOptions,
  edits: readonly CutoutEdit[]
): Promise<ExportedSprite | null> {
  const baseCutout = removePaperBackground(
    cropped.rgba,
    cropped.width,
    cropped.height,
    options.tolerance
  )
  const cutRgba = applyCutoutEdits(baseCutout, cropped.rgba, cropped.width, cropped.height, edits)

  if (!hasOpaquePixels(cutRgba)) {
    return null
  }

  const initialBounds = computeTrimBounds(cutRgba, cropped.width, cropped.height, 0)
  const borderPx = Math.max(0, Math.floor(options.stickerBorderPx))
  const margin = borderPx + TRIM_PADDING_PX
  const paddedW = initialBounds.w + margin * 2
  const paddedH = initialBounds.h + margin * 2

  const paddedRgba = new Uint8ClampedArray(paddedW * paddedH * 4)
  for (let row = 0; row < initialBounds.h; row++) {
    const srcStart = ((initialBounds.y + row) * cropped.width + initialBounds.x) * 4
    const srcEnd = srcStart + initialBounds.w * 4
    const dstStart = ((row + margin) * paddedW + margin) * 4
    paddedRgba.set(cutRgba.subarray(srcStart, srcEnd), dstStart)
  }

  const borderedRgba =
    borderPx > 0 ? applyStickerBorder(paddedRgba, paddedW, paddedH, borderPx) : paddedRgba
  const finalBounds = computeTrimBounds(borderedRgba, paddedW, paddedH, TRIM_PADDING_PX)
  const scaled = computeScaledDimensions(finalBounds.w, finalBounds.h, SPRITE_DIM_PX_MAX)

  const tempCanvas = document.createElement('canvas')
  tempCanvas.width = paddedW
  tempCanvas.height = paddedH
  const tempCtx = tempCanvas.getContext('2d')
  if (!tempCtx) {
    throw new Error('CANVAS_UNAVAILABLE')
  }
  const imageData = tempCtx.createImageData(paddedW, paddedH)
  imageData.data.set(borderedRgba)
  tempCtx.putImageData(imageData, 0, 0)

  const outCanvas = document.createElement('canvas')
  outCanvas.width = scaled.w
  outCanvas.height = scaled.h
  const outCtx = outCanvas.getContext('2d')
  if (!outCtx) {
    throw new Error('CANVAS_UNAVAILABLE')
  }
  outCtx.imageSmoothingEnabled = true
  outCtx.imageSmoothingQuality = 'high'
  outCtx.drawImage(
    tempCanvas,
    finalBounds.x,
    finalBounds.y,
    finalBounds.w,
    finalBounds.h,
    0,
    0,
    scaled.w,
    scaled.h
  )

  const encoded = await encodeTransparentBlob(outCanvas)
  return {
    blob: encoded.blob,
    extension: encoded.extension,
    heightPx: scaled.h,
    mimeType: encoded.mimeType,
    widthPx: scaled.w
  }
}

/**
 * Draws an RGBA buffer onto the destination canvas resizing it to match width x height.
 */
export function paintRgbaToCanvas(
  canvas: HTMLCanvasElement,
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): void {
  if (canvas.width !== width) {
    canvas.width = width
  }
  if (canvas.height !== height) {
    canvas.height = height
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    return
  }
  const imageData = ctx.createImageData(width, height)
  imageData.data.set(rgba)
  ctx.putImageData(imageData, 0, 0)
}

async function downscaleIntoLoadedPhoto(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number
): Promise<LoadedPhoto> {
  const scaled = computeScaledDimensions(sourceWidth, sourceHeight, RAW_EXPORT_DIM_PX_MAX)
  const canvas = document.createElement('canvas')
  canvas.width = scaled.w
  canvas.height = scaled.h
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('CANVAS_UNAVAILABLE')
  }
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, scaled.w, scaled.h)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, scaled.w, scaled.h)

  const previewBlob = await canvasToBlob(canvas, 'image/jpeg', JPEG_QUALITY)
  const previewUrl = previewBlob
    ? URL.createObjectURL(previewBlob)
    : canvas.toDataURL('image/jpeg', JPEG_QUALITY)
  const isObjectUrl = previewBlob !== null

  return {
    cleanup: () => {
      if (isObjectUrl) {
        URL.revokeObjectURL(previewUrl)
      }
      canvas.width = 1
      canvas.height = 1
    },
    height: scaled.h,
    previewUrl,
    source: canvas,
    width: scaled.w
  }
}

function clampCrop(crop: NormalizedCrop): NormalizedCrop {
  const w = Math.max(0.1, Math.min(1, crop.w))
  const h = Math.max(0.1, Math.min(1, crop.h))
  const x = Math.max(0, Math.min(1 - w, crop.x))
  const y = Math.max(0, Math.min(1 - h, crop.y))
  return { h, w, x, y }
}

function loadHtmlImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      resolve(img)
    }
    img.onerror = () => {
      reject(new Error('LOAD_IMAGE_ERROR'))
    }
    img.src = url
  })
}

async function encodeTransparentBlob(
  canvas: HTMLCanvasElement
): Promise<{ blob: Blob; mimeType: string; extension: string }> {
  const webpBlob = await canvasToBlob(canvas, 'image/webp', WEBP_QUALITY)
  if (webpBlob?.type === 'image/webp') {
    return { blob: webpBlob, extension: 'webp', mimeType: 'image/webp' }
  }

  const pngBlob = await canvasToBlob(canvas, 'image/png')
  if (!pngBlob) {
    throw new Error('ENCODE_FAILED')
  }
  return { blob: pngBlob, extension: 'png', mimeType: 'image/png' }
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(
      (blob) => {
        resolve(blob)
      },
      mimeType,
      quality
    )
  })
}
