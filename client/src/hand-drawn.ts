// Felt-tip interface kit: one handwriting font and ink-stroke icons shared by the DOM and canvas.
// Emoji are avoided because each device draws them differently and none match the drawings.

// Single weight (400): always use it unbolded so browsers never smear a synthetic bold.
export const HAND_FONT = "'Patrick Hand', system-ui, sans-serif"

const ICON_VIEW_SIZE = 24
const ICON_LINE_WIDTH = 2.2

// Slightly uneven SVG paths on a 24x24 grid, stroked with round caps like a marker.
const ICON_PATHS = {
  apple:
    'M12 8c-3-3-8-1-7.5 4 .5 5 4 9 7.5 7 3.5 2 7-2 7.5-7 .5-5-4.500-7-7.500-4Z M12 8c0-2.500 1-4 3-5',
  arrowDown: 'M12 4v15 M5.500 13l6.500 6.500 6-6.500',
  arrowUp: 'M12 20V5 M5.500 11 12 4.500l6 6.500',
  back: 'M20 12H5 M11 6l-6.500 6 6.500 6.500',
  bolt: 'M13.500 2.500 5 13.500h6.500L10 21.500 19 10h-6.500Z',
  bounce: 'M3 19c2-9 6-9 8 0 2-13 7-13 10-2 M3 22h18',
  camera: 'M4 8h4l2-3h4.500l1.500 3h4v11.500H4Z M12 10a3.500 3.500 0 1 0 .1 0',
  chest: 'M3 9h18v11H3Z M4 9c0-3 2-4.500 8-4.500s8 1.500 8 4.500 M3 13h18 M10.500 13h3v3h-3Z',
  crown: 'M4 18.500 3 7l5.500 5L12 4.500 15.500 12 21 7l-1 11.500Z',
  crystal: 'M7 4h10l4 5.500L12 21 3 9.500Z M3 9.500h18 M9 9.500 12 21l3-11.500',
  fairy:
    'M12 8v11 M12 5.500a1.600 1.600 0 1 0 .1 0 M11 11C5 4 2 9 4.500 12s5 2 6.500 1 M13 11c6-7 9-2 6.500 1s-5 2-6.500 1',
  flame:
    'M12 2.500c1 3.500 5.500 5.500 5.500 11a5.500 5.500 0 0 1-11 0c0-3 1.500-5 2.500-6 .5 1.800 1.800 2 2 2 0-2.500.5-4.500 1-7Z M12 19c1.600 0 2.500-1.200 2.500-2.600 0-1.800-2.500-3.400-2.500-3.400s-2.500 1.600-2.500 3.400C9.500 17.800 10.400 19 12 19Z',
  ghost:
    'M5.500 20V11a6.500 6.500 0 0 1 13 0v9l-2.200-1.800L14 20l-2-1.800L10 20l-2.300-1.800Z M9.500 10.500v1 M14.500 10.500v1',
  gift: 'M4 10h16v10.500H4Z M3 7h18v3H3Z M12 7v13.500 M12 7C8 7 6 3 9 3s3 4 3 4 0-4 3-4 1 4-3 4',
  key: 'M8 8.500a4 4 0 1 0 .1 0 M11 12.500l9 8 M16 17l2.500-2.500 M19 19.500l2-2',
  leaf: 'M5 19C4 9 11 4 20 4.500 20.500 14 15 20 5 19Z M5 19 15 9.500',
  monster:
    'M5 20V11c0-9 14-9 14 0v9l-3.500-2.500L12 20l-3.500-2.500Z M9 10.500v1 M15 10.500v1 M9.500 14.500h5',
  moon: 'M15 3.500c-7 0-11 5-10 10.500 1.500 7 11 9 15 2.500-8 1-11.500-7-5-13Z',
  note: 'M9 18V5l10-2v12.500 M9 18a2.500 2 0 1 1-.1-.1 M19 15.500a2.500 2 0 1 1-.1-.1',
  paw: 'M12 13c-3 0-6 4.500-4 6.500s3-.5 4-.5 2 2.500 4 .500-1-6.500-4-6.500Z M5.500 10.500v1 M9.500 6v1.500 M14.500 6v1.500 M18.500 10.500v1',
  play: 'M7 4.500 19.500 12 7 19.500Z',
  replay: 'M5 9c3-7 15-6 15 3s-11 11-15 4 M4 3.500 5 9.500l6-1',
  snow: 'M12 3v18 M4 7.500l16 9 M20 7.500l-16 9',
  soundOff: 'M4 9.500h4l5-4.500v14l-5-4.500H4Z M16.500 9.500l5 5 M21.500 9.500l-5 5',
  soundOn:
    'M4 9.500h4l5-4.500v14l-5-4.500H4Z M16.500 9c2 2 2 4 0 6 M19 6.500c3.500 3.500 3.500 7.500 0 11',
  star: 'M12 3l2.700 5.800 6.300.8-4.600 4.400 1.200 6.500L12 17.200l-5.600 3.300 1.200-6.500L3 9.600l6.300-.8Z',
  sun: 'M12 7.500a4.500 4.500 0 1 0 .1 0 M12 2v2.500 M12 19.500V22 M2 12h2.500 M19.500 12H22 M5 5l1.800 1.800 M17.200 17.200 19 19 M19 5l-1.800 1.800 M6.800 17.200 5 19',
  torch: 'M8 3h8v4l-2 3v11h-4V10L8 7Z M8 7h8 M12 12.500v2',
  tomato: 'M12 7.500c-10-2-11 13 0 13s10-15 0-13 M12 7.500V3.500 M12 7.500 8 5 M12 7.500 16.500 5',
  rain: 'M7 13c-5 0-4-7 1-6 1-5 9-4.500 9 .500 5-.5 5 5.500 0 5.500Z M8 16.500 7 20 M13 16.500 12 20 M18 16.500 17 20',
  wand: 'M4 20 14 10 M17 2.500l1.300 3.200 3.200 1.300-3.200 1.300L17 11.500l-1.300-3.200L12.500 7l3.200-1.300Z'
} as const

export type IconName = keyof typeof ICON_PATHS

/** Inline SVG icon that inherits the surrounding text color. */
export function createIcon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', `0 0 ${String(ICON_VIEW_SIZE)} ${String(ICON_VIEW_SIZE)}`)
  svg.setAttribute('class', 'hand-icon')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', ICON_PATHS[name])
  path.setAttribute('fill', 'none')
  path.setAttribute('stroke', 'currentColor')
  path.setAttribute('stroke-width', String(ICON_LINE_WIDTH))
  path.setAttribute('stroke-linecap', 'round')
  path.setAttribute('stroke-linejoin', 'round')
  svg.append(path)
  return svg
}

/** Replaces an element's content with an icon followed by its label. */
export function setIconLabel(element: Element, name: IconName, label: string): void {
  const text = document.createElement('span')
  text.textContent = label
  element.replaceChildren(createIcon(name), text)
}

/** Strokes an icon centered on (x, y) onto a canvas. */
export function drawIcon(
  ctx: CanvasRenderingContext2D,
  name: IconName,
  x: number,
  y: number,
  sizePx: number,
  color: string
): void {
  const scale = sizePx / ICON_VIEW_SIZE
  ctx.save()
  ctx.translate(x - sizePx / 2, y - sizePx / 2)
  ctx.scale(scale, scale)
  ctx.strokeStyle = color
  ctx.lineWidth = ICON_LINE_WIDTH
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.stroke(new Path2D(ICON_PATHS[name]))
  ctx.restore()
}
