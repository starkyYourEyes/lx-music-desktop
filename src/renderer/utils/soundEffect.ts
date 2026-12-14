// Pure helpers for the sound-effect panel. Keep free of player imports.
import type { EqBand, SceneSpace } from '@common/soundEffect/types'

export const semitonesToFactor = (semitones: number): number => 2 ** (semitones / 12)

export const factorToSemitones = (factor: number): number => {
  return Math.round(12 * Math.log2(factor) * 10) / 10
}

/** Seconds per pan revolution; larger speed is faster. Speed is clamped to 1…50. */
export const panPeriodSeconds = (speed: number): number => {
  return 0.72 * (51 - Math.min(50, Math.max(1, speed)))
}

/** True only in effects mode with at least one effect that changes the sound. */
export const isSoundEffectAudible = (input: {
  mode: string
  bands: readonly EqBand[]
  space: SceneSpace
  pitchFactor: number
}): boolean => {
  if (input.mode !== 'effects') return false
  return input.bands.some(band => band.gain !== 0) ||
    input.space.reverb !== '' ||
    input.space.panner.enable ||
    input.pitchFactor !== 1
}
