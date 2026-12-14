import { EQ_LIMITS, type BandType, type EqBand } from '@common/soundEffect/types'

export const AUTOEQ_INVALID = 'player__sound_effect_correction_import_invalid'
export const AUTOEQ_TOO_MANY = 'player__sound_effect_correction_import_too_many'

const BAND_TYPES: Record<string, BandType> = {
  PK: 'peaking',
  LS: 'lowshelf',
  LSC: 'lowshelf',
  HS: 'highshelf',
  HSC: 'highshelf',
}

const NUM = '(-?\\d+(?:\\.\\d+)?)'
const FILTER_LINE = new RegExp(`^Filter\\s*\\d*\\s*:\\s*(ON|OFF)\\s+([A-Za-z]+)\\s+Fc\\s+${NUM}\\s*Hz\\s+Gain\\s+${NUM}\\s*dB\\s+Q\\s+${NUM}\\s*$`, 'i')

/**
 * Parses AutoEq ParametricEQ / FixedBandEQ text. Throws an Error whose message is an i18n key when
 * the text has an unreadable filter line, more than the allowed filters, or no filters at all.
 */
export const parseAutoEqText = (text: string): EqBand[] => {
  const bands: EqBand[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!/^Filter\b/i.test(line)) continue
    const match = FILTER_LINE.exec(line)
    const type = match && BAND_TYPES[match[2].toUpperCase()]
    if (!match || !type) throw new Error(AUTOEQ_INVALID)
    if (match[1].toUpperCase() == 'OFF') continue
    bands.push({ type, freq: Number(match[3]), gain: Number(match[4]), q: Number(match[5]) })
    if (bands.length > EQ_LIMITS.maxBands) throw new Error(AUTOEQ_TOO_MANY)
  }
  if (!bands.length) throw new Error(AUTOEQ_INVALID)
  return bands
}
