import type { ReverbInfo } from './reverbs'

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/**
 * Maps the 0-100 wet/dry slider to the dry/wet gains of the reverb chain.
 * mix 50 reproduces the level of the old step-1 normalized preset.
 */
export const reverbGains = (reverb: ReverbInfo, mix: number): { dry: number, wet: number } => {
  const norm = Math.max(1, reverb.mainGain)
  const wetIR = reverb.sendGain / norm
  if (reverb.mainGain > 0) return { dry: reverb.mainGain / norm, wet: mix / 50 * wetIR }
  // Dry-less IRs (telephone) crossfade instead.
  return { dry: 1 - mix / 100, wet: mix / 100 * wetIR }
}

/**
 * Converts the old saved main/send gains (stored x10, passed here already divided by 10)
 * to the wet/dry slider value.
 */
export const legacyMix = (reverb: ReverbInfo, savedMain: number, savedSend: number): number => {
  // No wet signal: the old sound had no reverb, whatever its dry gain.
  if (savedSend == 0) return 0
  if (reverb.mainGain > 0) {
    if (savedMain == 0) return 100
    return clamp(Math.round(50 * (savedSend / savedMain) / (reverb.sendGain / reverb.mainGain)), 0, 100)
  }
  return clamp(Math.round(100 * savedSend / reverb.sendGain), 0, 100)
}
