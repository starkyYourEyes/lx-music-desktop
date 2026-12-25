import { migrateLegacySoundEffects } from '@common/soundEffect/legacyMigration'
import { parseSoundEffectState } from '@common/soundEffect/stateSchema'
import type { SoundEffectStateV1 } from '@common/soundEffect/types'
import migrateSetting from '@common/utils/migrateSetting'
import { getSavedState, mergeSavedState } from './state'

const LEGACY_KEYS = /^player\.soundEffect\.(?:biquadFilter|convolution|panner)\./

const fromOldSetting = (setting: Partial<LX.AppSetting>): SoundEffectStateV1 | null => {
  // Builds with scenes keep the old keys as they were before the update, so they no longer say what was used.
  if (setting['player.soundEffect.panelTab'] != null) return null
  if (!Object.keys(setting).some(key => LEGACY_KEYS.test(key))) return null
  return migrateLegacySoundEffects({ setting: migrateSetting(setting), eqPresets: [], convolutionPresets: [] })
}

/** The scenes, corrections and devices for a backup. They are not part of the settings. */
export const exportSoundEffects = getSavedState

/** Restores the sound effects of a backup; one that does not say what they were changes nothing. */
export const importSoundEffects = async(setting: Partial<LX.AppSetting>, saved: unknown): Promise<void> => {
  const state = parseSoundEffectState(saved ?? fromOldSetting(setting))
  if (state) await mergeSavedState(state)
}
