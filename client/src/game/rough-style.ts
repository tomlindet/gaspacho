import type { RoughCanvas } from 'roughjs/bin/canvas'
// Shared Rough.js styling tuned by eye in /lab/, with cached Drawables for 60fps canvas rendering.
import type { Drawable, Options as RoughOptions } from 'roughjs/bin/core'
import type { RoughGenerator } from 'roughjs/bin/generator'

import rough from 'roughjs'

export const ROUGH_INK_HEX = '#2b292d'

export const GASPACHO_ROUGH_OPTIONS: RoughOptions = {
  bowing: 1.4,
  curveStepCount: 10,
  disableMultiStroke: false,
  disableMultiStrokeFill: false,
  fillStyle: 'hachure',
  fillWeight: 1.8,
  hachureAngle: -41,
  hachureGap: 3.5,
  roughness: 1.3,
  seed: 7,
  stroke: ROUGH_INK_HEX,
  strokeWidth: 2.6
}

const MAX_CACHED_DRAWABLES = 512

const generator: RoughGenerator = rough.generator()
const drawableCache = new Map<string, Drawable>()
const canvasCache = new WeakMap<HTMLCanvasElement, RoughCanvas>()

export function roughOpts(fill?: string, extra?: Partial<RoughOptions>): RoughOptions {
  if (fill !== undefined) {
    return { ...GASPACHO_ROUGH_OPTIONS, fill, ...extra }
  }
  return extra ? { ...GASPACHO_ROUGH_OPTIONS, ...extra } : GASPACHO_ROUGH_OPTIONS
}

export function getRoughCanvas(canvas: HTMLCanvasElement): RoughCanvas {
  const existing = canvasCache.get(canvas)
  if (existing) return existing
  const created = rough.canvas(canvas)
  canvasCache.set(canvas, created)
  return created
}

export function drawRoughCached(
  ctx: CanvasRenderingContext2D,
  key: string,
  build: (gen: RoughGenerator) => Drawable
): void {
  let drawable = drawableCache.get(key)
  if (!drawable) {
    if (drawableCache.size >= MAX_CACHED_DRAWABLES) {
      drawableCache.clear()
    }
    drawable = build(generator)
    drawableCache.set(key, drawable)
  }
  getRoughCanvas(ctx.canvas).draw(drawable)
}

export function getRoughGenerator(): RoughGenerator {
  return generator
}

const ICON_ROUGH_OPTIONS: Partial<RoughOptions> = {
  bowing: 0.9,
  curveStepCount: 10,
  disableMultiStroke: false,
  roughness: 0.58,
  seed: 7,
  strokeWidth: 1.9
}

/** Draws a cached Rough.js version of any 24x24 SVG path string onto a canvas. */
export function drawRoughSvgPath(
  ctx: CanvasRenderingContext2D,
  key: string,
  pathD: string,
  color: string,
  extra?: Partial<RoughOptions>
): void {
  drawRoughCached(ctx, `svg-path:${key}:${color}`, (gen) =>
    gen.path(pathD, {
      ...GASPACHO_ROUGH_OPTIONS,
      ...ICON_ROUGH_OPTIONS,
      ...extra,
      stroke: color
    })
  )
}

/** Renders an SVG path string into an inline Rough.js <svg> element inheriting `currentColor`. */
export function createRoughSvgIcon(
  viewSize: number,
  pathD: string,
  className = 'hand-icon'
): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', `0 0 ${String(viewSize)} ${String(viewSize)}`)
  svg.setAttribute('class', className)
  svg.setAttribute('aria-hidden', 'true')

  const rs = rough.svg(svg)
  const node = rs.path(pathD, {
    ...GASPACHO_ROUGH_OPTIONS,
    ...ICON_ROUGH_OPTIONS,
    stroke: 'currentColor'
  })
  node.setAttribute('stroke-linecap', 'round')
  node.setAttribute('stroke-linejoin', 'round')
  svg.append(node)
  return svg
}
