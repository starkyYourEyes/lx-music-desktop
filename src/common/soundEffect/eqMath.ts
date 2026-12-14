import { CORRECTION_LIMITS, EQ_LIMITS, type Correction, type EqBand, type SceneParams } from './types'

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

const clampTo = (band: EqBand, limits: typeof EQ_LIMITS | typeof CORRECTION_LIMITS): EqBand => ({
  type: band.type,
  freq: clamp(band.freq, limits.minFreq, limits.maxFreq),
  gain: clamp(band.gain, limits.minGain, limits.maxGain),
  q: clamp(band.q, limits.minQ, limits.maxQ),
})

/** Clamps a scene band to the editing limits. */
export const clampBand = (band: EqBand): EqBand => clampTo(band, EQ_LIMITS)

/** Clamps a headphone correction band to the wider correction limits. */
export const clampCorrectionBand = (band: EqBand): EqBand => clampTo(band, CORRECTION_LIMITS)

/**
 * The bands the player runs: the enabled headphone correction first (clamped to the correction
 * limits), then the scene's bands (clamped to the scene limits). Each layer keeps at most 16 bands,
 * so the result fits the player's 32 filters.
 */
export const effectiveBands = (state: {
  params: SceneParams
  correction: Correction | null
  correctionEnabled: boolean
}): EqBand[] => {
  const correction = state.correctionEnabled && state.correction ? state.correction.bands : []
  return [
    ...correction.slice(0, CORRECTION_LIMITS.maxBands).map(clampCorrectionBand),
    ...state.params.eq.slice(0, EQ_LIMITS.maxBands).map(clampBand),
  ]
}

/** Normalised biquad coefficients per the Web Audio API BiquadFilterNode definitions. */
const getCoefficients = (band: EqBand, sampleRate: number) => {
  const w0 = 2 * Math.PI * band.freq / sampleRate
  const cos = Math.cos(w0)
  const sin = Math.sin(w0)
  const A = 10 ** (band.gain / 40)
  let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number
  switch (band.type) {
    case 'lowshelf':
    case 'highshelf': {
      // Fixed slope S = 1: alpha = sin(w0) / 2 * sqrt((A + 1/A) * (1/S - 1) + 2)
      const alphaS = sin / 2 * Math.SQRT2
      const k = 2 * Math.sqrt(A) * alphaS
      if (band.type == 'lowshelf') {
        b0 = A * ((A + 1) - (A - 1) * cos + k)
        b1 = 2 * A * ((A - 1) - (A + 1) * cos)
        b2 = A * ((A + 1) - (A - 1) * cos - k)
        a0 = (A + 1) + (A - 1) * cos + k
        a1 = -2 * ((A - 1) + (A + 1) * cos)
        a2 = (A + 1) + (A - 1) * cos - k
      } else {
        b0 = A * ((A + 1) + (A - 1) * cos + k)
        b1 = -2 * A * ((A - 1) + (A + 1) * cos)
        b2 = A * ((A + 1) + (A - 1) * cos - k)
        a0 = (A + 1) - (A - 1) * cos + k
        a1 = 2 * ((A - 1) - (A + 1) * cos)
        a2 = (A + 1) - (A - 1) * cos - k
      }
      break
    }
    default: {
      const alpha = sin / (2 * band.q)
      b0 = 1 + alpha * A
      b1 = -2 * cos
      b2 = 1 - alpha * A
      a0 = 1 + alpha / A
      a1 = -2 * cos
      a2 = 1 - alpha / A
    }
  }
  return { b0, b1, b2, a0, a1, a2 }
}

type Coefficients = ReturnType<typeof getCoefficients>
interface Angle { cos1: number, sin1: number, cos2: number, sin2: number }

const angleAt = (freqHz: number, sampleRate: number): Angle => {
  const w = 2 * Math.PI * freqHz / sampleRate
  return { cos1: Math.cos(w), sin1: Math.sin(w), cos2: Math.cos(2 * w), sin2: Math.sin(2 * w) }
}

const complexMagnitude = (c0: number, c1: number, c2: number, angle: Angle) => {
  const re = c0 + c1 * angle.cos1 + c2 * angle.cos2
  const im = -(c1 * angle.sin1 + c2 * angle.sin2)
  return Math.hypot(re, im)
}

const magnitudeOf = ({ b0, b1, b2, a0, a1, a2 }: Coefficients, angle: Angle) =>
  complexMagnitude(b0, b1, b2, angle) / complexMagnitude(a0, a1, a2, angle)

export const bandMagnitude = (band: EqBand, freqHz: number, sampleRate: number): number =>
  magnitudeOf(getCoefficients(band, sampleRate), angleAt(freqHz, sampleRate))

/** Product of all band magnitudes at each frequency; coefficients and angles are computed once each. */
const combinedMagnitudes = (bands: readonly EqBand[], freqs: readonly number[], sampleRate: number): number[] => {
  const coefficients = bands.map(band => getCoefficients(band, sampleRate))
  return freqs.map(freq => {
    const angle = angleAt(freq, sampleRate)
    let magnitude = 1
    for (const c of coefficients) magnitude *= magnitudeOf(c, angle)
    return magnitude
  })
}

export const combinedResponseDb = (
  bands: readonly EqBand[],
  freqs: readonly number[],
  sampleRate: number,
): number[] => combinedMagnitudes(bands, freqs, sampleRate).map(magnitude => 20 * Math.log10(magnitude))

export const logFrequencies = (count: number, min = 20, max = 20000): number[] => {
  if (count <= 1) return [min]
  return Array.from({ length: count }, (_, i) => min * (max / min) ** (i / (count - 1)))
}

/**
 * Linear preamp gain keeping the combined response at or below 0 dB, with 1 dB extra
 * headroom for boosted curves. Samples 0 Hz, 2048 log-spaced points from 10 Hz up to (not
 * including) Nyquist, and every band centre: the grid of the player's previous 10-band EQ, so
 * migrated curves keep exactly the same level.
 */
export const autoPreamp = (bands: readonly EqBand[], sampleRate: number): number => {
  if (bands.every(band => band.gain <= 0)) return 1
  const nyquist = sampleRate / 2
  const freqs = [
    0,
    ...Array.from({ length: 2048 }, (_, i) => 10 * (nyquist / 10) ** (i / 2048)),
    ...bands.map(band => band.freq).filter(freq => freq < nyquist),
  ]
  let maximum = 1
  for (const magnitude of combinedMagnitudes(bands, freqs, sampleRate)) {
    if (!Number.isFinite(magnitude)) {
      const boost = bands.reduce((sum, band) => sum + Math.max(0, band.gain), 0)
      return 10 ** (-(boost + 1) / 20)
    }
    if (magnitude > maximum) maximum = magnitude
  }
  return maximum > 1.000001 ? 1 / (maximum * 10 ** (1 / 20)) : 1
}
