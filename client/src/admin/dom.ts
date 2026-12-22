// Minimal typed DOM creation helpers so admin views stay XSS-safe without innerHTML.

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) {
    node.className = className
  }
  if (text !== undefined) {
    node.textContent = text
  }
  return node
}

export function clearAndAppend(container: HTMLElement, ...children: Node[]): void {
  container.replaceChildren(...children)
}

const BADGE_COLORS = [
  '#f5b700',
  '#38a169',
  '#3182ce',
  '#dd6b20',
  '#d53f8c',
  '#805ad5',
  '#00b5d8'
] as const

export function pickInitialColor(seed: string): string {
  let hash = 0
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0
  }
  const index = Math.abs(hash) % BADGE_COLORS.length
  return BADGE_COLORS[index] ?? BADGE_COLORS[0]
}

export function getInitial(name: string): string {
  const trimmed = name.trim()
  return trimmed.length > 0 ? trimmed.charAt(0).toUpperCase() : '?'
}
