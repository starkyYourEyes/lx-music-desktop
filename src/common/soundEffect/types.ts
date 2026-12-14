export type BandType = 'peaking' | 'lowshelf' | 'highshelf'

export interface EqBand {
  type: BandType
  freq: number
  gain: number
  q: number
}

export interface SceneSpace {
  /** IR file name, or '' for none */
  reverb: string
  mix: number
  panner: { enable: boolean, speed: number, radius: number }
}

export interface SceneParams {
  eq: EqBand[]
  space: SceneSpace
}

export interface Scene extends SceneParams {
  id: string
  /** i18n key for built-in scenes */
  name: string
  builtIn: boolean
}

export interface Correction {
  id: string
  name: string
  source: 'autoeq' | 'import'
  bands: EqBand[]
}

export interface DeviceSoundState {
  label: string
  sceneId: string
  edits: Record<string, SceneParams>
  correctionId: string | null
  correctionEnabled: boolean
  /** When the device was last the active output (ms since the epoch); decides which devices are forgotten first */
  lastSeen?: number
}

export interface SoundEffectStateV1 {
  schemaVersion: 1
  /** custom scenes only */
  scenes: Scene[]
  corrections: Correction[]
  devices: Record<string, DeviceSoundState>
  lastUsed: DeviceSoundState
}

export const EQ_LIMITS = {
  maxBands: 16,
  minFreq: 20,
  maxFreq: 20000,
  minGain: -15,
  maxGain: 15,
  minQ: 0.3,
  maxQ: 10,
} as const

/**
 * Headphone corrections are applied as measured: AutoEq results use Q down to about 0.2 and gains
 * up to ±20 dB, outside the limits of hand-edited scene bands.
 */
export const CORRECTION_LIMITS = {
  maxBands: 16,
  minFreq: 20,
  maxFreq: 20000,
  minGain: -24,
  maxGain: 24,
  minQ: 0.1,
  maxQ: 10,
} as const

/** Storage bounds: devices beyond the limit are forgotten least recently used first; adding scenes or corrections beyond theirs is refused. */
export const STATE_LIMITS = {
  devices: 32,
  scenes: 200,
  corrections: 100,
} as const
