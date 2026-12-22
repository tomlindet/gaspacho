// Browser <canvas> helpers for loading phone photos, cropping, running the pure cutout engine,
// padding/downscaling to SPRITE_DIM_PX_MAX, and encoding WebP/PNG upload blobs.
import { SPRITE_DIM_PX_MAX, UPLOAD_BYTES_MAX } from '@gaspacho/shared'

import {
  applyStickerBorder,
  computeScaledDimensions,
  computeTrimBounds,
  type CutoutOptions,
  eraseConnectedRegion,
  type ErasePoint,
  hasOpaquePixels,
  removePaperBackground
} from './cutout.ts'

export type NormalizedCrop = {
  x: number
  y: number
  w: number
  h: number
}

export type LoadedPhoto = {
  source: CanvasImageSource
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

const WORKING_DIM_PX_MAX = 768
const RAW_EXPORT_DIM_PX_MAX = 1280
const TRIM_PADDING_PX = 2
const WEBP_QUALITY = 0.9
const JPEG_QUALITY = 0.85

export const DEFAULT_CROP: NormalizedCrop = { h: 0.85, w: 0.85, x: 0.075, y: 0.075 }

/**
 * Decodes a selected image file honoring phone EXIF orientation when supported.
 */
export async function loadPhotoFromFile(file: File): Promise<LoadedPhoto> {
  if (file.size > UPLOAD_BYTES_MAX) {
    throw new Error('FILE_TOO_LARGE')
  }

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
      return {
        cleanup: () => {
          bitmap.close()
        },
        height: bitmap.height,
        source: bitmap,
        width: bitmap.width
      }
    } catch {
      // Fall back to HTMLImageElement if createImageBitmap fails for this file.
    }
  }

  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await loadHtmlImage(objectUrl)
    return {
      cleanup: () => {
        URL.revokeObjectURL(objectUrl)
      },
      height: img.naturalHeight,
      source: img,
      width: img.naturalWidth
    }
  } catch (error) {
    URL.revokeObjectURL(objectUrl)
    throw error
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
 * Encodes the cropped original backup photo as JPEG (or WebP/PNG fallback).
 */
export async function exportRawCropBlob(
  photo: LoadedPhoto,
  crop: NormalizedCrop
): Promise<{ blob: Blob; extension: string }> {
  const safeCrop = clampCrop(crop)
  const srcX = Math.round(safeCrop.x * photo.width)
  const srcY = Math.round(safeCrop.y * photo.height)
  const srcW = Math.max(1, Math.round(safeCrop.w * photo.width))
  const srcH = Math.max(1, Math.round(safeCrop.h * photo.height))
  const target = computeScaledDimensions(srcW, srcH, RAW_EXPORT_DIM_PX_MAX)

  const canvas = document.createElement('canvas')
  canvas.width = target.w
  canvas.height = target.h
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('CANVAS_UNAVAILABLE')
  }

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, target.w, target.h)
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
  erasePoints: readonly ErasePoint[]
): Promise<ExportedSprite | null> {
  let cutRgba = removePaperBackground(
    cropped.rgba,
    cropped.width,
    cropped.height,
    options.tolerance
  )
  for (const point of erasePoints) {
    cutRgba = eraseConnectedRegion(
      cutRgba,
      cropped.width,
      cropped.height,
      point.x,
      point.y,
      point.tolerance
    )
  }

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
