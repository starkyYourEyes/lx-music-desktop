import { EQ_LIMITS } from '@common/soundEffect/types'

// Pure mapping between equalizer values and curve coordinates: frequency on a log axis from
// 20 Hz to 20 kHz, gain on a linear axis from +15 dB (top) to -15 dB (bottom).

const LOG_MIN = Math.log10(EQ_LIMITS.minFreq)
const LOG_SPAN = Math.log10(EQ_LIMITS.maxFreq) - LOG_MIN
const GAIN_SPAN = EQ_LIMITS.maxGain - EQ_LIMITS.minGain
/** Factor applied to Q per wheel notch (a notch is 100 px of `deltaY`). */
const Q_STEP = 1.1

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export const freqToX = (freq: number, width: number): number => (Math.log10(freq) - LOG_MIN) / LOG_SPAN * width

export const xToFreq = (x: number, width: number): number => 10 ** (LOG_MIN + x / width * LOG_SPAN)

export const gainToY = (gain: number, height: number): number => (EQ_LIMITS.maxGain - gain) / GAIN_SPAN * height

export const yToGain = (y: number, height: number): number => EQ_LIMITS.maxGain - y / height * GAIN_SPAN

/** Moves a frequency by `steps` twelfths of an octave, kept within 20 Hz–20 kHz. */
export const stepFreq = (freq: number, steps: number): number =>
  clamp(freq * 2 ** (steps / 12), EQ_LIMITS.minFreq, EQ_LIMITS.maxFreq)

/** Scrolling up (negative `deltaY`) narrows the band: Q × 1.1 per notch; smaller deltas scale proportionally. */
export const nudgeQ = (q: number, wheelDeltaY: number): number =>
  clamp(q * Q_STEP ** (-wheelDeltaY / 100), EQ_LIMITS.minQ, EQ_LIMITS.maxQ)
