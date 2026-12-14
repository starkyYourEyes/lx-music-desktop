import type { EqBand, Scene, SceneSpace } from './types'

const TEN_BAND_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const
const BUILTIN_Q = 1.4

export const tenBandsFromGains = (gains: readonly number[]): EqBand[] =>
  TEN_BAND_FREQS.map((freq, i) => ({ type: 'peaking', freq, gain: gains[i] ?? 0, q: BUILTIN_Q }))

export const flatTenBands = (): EqBand[] => tenBandsFromGains([])

const spaceOff = (): SceneSpace => ({ reverb: '', mix: 50, panner: { enable: false, speed: 25, radius: 5 } })

const eqScene = (key: string, gains: readonly number[]): Scene => ({
  id: `builtin:${key}`,
  name: `player__sound_effect_scene_${key}`,
  builtIn: true,
  eq: tenBandsFromGains(gains),
  space: spaceOff(),
})

const spaceScene = (key: string, eq: EqBand[], reverb: string, mix: number): Scene => ({
  id: `builtin:${key}`,
  name: `player__sound_effect_scene_${key}`,
  builtIn: true,
  eq,
  space: { ...spaceOff(), reverb, mix },
})

const shelf = (type: 'lowshelf' | 'highshelf', freq: number, gain: number): EqBand => ({ type, freq, gain, q: BUILTIN_Q })
const peak = (freq: number, gain: number, q: number): EqBand => ({ type: 'peaking', freq, gain, q })

// EQ gains of the legacy ten-band presets (the former `freqsPreset` table).
export const BUILTIN_SCENES: readonly Scene[] = [
  eqScene('original', []),
  eqScene('pop', [6, 5, -3, -2, 5, 4, -4, -3, 6, 4]),
  eqScene('dance', [4, 3, -4, -6, 0, 0, 3, 4, 4, 5]),
  eqScene('rock', [7, 6, 2, 1, -3, -4, 2, 1, 4, 5]),
  eqScene('classical', [6, 7, 1, 2, -1, 1, -4, -6, -7, -8]),
  eqScene('vocal', [-5, -6, -4, -3, 3, 4, 5, 4, -3, -3]),
  eqScene('slow', [5, 4, 2, 0, -2, 0, 3, 6, 7, 8]),
  eqScene('electronic', [6, 5, 0, -5, -4, 0, 6, 8, 8, 7]),
  eqScene('subwoofer', [8, 7, 5, 4, 0, 0, 0, 0, 0, 0]),
  eqScene('soft', [-5, -5, -4, -4, 3, 2, 4, 4, 0, 0]),
  spaceScene('concert', [shelf('lowshelf', 120, 3), shelf('highshelf', 8000, 2.5)], 'bright-hall.wav', 60),
  spaceScene('ktv', [peak(250, -2, 1), peak(2500, 3, 1), shelf('highshelf', 10000, 1.5)], 'living-bedroom-leveled.wav', 55),
  spaceScene('cinema', [shelf('lowshelf', 80, 4), peak(3000, 1.5, 1)], 'cinema-diningroom.wav', 50),
  {
    id: 'builtin:8d',
    name: 'player__sound_effect_scene_8d',
    builtIn: true,
    eq: flatTenBands(),
    space: { reverb: '', mix: 50, panner: { enable: true, speed: 25, radius: 5 } },
  },
]
