// Pure math, layout geometry, hit-testing, and cave D-pad pulse state for multi-touch controls.

export type SafeAreaInsets = {
  top: number
  right: number
  bottom: number
  left: number
}

export type CaveDpadDirection = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'

export type CircleButtonLayout = {
  cx: number
  cy: number
  radius: number
}

export type DpadButtonLayout = {
  dir: CaveDpadDirection
  x: number
  y: number
  size: number
  angle: number
}

export type TouchControlsLayout = {
  attack: CircleButtonLayout
  mount: CircleButtonLayout
  dpad: DpadButtonLayout[]
  dpadCard: { x: number; y: number; w: number; h: number }
}

export type TouchOverlayState = {
  active: boolean
  joystickActive: boolean
  joystickAnchorX: number
  joystickAnchorY: number
  joystickCurrentX: number
  joystickCurrentY: number
  attackPressed: boolean
  mountPressed: boolean
  activeDpadDir: CaveDpadDirection | null
}

export type JoystickVector = {
  moveX: number
  moveY: number
  throttle: number
  clampedDx: number
  clampedDy: number
  inDeadzone: boolean
}

export type CaveDpadState = {
  heldPointers: Map<number, CaveDpadDirection>
  activeDir: CaveDpadDirection | null
  pulseTimerSec: number
}

export const STEER_EASE_EXPONENT = 1.35
export const STEER_SPEED_SCALE_MAX = 0.78

export const JOYSTICK_OUTER_RADIUS_PX = 72
export const JOYSTICK_DEADZONE_RADIUS_PX = 20
export const JOYSTICK_KNOB_RADIUS_PX = 24

export const ATTACK_BTN_RADIUS_PX = 34
export const MOUNT_BTN_RADIUS_PX = 29

export const DPAD_BTN_SIZE_PX = 56
export const DPAD_BTN_GAP_PX = 8
export const DPAD_MIN_PULSE_SEC = 0.12

export const ZERO_SAFE_AREA_INSETS: SafeAreaInsets = {
  bottom: 0,
  left: 0,
  right: 0,
  top: 0
}

/** Shared ease-in steering throttle curve used by both trackpad capture and ghost joystick. */
export function computeEaseThrottle(rawThrottle: number): number {
  const clamped = Math.max(0, Math.min(1, rawThrottle))
  return Math.pow(clamped, STEER_EASE_EXPONENT) * STEER_SPEED_SCALE_MAX
}

export function createTouchOverlayState(active = false): TouchOverlayState {
  return {
    active,
    activeDpadDir: null,
    attackPressed: false,
    joystickActive: false,
    joystickAnchorX: 0,
    joystickAnchorY: 0,
    joystickCurrentX: 0,
    joystickCurrentY: 0,
    mountPressed: false
  }
}

/** Converts a ghost joystick drag vector into normalized damped movement matching trackpad steering. */
export function computeJoystickVector(
  anchorX: number,
  anchorY: number,
  currentX: number,
  currentY: number
): JoystickVector {
  const dx = currentX - anchorX
  const dy = currentY - anchorY
  const dist = Math.hypot(dx, dy)

  if (dist <= JOYSTICK_DEADZONE_RADIUS_PX || dist === 0) {
    return {
      clampedDx: dx,
      clampedDy: dy,
      inDeadzone: true,
      moveX: 0,
      moveY: 0,
      throttle: 0
    }
  }

  const clampedDist = Math.min(JOYSTICK_OUTER_RADIUS_PX, dist)
  const clampedDx = (dx / dist) * clampedDist
  const clampedDy = (dy / dist) * clampedDist
  const rawThrottle =
    (dist - JOYSTICK_DEADZONE_RADIUS_PX) / (JOYSTICK_OUTER_RADIUS_PX - JOYSTICK_DEADZONE_RADIUS_PX)
  const throttle = computeEaseThrottle(rawThrottle)

  return {
    clampedDx,
    clampedDy,
    inDeadzone: false,
    moveX: (dx / dist) * throttle,
    moveY: (dy / dist) * throttle,
    throttle
  }
}

/** Computes touch button and cave D-pad hitboxes respecting viewport safe-area insets. */
export function computeTouchControlsLayout(
  viewW: number,
  viewH: number,
  insets: SafeAreaInsets = ZERO_SAFE_AREA_INSETS,
  inCave = false
): TouchControlsLayout {
  const rightPad = Math.max(18, insets.right + 16)
  const bottomPad = Math.max(20, insets.bottom + 18)
  const attackCx = viewW - rightPad - ATTACK_BTN_RADIUS_PX
  // On very narrow portrait phones inside the geode, lift the attack button clear of the D-pad.
  const attackLiftY = inCave && viewW < 400 ? 54 : 0
  const attackCy = viewH - bottomPad - ATTACK_BTN_RADIUS_PX - attackLiftY

  const mountCx = attackCx - ATTACK_BTN_RADIUS_PX - 16 - MOUNT_BTN_RADIUS_PX
  const mountCy = attackCy - 22

  const size = DPAD_BTN_SIZE_PX
  const gap = DPAD_BTN_GAP_PX
  const cardPad = 10
  const dpadGroupW = size * 3 + gap * 2
  const dpadBottomY = viewH - Math.max(16, insets.bottom + 14)
  // On mobile landscape inside the geode, dock the D-pad at bottom-right so the central path stays clear.
  const isLandscapeCave = inCave && viewW > viewH && viewH < 520
  const centerX = isLandscapeCave ? viewW - rightPad - cardPad - dpadGroupW / 2 : viewW / 2
  const rowBottomY = dpadBottomY - size
  const rowTopY = rowBottomY - gap - size

  const dpad: DpadButtonLayout[] = [
    { angle: -Math.PI / 2, dir: 'ArrowUp', size, x: centerX - size / 2, y: rowTopY },
    { angle: Math.PI, dir: 'ArrowLeft', size, x: centerX - size * 1.5 - gap, y: rowBottomY },
    { angle: Math.PI / 2, dir: 'ArrowDown', size, x: centerX - size / 2, y: rowBottomY },
    { angle: 0, dir: 'ArrowRight', size, x: centerX + size / 2 + gap, y: rowBottomY }
  ]

  const dpadCard = {
    h: size * 2 + gap + cardPad * 2,
    w: dpadGroupW + cardPad * 2,
    x: centerX - dpadGroupW / 2 - cardPad,
    y: rowTopY - cardPad
  }

  return {
    attack: { cx: attackCx, cy: attackCy, radius: ATTACK_BTN_RADIUS_PX },
    dpad,
    dpadCard,
    mount: { cx: mountCx, cy: mountCy, radius: MOUNT_BTN_RADIUS_PX }
  }
}

export function hitTestCircle(x: number, y: number, btn: CircleButtonLayout, padPx = 8): boolean {
  return Math.hypot(x - btn.cx, y - btn.cy) <= btn.radius + padPx
}

export function hitTestDpad(
  x: number,
  y: number,
  dpad: readonly DpadButtonLayout[],
  padPx = 4
): CaveDpadDirection | null {
  for (const btn of dpad) {
    if (
      x >= btn.x - padPx &&
      x <= btn.x + btn.size + padPx &&
      y >= btn.y - padPx &&
      y <= btn.y + btn.size + padPx
    ) {
      return btn.dir
    }
  }
  return null
}

export function createCaveDpadState(): CaveDpadState {
  return {
    activeDir: null,
    heldPointers: new Map(),
    pulseTimerSec: 0
  }
}

export function pressDpadPointer(
  state: CaveDpadState,
  pointerId: number,
  dir: CaveDpadDirection
): CaveDpadDirection {
  state.heldPointers.set(pointerId, dir)
  state.activeDir = dir
  state.pulseTimerSec = DPAD_MIN_PULSE_SEC
  return dir
}

export function releaseDpadPointer(
  state: CaveDpadState,
  pointerId: number
): CaveDpadDirection | null {
  state.heldPointers.delete(pointerId)
  if (state.heldPointers.size > 0) {
    let last: CaveDpadDirection | null = null
    for (const dir of state.heldPointers.values()) {
      last = dir
    }
    state.activeDir = last
  }
  // When no pointer remains held, keep activeDir until pulseTimerSec elapses for crisp taps.
  return state.activeDir
}

export function clearCaveDpad(state: CaveDpadState): void {
  state.heldPointers.clear()
  state.activeDir = null
  state.pulseTimerSec = 0
}

export function stepCaveDpad(state: CaveDpadState, dtSec: number): CaveDpadDirection | null {
  if (state.pulseTimerSec > 0) {
    state.pulseTimerSec = Math.max(0, state.pulseTimerSec - Math.max(0, dtSec))
  }
  if (state.heldPointers.size === 0 && state.pulseTimerSec <= 0) {
    state.activeDir = null
  }
  return state.activeDir
}

/** Reads CSS env(safe-area-inset-*) values once on mount/resize for canvas HUD placement. */
export function readSafeAreaInsets(): SafeAreaInsets {
  if (typeof document === 'undefined') {
    return { ...ZERO_SAFE_AREA_INSETS }
  }
  const probe = document.createElement('div')
  probe.style.position = 'fixed'
  probe.style.inset = '0'
  probe.style.paddingTop = 'env(safe-area-inset-top, 0px)'
  probe.style.paddingRight = 'env(safe-area-inset-right, 0px)'
  probe.style.paddingBottom = 'env(safe-area-inset-bottom, 0px)'
  probe.style.paddingLeft = 'env(safe-area-inset-left, 0px)'
  probe.style.visibility = 'hidden'
  probe.style.pointerEvents = 'none'
  document.body.append(probe)
  const styles = window.getComputedStyle(probe)
  const insets: SafeAreaInsets = {
    bottom: Number.parseFloat(styles.paddingBottom) || 0,
    left: Number.parseFloat(styles.paddingLeft) || 0,
    right: Number.parseFloat(styles.paddingRight) || 0,
    top: Number.parseFloat(styles.paddingTop) || 0
  }
  probe.remove()
  return insets
}
