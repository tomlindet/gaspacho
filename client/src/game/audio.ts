// Tiny procedural Web Audio micro-synth (ZzFX-inspired, zero external files) for playful game SFX.

export type SoundName =
  | 'bouncyHop'
  | 'chaosBurst'
  | 'coinClink'
  | 'enemyHit'
  | 'enemyPop'
  | 'eventFanfare'
  | 'fireBurp'
  | 'foodBouncy'
  | 'foodCrunch'
  | 'foodFire'
  | 'foodFreeze'
  | 'foodGhost'
  | 'foodGiant'
  | 'foodRainbow'
  | 'foodTiny'
  | 'foodTurbo'
  | 'gagBonk'
  | 'iceShatter'
  | 'letterDoink'
  | 'magicChime'
  | 'misfire'
  | 'powerUp'
  | 'sessionEnd'
  | 'shieldClink'
  | 'shootPop'
  | 'sillyHonk'
  | 'stepHop'
  | 'timerWarn'
  | 'weaponSwing'

type ToneSpec = {
  volume: number
  freqStart: number
  freqEnd: number
  durationSec: number
  wave: OscillatorType
  delaySec?: number
  wobbleHz?: number
  wobbleDepth?: number
  noiseMix?: number
}

const MASTER_GAIN = 0.24
const STEP_MIN_GAP_MS = 160

let audioCtx: AudioContext | null = null
let noiseBuffer: AudioBuffer | null = null
let muted = false
let lastStepMs = 0
const muteListeners = new Set<(muted: boolean) => void>()

export function onMuteChange(listener: (muted: boolean) => void): () => void {
  muteListeners.add(listener)
  return () => {
    muteListeners.delete(listener)
  }
}

function notifyMuteListeners(): void {
  for (const listener of muteListeners) {
    listener(muted)
  }
}

export function unlockAudio(): void {
  if (typeof window === 'undefined') return
  if (!audioCtx) {
    const AudioCtor = window.AudioContext
    if (typeof AudioCtor !== 'function') return
    audioCtx = new AudioCtor()
    noiseBuffer = createNoiseBuffer(audioCtx)
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {
      // Ignore autoplay rejections until next user gesture.
    })
  }
}

export function isMuted(): boolean {
  return muted
}

export function setMuted(value: boolean): void {
  if (muted === value) return
  muted = value
  notifyMuteListeners()
}

export function toggleMuted(): boolean {
  muted = !muted
  if (!muted) unlockAudio()
  notifyMuteListeners()
  return muted
}

export function playSound(name: SoundName): void {
  if (muted || audioCtx?.state !== 'running') return
  if (name === 'stepHop') {
    const nowMs = performance.now()
    if (nowMs - lastStepMs < STEP_MIN_GAP_MS) return
    lastStepMs = nowMs
  }
  const specs = SOUND_RECIPES[name]
  const baseTime = audioCtx.currentTime
  for (const spec of specs) {
    triggerTone(audioCtx, spec, baseTime + (spec.delaySec ?? 0))
  }
}

const WOOD_PENTATONIC_HZ = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51] as const
const LULLABY_NOTES_HZ = [659.25, 587.33, 523.25, 440, 392, 440, 523.25] as const

export function playWoodNote(stepIndex: number): void {
  if (muted || audioCtx?.state !== 'running') return
  const freq = WOOD_PENTATONIC_HZ[Math.abs(stepIndex) % WOOD_PENTATONIC_HZ.length] ?? 523.25
  const now = audioCtx.currentTime
  triggerTone(
    audioCtx,
    {
      durationSec: 0.14,
      freqEnd: freq * 0.98,
      freqStart: freq * 1.03,
      volume: 0.52,
      wave: 'triangle'
    },
    now
  )
  triggerTone(
    audioCtx,
    {
      durationSec: 0.045,
      freqEnd: freq * 2,
      freqStart: freq * 2.4,
      noiseMix: 0.25,
      volume: 0.28,
      wave: 'sine'
    },
    now
  )
}

export function playLullabyNote(stepIndex: number): void {
  if (muted || audioCtx?.state !== 'running') return
  const freq = LULLABY_NOTES_HZ[Math.abs(stepIndex) % LULLABY_NOTES_HZ.length] ?? 523.25
  triggerTone(
    audioCtx,
    { durationSec: 0.42, freqEnd: freq, freqStart: freq * 1.005, volume: 0.34, wave: 'sine' },
    audioCtx.currentTime
  )
}

function triggerTone(ctx: AudioContext, spec: ToneSpec, startTime: number): void {
  const endTime = startTime + Math.max(0.02, spec.durationSec)
  const gainNode = ctx.createGain()
  const peak = Math.max(0.001, spec.volume * MASTER_GAIN)
  gainNode.gain.setValueAtTime(0.0001, startTime)
  gainNode.gain.linearRampToValueAtTime(peak, startTime + 0.008)
  gainNode.gain.exponentialRampToValueAtTime(0.0001, endTime)
  gainNode.connect(ctx.destination)

  if ((spec.noiseMix ?? 0) > 0 && noiseBuffer) {
    const noise = ctx.createBufferSource()
    noise.buffer = noiseBuffer
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.setValueAtTime(spec.freqStart, startTime)
    filter.frequency.exponentialRampToValueAtTime(Math.max(80, spec.freqEnd), endTime)
    filter.Q.value = 1.4
    const noiseGain = ctx.createGain()
    noiseGain.gain.value = spec.noiseMix ?? 0.5
    noise.connect(filter)
    filter.connect(noiseGain)
    noiseGain.connect(gainNode)
    noise.start(startTime)
    noise.stop(endTime + 0.02)
  }

  const osc = ctx.createOscillator()
  osc.type = spec.wave
  osc.frequency.setValueAtTime(Math.max(30, spec.freqStart), startTime)
  osc.frequency.exponentialRampToValueAtTime(Math.max(30, spec.freqEnd), endTime)

  if (spec.wobbleHz && spec.wobbleDepth) {
    const lfo = ctx.createOscillator()
    const lfoGain = ctx.createGain()
    lfo.frequency.value = spec.wobbleHz
    lfoGain.gain.value = spec.wobbleDepth
    lfo.connect(lfoGain)
    lfoGain.connect(osc.frequency)
    lfo.start(startTime)
    lfo.stop(endTime + 0.02)
  }

  osc.connect(gainNode)
  osc.start(startTime)
  osc.stop(endTime + 0.02)
}

function createNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const sampleCount = Math.floor(ctx.sampleRate * 0.4)
  const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < sampleCount; i++) {
    data[i] = Math.random() * 2 - 1
  }
  return buffer
}

const SOUND_RECIPES: Record<SoundName, readonly ToneSpec[]> = {
  bouncyHop: [
    {
      durationSec: 0.14,
      freqEnd: 460,
      freqStart: 190,
      volume: 0.34,
      wave: 'sine',
      wobbleDepth: 34,
      wobbleHz: 26
    }
  ],
  chaosBurst: [
    {
      durationSec: 0.34,
      freqEnd: 52,
      freqStart: 145,
      noiseMix: 0.45,
      volume: 0.72,
      wave: 'sawtooth',
      wobbleDepth: 48,
      wobbleHz: 26
    },
    {
      delaySec: 0.14,
      durationSec: 0.24,
      freqEnd: 540,
      freqStart: 180,
      volume: 0.5,
      wave: 'sine',
      wobbleDepth: 65,
      wobbleHz: 18
    }
  ],
  coinClink: [
    { durationSec: 0.11, freqEnd: 1050, freqStart: 980, volume: 0.65, wave: 'triangle' },
    {
      delaySec: 0.07,
      durationSec: 0.28,
      freqEnd: 1580,
      freqStart: 1480,
      volume: 0.72,
      wave: 'sine'
    }
  ],
  enemyHit: [
    { durationSec: 0.13, freqEnd: 110, freqStart: 290, noiseMix: 0.2, volume: 0.7, wave: 'square' }
  ],
  enemyPop: [
    { durationSec: 0.1, freqEnd: 680, freqStart: 240, volume: 0.55, wave: 'sine' },
    {
      delaySec: 0.06,
      durationSec: 0.18,
      freqEnd: 920,
      freqStart: 420,
      volume: 0.45,
      wave: 'triangle'
    }
  ],
  eventFanfare: [
    { durationSec: 0.12, freqEnd: 523, freqStart: 523, volume: 0.55, wave: 'triangle' },
    {
      delaySec: 0.1,
      durationSec: 0.12,
      freqEnd: 659,
      freqStart: 659,
      volume: 0.55,
      wave: 'triangle'
    },
    { delaySec: 0.2, durationSec: 0.26, freqEnd: 784, freqStart: 784, volume: 0.65, wave: 'sine' }
  ],
  fireBurp: [
    {
      durationSec: 0.14,
      freqEnd: 160,
      freqStart: 520,
      noiseMix: 0.65,
      volume: 0.44,
      wave: 'sawtooth'
    }
  ],
  foodBouncy: [
    {
      durationSec: 0.18,
      freqEnd: 520,
      freqStart: 170,
      volume: 0.62,
      wave: 'sine',
      wobbleDepth: 48,
      wobbleHz: 22
    },
    {
      delaySec: 0.13,
      durationSec: 0.22,
      freqEnd: 740,
      freqStart: 280,
      volume: 0.56,
      wave: 'triangle',
      wobbleDepth: 55,
      wobbleHz: 24
    }
  ],
  foodCrunch: [
    {
      durationSec: 0.08,
      freqEnd: 700,
      freqStart: 1800,
      noiseMix: 0.85,
      volume: 0.55,
      wave: 'triangle'
    },
    {
      delaySec: 0.09,
      durationSec: 0.1,
      freqEnd: 520,
      freqStart: 1400,
      noiseMix: 0.85,
      volume: 0.5,
      wave: 'triangle'
    }
  ],
  foodFire: [
    {
      durationSec: 0.22,
      freqEnd: 180,
      freqStart: 640,
      noiseMix: 0.72,
      volume: 0.62,
      wave: 'sawtooth',
      wobbleDepth: 38,
      wobbleHz: 18
    },
    {
      delaySec: 0.08,
      durationSec: 0.24,
      freqEnd: 920,
      freqStart: 320,
      volume: 0.52,
      wave: 'triangle'
    }
  ],
  foodFreeze: [
    { durationSec: 0.16, freqEnd: 1320, freqStart: 1180, volume: 0.48, wave: 'sine' },
    {
      delaySec: 0.07,
      durationSec: 0.2,
      freqEnd: 1760,
      freqStart: 1560,
      volume: 0.46,
      wave: 'triangle'
    },
    {
      delaySec: 0.15,
      durationSec: 0.34,
      freqEnd: 2093,
      freqStart: 1960,
      noiseMix: 0.15,
      volume: 0.42,
      wave: 'sine'
    }
  ],
  foodGhost: [
    {
      durationSec: 0.28,
      freqEnd: 460,
      freqStart: 660,
      volume: 0.54,
      wave: 'sine',
      wobbleDepth: 42,
      wobbleHz: 8
    },
    {
      delaySec: 0.2,
      durationSec: 0.32,
      freqEnd: 340,
      freqStart: 540,
      volume: 0.48,
      wave: 'triangle',
      wobbleDepth: 48,
      wobbleHz: 7
    }
  ],
  foodGiant: [
    { durationSec: 0.2, freqEnd: 140, freqStart: 95, volume: 0.72, wave: 'sawtooth' },
    {
      delaySec: 0.12,
      durationSec: 0.28,
      freqEnd: 260,
      freqStart: 110,
      noiseMix: 0.25,
      volume: 0.68,
      wave: 'square'
    }
  ],
  foodRainbow: [
    { durationSec: 0.1, freqEnd: 523, freqStart: 523, volume: 0.46, wave: 'triangle' },
    { delaySec: 0.06, durationSec: 0.1, freqEnd: 659, freqStart: 659, volume: 0.48, wave: 'sine' },
    {
      delaySec: 0.12,
      durationSec: 0.1,
      freqEnd: 784,
      freqStart: 784,
      volume: 0.5,
      wave: 'triangle'
    },
    {
      delaySec: 0.18,
      durationSec: 0.12,
      freqEnd: 1046,
      freqStart: 1046,
      volume: 0.54,
      wave: 'sine'
    },
    {
      delaySec: 0.25,
      durationSec: 0.24,
      freqEnd: 1318,
      freqStart: 1175,
      volume: 0.56,
      wave: 'sine'
    }
  ],
  foodTiny: [
    { durationSec: 0.09, freqEnd: 1350, freqStart: 540, volume: 0.5, wave: 'sine' },
    {
      delaySec: 0.07,
      durationSec: 0.14,
      freqEnd: 1850,
      freqStart: 980,
      volume: 0.48,
      wave: 'triangle',
      wobbleDepth: 36,
      wobbleHz: 28
    }
  ],
  foodTurbo: [
    {
      durationSec: 0.18,
      freqEnd: 980,
      freqStart: 220,
      noiseMix: 0.42,
      volume: 0.58,
      wave: 'sawtooth'
    },
    { delaySec: 0.1, durationSec: 0.22, freqEnd: 1480, freqStart: 620, volume: 0.54, wave: 'sine' }
  ],
  gagBonk: [
    {
      durationSec: 0.12,
      freqEnd: 130,
      freqStart: 360,
      noiseMix: 0.3,
      volume: 0.72,
      wave: 'square'
    },
    {
      delaySec: 0.06,
      durationSec: 0.34,
      freqEnd: 740,
      freqStart: 190,
      volume: 0.62,
      wave: 'sine',
      wobbleDepth: 55,
      wobbleHz: 20
    }
  ],
  iceShatter: [
    {
      durationSec: 0.1,
      freqEnd: 1400,
      freqStart: 2600,
      noiseMix: 0.55,
      volume: 0.5,
      wave: 'triangle'
    },
    { delaySec: 0.04, durationSec: 0.14, freqEnd: 960, freqStart: 2100, volume: 0.42, wave: 'sine' }
  ],
  letterDoink: [
    {
      durationSec: 0.2,
      freqEnd: 680,
      freqStart: 320,
      volume: 0.48,
      wave: 'triangle',
      wobbleDepth: 35,
      wobbleHz: 24
    }
  ],
  magicChime: [
    { durationSec: 0.16, freqEnd: 587, freqStart: 587, volume: 0.45, wave: 'sine' },
    { delaySec: 0.08, durationSec: 0.18, freqEnd: 784, freqStart: 784, volume: 0.48, wave: 'sine' },
    {
      delaySec: 0.16,
      durationSec: 0.2,
      freqEnd: 988,
      freqStart: 988,
      volume: 0.5,
      wave: 'triangle'
    },
    {
      delaySec: 0.24,
      durationSec: 0.36,
      freqEnd: 1175,
      freqStart: 1175,
      volume: 0.55,
      wave: 'sine'
    }
  ],
  misfire: [
    {
      durationSec: 0.16,
      freqEnd: 85,
      freqStart: 190,
      noiseMix: 0.65,
      volume: 0.52,
      wave: 'sawtooth',
      wobbleDepth: 28,
      wobbleHz: 24
    },
    {
      delaySec: 0.1,
      durationSec: 0.14,
      freqEnd: 310,
      freqStart: 140,
      volume: 0.38,
      wave: 'sine'
    }
  ],
  powerUp: [
    { durationSec: 0.1, freqEnd: 460, freqStart: 392, volume: 0.5, wave: 'triangle' },
    {
      delaySec: 0.08,
      durationSec: 0.11,
      freqEnd: 587,
      freqStart: 523,
      volume: 0.52,
      wave: 'triangle'
    },
    { delaySec: 0.16, durationSec: 0.22, freqEnd: 880, freqStart: 659, volume: 0.6, wave: 'sine' }
  ],
  sessionEnd: [
    { durationSec: 0.24, freqEnd: 523, freqStart: 523, volume: 0.48, wave: 'sine' },
    { delaySec: 0.2, durationSec: 0.24, freqEnd: 440, freqStart: 440, volume: 0.48, wave: 'sine' },
    {
      delaySec: 0.4,
      durationSec: 0.55,
      freqEnd: 349,
      freqStart: 392,
      volume: 0.52,
      wave: 'triangle'
    }
  ],
  shieldClink: [
    { durationSec: 0.08, freqEnd: 1480, freqStart: 1960, volume: 0.52, wave: 'triangle' },
    {
      delaySec: 0.04,
      durationSec: 0.14,
      freqEnd: 1120,
      freqStart: 2240,
      volume: 0.42,
      wave: 'sine'
    }
  ],
  shootPop: [
    {
      durationSec: 0.09,
      freqEnd: 240,
      freqStart: 780,
      noiseMix: 0.35,
      volume: 0.55,
      wave: 'triangle'
    }
  ],
  sillyHonk: [
    {
      durationSec: 0.18,
      freqEnd: 360,
      freqStart: 440,
      volume: 0.58,
      wave: 'sawtooth',
      wobbleDepth: 32,
      wobbleHz: 22
    },
    {
      delaySec: 0.12,
      durationSec: 0.14,
      freqEnd: 620,
      freqStart: 490,
      volume: 0.48,
      wave: 'triangle'
    }
  ],
  stepHop: [{ durationSec: 0.055, freqEnd: 140, freqStart: 220, volume: 0.16, wave: 'sine' }],
  timerWarn: [
    { durationSec: 0.18, freqEnd: 587, freqStart: 587, volume: 0.32, wave: 'sine' },
    { delaySec: 0.16, durationSec: 0.24, freqEnd: 440, freqStart: 440, volume: 0.32, wave: 'sine' }
  ],
  weaponSwing: [
    {
      durationSec: 0.14,
      freqEnd: 160,
      freqStart: 680,
      noiseMix: 0.55,
      volume: 0.55,
      wave: 'triangle'
    }
  ]
}
