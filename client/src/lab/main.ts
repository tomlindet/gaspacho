// Interactive Rough.js visual tuning lab (/lab/) rendering live previews of Gaspacho's HUD & world shapes.
import type { Options as RoughOptions } from 'roughjs/bin/core'

import { FR } from '@gaspacho/shared'
import rough from 'roughjs'

import { drawIcon, HAND_FONT, type IconName } from '../hand-drawn.ts'
import './lab.css'

const INK_HEX = '#2b292d'
const BOIL_FPS_MS = 250

const FILL_STYLES = [
  'hachure',
  'solid',
  'zigzag',
  'cross-hatch',
  'dots',
  'dashed',
  'zigzag-line'
] as const

type FillStyleOption = (typeof FILL_STYLES)[number]

type LabParams = {
  roughness: number
  bowing: number
  strokeWidth: number
  fillStyle: FillStyleOption
  fillWeight: number
  hachureAngle: number
  hachureGap: number
  curveStepCount: number
  seed: number
  disableMultiStroke: boolean
  disableMultiStrokeFill: boolean
  boilAnimate: boolean
}

const DEFAULT_PARAMS: LabParams = {
  boilAnimate: false,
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
  strokeWidth: 2.6
}

const PRESETS: readonly { label: string; params: Partial<LabParams> }[] = [
  {
    label: FR.lab.presetMarker,
    params: { ...DEFAULT_PARAMS }
  },
  {
    label: FR.lab.presetPencil,
    params: {
      bowing: 1.8,
      disableMultiStroke: false,
      fillStyle: 'hachure',
      fillWeight: 1.1,
      hachureAngle: -35,
      hachureGap: 5,
      roughness: 1.7,
      strokeWidth: 2
    }
  },
  {
    label: FR.lab.presetSketch,
    params: {
      bowing: 2.6,
      disableMultiStroke: false,
      fillStyle: 'zigzag',
      fillWeight: 1.6,
      hachureAngle: -55,
      hachureGap: 6.5,
      roughness: 2.4,
      strokeWidth: 2.4
    }
  },
  {
    label: FR.lab.presetSolid,
    params: {
      bowing: 1.2,
      disableMultiStroke: false,
      fillStyle: 'solid',
      fillWeight: 2,
      roughness: 1.1,
      strokeWidth: 2.8
    }
  }
]

type PreviewSection = {
  title: string
  width: number
  height: number
  render: (
    ctx: CanvasRenderingContext2D,
    rc: ReturnType<typeof rough.canvas>,
    baseOpts: RoughOptions
  ) => void
}

function buildRoughOptions(params: LabParams, seedOffset: number): RoughOptions {
  return {
    bowing: params.bowing,
    curveStepCount: params.curveStepCount,
    disableMultiStroke: params.disableMultiStroke,
    disableMultiStrokeFill: params.disableMultiStrokeFill,
    fillStyle: params.fillStyle,
    fillWeight: params.fillWeight,
    hachureAngle: params.hachureAngle,
    hachureGap: params.hachureGap,
    roughness: params.roughness,
    seed: params.seed + seedOffset,
    stroke: INK_HEX,
    strokeWidth: params.strokeWidth
  }
}

function withFill(base: RoughOptions, fill: string, extra?: Partial<RoughOptions>): RoughOptions {
  return { ...base, fill, ...extra }
}

const PREVIEW_SECTIONS: readonly PreviewSection[] = [
  {
    height: 110,
    render(ctx, rc, base) {
      // Day bar track & fill
      rc.rectangle(24, 42, 412, 26, withFill(base, '#fffdf7'))
      rc.rectangle(28, 46, 260, 18, withFill(base, '#ffd43b', { stroke: 'transparent' }))
      // Smiling sun sliding on the bar
      const sunX = 286
      const sunY = 55
      rc.circle(sunX, sunY, 34, withFill(base, '#ffd43b'))
      const rays = 8
      for (let i = 0; i < rays; i++) {
        const a = (i * Math.PI * 2) / rays
        rc.line(
          sunX + Math.cos(a) * 21,
          sunY + Math.sin(a) * 21,
          sunX + Math.cos(a) * 28,
          sunY + Math.sin(a) * 28,
          base
        )
      }
      ctx.fillStyle = INK_HEX
      ctx.beginPath()
      ctx.arc(sunX - 5, sunY - 2, 2.2, 0, Math.PI * 2)
      ctx.arc(sunX + 5, sunY - 2, 2.2, 0, Math.PI * 2)
      ctx.fill()
      rc.arc(sunX, sunY + 2, 13, 10, 0.15 * Math.PI, 0.85 * Math.PI, false, base)
    },
    title: FR.lab.sectionDayBar,
    width: 460
  },
  {
    height: 150,
    render(ctx, rc, base) {
      // Giga-Boss health bar pill
      rc.rectangle(24, 24, 412, 46, withFill(base, '#fffdf7'))
      drawIcon(ctx, 'crown', 52, 47, 26, INK_HEX)
      for (let i = 0; i < 10; i++) {
        const filled = i < 7
        rc.circle(
          92 + i * 34,
          47,
          19,
          withFill(base, filled ? '#df3b2c' : '#e6dfd0', {
            strokeWidth: Math.max(1.5, (base.strokeWidth ?? 2.5) * 0.8)
          })
        )
      }

      // Floating regular enemy HP pips below
      for (let i = 0; i < 4; i++) {
        rc.circle(176 + i * 32, 110, 16, withFill(base, i < 3 ? '#ff6b6b' : '#ffffff'))
      }
    },
    title: FR.lab.sectionBossHp,
    width: 460
  },
  {
    height: 170,
    render(ctx, rc, base) {
      const badges: readonly { color: string; icon: IconName; label: string; x: number }[] = [
        { color: '#ec88b2', icon: 'fairy', label: FR.arcade.story.wayfinderFairy, x: 66 },
        { color: '#7e3b8c', icon: 'wand', label: FR.arcade.story.wayfinderMagician, x: 172 },
        { color: '#1f8a7b', icon: 'crystal', label: FR.arcade.story.wayfinderCave, x: 278 },
        { color: '#f5c423', icon: 'bolt', label: FR.arcade.story.wayfinderPedestal, x: 384 }
      ]
      ctx.font = `16px ${HAND_FONT}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'

      for (const b of badges) {
        rc.polygon(
          [
            [b.x + 42, 62],
            [b.x + 24, 51],
            [b.x + 24, 73]
          ],
          withFill(base, b.color)
        )
        rc.circle(b.x, 62, 60, withFill(base, '#fffdf7'))
        rc.circle(b.x, 62, 48, { ...base, stroke: b.color })
        drawIcon(ctx, b.icon, b.x, 62, 28, INK_HEX)
        rc.rectangle(b.x - 40, 108, 80, 26, withFill(base, '#fffdf7'))
        ctx.fillStyle = INK_HEX
        ctx.fillText(b.label, b.x, 121)
      }
    },
    title: FR.lab.sectionBadges,
    width: 460
  },
  {
    height: 190,
    render(ctx, rc, base) {
      // Crystal Pedestal
      rc.ellipse(150, 146, 176, 56, {
        ...base,
        fill: 'rgba(245, 196, 35, 0.28)',
        stroke: '#f5c423'
      })
      rc.rectangle(108, 122, 84, 24, withFill(base, '#e8dec6'))
      rc.rectangle(122, 84, 56, 38, withFill(base, '#fffdf7'))
      rc.rectangle(114, 68, 72, 16, withFill(base, '#f5c423'))
      drawIcon(ctx, 'crystal', 150, 42, 34, '#1f8a7b')

      // Golden Crown
      rc.polygon(
        [
          [292, 134],
          [300, 76],
          [326, 104],
          [346, 58],
          [366, 104],
          [392, 76],
          [400, 134]
        ],
        withFill(base, '#f5c423')
      )
      rc.circle(346, 114, 16, withFill(base, '#df3b2c'))
    },
    title: FR.lab.sectionPedestal,
    width: 460
  },
  {
    height: 140,
    render(ctx, rc, base) {
      const powers: readonly { color: string; icon: IconName }[] = [
        { color: '#ff6b35', icon: 'flame' },
        { color: '#4dabf7', icon: 'snow' },
        { color: '#b197fc', icon: 'ghost' },
        { color: '#ffd43b', icon: 'bolt' },
        { color: '#69db7c', icon: 'bounce' },
        { color: '#ec88b2', icon: 'fairy' }
      ]
      powers.forEach((p, idx) => {
        const cx = 48 + idx * 72
        rc.circle(cx, 70, 56, withFill(base, '#fffdf7'))
        rc.arc(cx, 70, 44, 44, -Math.PI / 2, Math.PI * 1.1, false, {
          ...base,
          stroke: p.color,
          strokeWidth: (base.strokeWidth ?? 2.6) + 1.5
        })
        drawIcon(ctx, p.icon, cx, 70, 26, INK_HEX)
      })
    },
    title: FR.lab.sectionPowers,
    width: 460
  },
  {
    height: 170,
    render(ctx, rc, base) {
      // 5-point Star
      const starPts: [number, number][] = Array.from({ length: 10 }, (_, i) => {
        const r = i % 2 === 0 ? 40 : 18
        const a = (i * Math.PI) / 5 - Math.PI / 2
        return [68 + Math.cos(a) * r, 86 + Math.sin(a) * r]
      })
      rc.polygon(starPts, withFill(base, '#ffd43b'))

      // 7-point Comic Burst
      const burstPts: [number, number][] = Array.from({ length: 14 }, (_, i) => {
        const r = i % 2 === 0 ? 44 : 22
        const a = (i * Math.PI) / 7
        return [186 + Math.cos(a) * r, 86 + Math.sin(a) * r]
      })
      rc.polygon(burstPts, withFill(base, '#ff6b6b'))

      // Cute Poop
      const px = 304
      const py = 92
      rc.ellipse(px, py + 22, 68, 30, withFill(base, '#7c4a26'))
      rc.ellipse(px, py + 2, 52, 26, withFill(base, '#7c4a26'))
      rc.polygon(
        [
          [px - 18, py - 10],
          [px, py - 42],
          [px + 18, py - 10]
        ],
        withFill(base, '#7c4a26')
      )
      ctx.fillStyle = '#fffdf7'
      ctx.beginPath()
      ctx.arc(px - 10, py + 2, 6, 0, Math.PI * 2)
      ctx.arc(px + 10, py + 2, 6, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = INK_HEX
      ctx.beginPath()
      ctx.arc(px - 9, py + 2, 2.8, 0, Math.PI * 2)
      ctx.arc(px + 11, py + 2, 2.8, 0, Math.PI * 2)
      ctx.fill()

      // Confetti cluster
      rc.rectangle(386, 46, 22, 12, withFill(base, '#4dabf7'))
      rc.rectangle(404, 82, 22, 12, withFill(base, '#69db7c'))
      rc.circle(394, 118, 16, withFill(base, '#f783ac'))
    },
    title: FR.lab.sectionParticles,
    width: 460
  },
  {
    height: 155,
    render(_ctx, rc, base) {
      // 4-key cave arrow cluster
      const drawKey = (x: number, y: number, active: boolean, arrow: [number, number][]) => {
        rc.rectangle(x, y, 44, 44, withFill(base, active ? '#ffd43b' : '#fffdf7'))
        rc.polygon(arrow, withFill(base, INK_HEX, { fillStyle: 'solid' }))
      }
      drawKey(88, 24, true, [
        [110, 35],
        [99, 51],
        [121, 51]
      ])
      drawKey(36, 76, false, [
        [47, 98],
        [63, 87],
        [63, 109]
      ])
      drawKey(88, 76, false, [
        [110, 109],
        [99, 93],
        [121, 93]
      ])
      drawKey(140, 76, false, [
        [173, 98],
        [157, 87],
        [157, 109]
      ])

      // Captured pointer cartoon arrowhead + deadzone circle
      rc.circle(336, 78, 112, { ...base, stroke: 'rgba(43, 41, 45, 0.35)' })
      rc.circle(336, 78, 36, { ...base, fill: 'rgba(255, 253, 247, 0.7)' })
      rc.polygon(
        [
          [392, 78],
          [358, 62],
          [366, 78],
          [358, 94]
        ],
        withFill(base, '#f5c423')
      )
    },
    title: FR.lab.sectionControls,
    width: 460
  }
]

function mountLab(): void {
  const root = document.querySelector<HTMLElement>('#lab-root')
  if (!root) return

  const params: LabParams = { ...DEFAULT_PARAMS }
  let boilTick = 0

  const sidebar = document.createElement('aside')
  sidebar.className = 'lab-sidebar'

  const header = document.createElement('header')
  header.className = 'lab-header'
  const backLink = document.createElement('a')
  backLink.className = 'lab-back-link'
  backLink.href = '/'
  backLink.textContent = `← ${FR.lab.backToGame}`
  const title = document.createElement('h1')
  title.textContent = FR.lab.title
  const subtitle = document.createElement('p')
  subtitle.className = 'lab-subtitle'
  subtitle.textContent = FR.lab.subtitle
  header.append(backLink, title, subtitle)

  const presetsWrap = document.createElement('div')
  presetsWrap.className = 'lab-presets'
  const controlsWrap = document.createElement('div')
  controlsWrap.className = 'lab-controls'
  const actionsWrap = document.createElement('div')
  actionsWrap.className = 'lab-actions'
  const jsonPreview = document.createElement('pre')
  jsonPreview.className = 'lab-json-preview'

  sidebar.append(header, presetsWrap, controlsWrap, actionsWrap, jsonPreview)

  const gallery = document.createElement('section')
  gallery.className = 'lab-gallery'

  const canvases: { canvas: HTMLCanvasElement; section: PreviewSection }[] = []
  for (const section of PREVIEW_SECTIONS) {
    const card = document.createElement('article')
    card.className = 'lab-card'
    const heading = document.createElement('h2')
    heading.textContent = section.title
    const canvas = document.createElement('canvas')
    canvas.width = section.width * 2
    canvas.height = section.height * 2
    card.append(heading, canvas)
    gallery.append(card)
    canvases.push({ canvas, section })
  }

  root.replaceChildren(sidebar, gallery)

  const syncControlRefs: (() => void)[] = []

  const redrawAll = () => {
    const baseOpts = buildRoughOptions(params, params.boilAnimate ? boilTick : 0)
    for (const { canvas, section } of canvases) {
      const ctx = canvas.getContext('2d')
      if (!ctx) continue
      ctx.save()
      ctx.setTransform(2, 0, 0, 2, 0, 0)
      ctx.clearRect(0, 0, section.width, section.height)
      const rc = rough.canvas(canvas)
      section.render(ctx, rc, baseOpts)
      ctx.restore()
    }
    const exportConfig = {
      bowing: params.bowing,
      curveStepCount: params.curveStepCount,
      disableMultiStroke: params.disableMultiStroke,
      disableMultiStrokeFill: params.disableMultiStrokeFill,
      fillStyle: params.fillStyle,
      fillWeight: params.fillWeight,
      hachureAngle: params.hachureAngle,
      hachureGap: params.hachureGap,
      roughness: params.roughness,
      seed: params.seed,
      strokeWidth: params.strokeWidth
    }
    jsonPreview.textContent = JSON.stringify(exportConfig, null, 2)
  }

  const syncAllControls = () => {
    for (const fn of syncControlRefs) fn()
    redrawAll()
  }

  // Presets
  for (const preset of PRESETS) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'lab-preset-btn'
    btn.textContent = preset.label
    btn.addEventListener('click', () => {
      Object.assign(params, preset.params)
      syncAllControls()
    })
    presetsWrap.append(btn)
  }

  const addSlider = (
    key:
      | 'roughness'
      | 'bowing'
      | 'strokeWidth'
      | 'fillWeight'
      | 'hachureAngle'
      | 'hachureGap'
      | 'curveStepCount'
      | 'seed',
    label: string,
    min: number,
    max: number,
    step: number
  ) => {
    const row = document.createElement('label')
    row.className = 'lab-control'
    const head = document.createElement('div')
    head.className = 'lab-control-head'
    const nameEl = document.createElement('span')
    nameEl.textContent = label
    const valEl = document.createElement('span')
    valEl.className = 'lab-control-value'
    head.append(nameEl, valEl)

    const input = document.createElement('input')
    input.type = 'range'
    input.min = String(min)
    input.max = String(max)
    input.step = String(step)

    const sync = () => {
      input.value = String(params[key])
      valEl.textContent = String(params[key])
    }
    sync()
    syncControlRefs.push(sync)

    input.addEventListener('input', () => {
      params[key] = Number(input.value)
      valEl.textContent = String(params[key])
      redrawAll()
    })

    row.append(head, input)
    controlsWrap.append(row)
  }

  addSlider('roughness', FR.lab.roughness, 0, 4, 0.1)
  addSlider('bowing', FR.lab.bowing, 0, 5, 0.1)
  addSlider('strokeWidth', FR.lab.strokeWidth, 1, 6, 0.25)

  // fillStyle select
  const fillRow = document.createElement('label')
  fillRow.className = 'lab-control'
  const fillHead = document.createElement('div')
  fillHead.className = 'lab-control-head'
  const fillName = document.createElement('span')
  fillName.textContent = FR.lab.fillStyle
  fillHead.append(fillName)
  const fillSelect = document.createElement('select')
  for (const style of FILL_STYLES) {
    const opt = document.createElement('option')
    opt.value = style
    opt.textContent = style
    fillSelect.append(opt)
  }
  const syncFill = () => {
    fillSelect.value = params.fillStyle
  }
  syncFill()
  syncControlRefs.push(syncFill)
  fillSelect.addEventListener('change', () => {
    const chosen = FILL_STYLES.find((s) => s === fillSelect.value)
    if (chosen) {
      params.fillStyle = chosen
      redrawAll()
    }
  })
  fillRow.append(fillHead, fillSelect)
  controlsWrap.append(fillRow)

  addSlider('fillWeight', FR.lab.fillWeight, 0.5, 5, 0.25)
  addSlider('hachureAngle', FR.lab.hachureAngle, -90, 90, 5)
  addSlider('hachureGap', FR.lab.hachureGap, 2, 16, 0.5)
  addSlider('curveStepCount', FR.lab.curveStepCount, 3, 15, 1)
  addSlider('seed', FR.lab.seed, 1, 99, 1)

  const addToggle = (
    key: 'disableMultiStroke' | 'disableMultiStrokeFill' | 'boilAnimate',
    label: string
  ) => {
    const row = document.createElement('label')
    row.className = 'lab-checkbox'
    const box = document.createElement('input')
    box.type = 'checkbox'
    const text = document.createElement('span')
    text.textContent = label
    const sync = () => {
      box.checked = params[key]
    }
    sync()
    syncControlRefs.push(sync)
    box.addEventListener('change', () => {
      params[key] = box.checked
      redrawAll()
    })
    row.append(box, text)
    controlsWrap.append(row)
  }

  addToggle('disableMultiStroke', FR.lab.disableMultiStroke)
  addToggle('disableMultiStrokeFill', FR.lab.disableMultiStrokeFill)
  addToggle('boilAnimate', FR.lab.boilAnimate)

  // Action buttons
  const copyBtn = document.createElement('button')
  copyBtn.type = 'button'
  copyBtn.className = 'lab-action-btn is-primary'
  copyBtn.textContent = FR.lab.copyConfig
  copyBtn.addEventListener('click', () => {
    void navigator.clipboard
      .writeText(jsonPreview.textContent)
      .then(() => {
        copyBtn.textContent = FR.lab.copied
        window.setTimeout(() => {
          copyBtn.textContent = FR.lab.copyConfig
        }, 1600)
      })
      .catch(() => {
        // Clipboard may be unavailable in non-secure contexts; preview remains selectable.
      })
  })

  const rerollBtn = document.createElement('button')
  rerollBtn.type = 'button'
  rerollBtn.className = 'lab-action-btn'
  rerollBtn.textContent = FR.lab.rerollSeed
  rerollBtn.addEventListener('click', () => {
    params.seed = 1 + Math.floor(Math.random() * 99)
    syncAllControls()
  })

  const resetBtn = document.createElement('button')
  resetBtn.type = 'button'
  resetBtn.className = 'lab-action-btn'
  resetBtn.textContent = FR.lab.reset
  resetBtn.addEventListener('click', () => {
    Object.assign(params, DEFAULT_PARAMS)
    syncAllControls()
  })

  actionsWrap.append(copyBtn, rerollBtn, resetBtn)

  window.setInterval(() => {
    if (!params.boilAnimate) return
    boilTick = (boilTick + 1) % 3
    redrawAll()
  }, BOIL_FPS_MS)

  redrawAll()
}

mountLab()
