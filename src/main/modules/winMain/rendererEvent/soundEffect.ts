import { STORE_NAMES } from '@common/constants'
import { WIN_MAIN_RENDERER_EVENT_NAME } from '@common/ipcNames'
import { mainOn, mainHandle } from '@common/mainIpc'
import getStore from '@main/utils/store'
import type { SoundEffectStateV1 } from '@common/soundEffect/types'
import { resolveSoundEffectSave, resolveSoundEffectState } from '@common/soundEffect/stateSchema'
import { migrateLegacySoundEffects } from '@common/soundEffect/legacyMigration'

export default () => {
  mainHandle<SoundEffectStateV1>(WIN_MAIN_RENDERER_EVENT_NAME.get_sound_effect_state, async() => {
    const store = getStore(STORE_NAMES.SOUND_EFFECT)
    // The legacy preset keys are only read here, for the migration, and kept so downgrades still
    // open; replaced stored data is backed up first.
    const { state, backup, persist } = resolveSoundEffectState(store.get('state'), () => migrateLegacySoundEffects({
      setting: global.lx.appSetting,
      eqPresets: store.get('eqPreset') as LX.SoundEffect.EQPreset[] | null ?? [],
      convolutionPresets: store.get('convolutionPreset') as LX.SoundEffect.ConvolutionPreset[] | null ?? [],
    }), store.get('stateBackup'))
    if (backup !== undefined) store.set('stateBackup', backup)
    if (persist) store.set('state', state)
    return state
  })
  mainOn<unknown>(WIN_MAIN_RENDERER_EVENT_NAME.save_sound_effect_state, ({ params }) => {
    const store = getStore(STORE_NAMES.SOUND_EFFECT)
    // Never overwrites a state saved by a newer build.
    const state = resolveSoundEffectSave(store.get('state'), params)
    if (state) store.set('state', state)
  })

  // mainHandle<LX.SoundEffect.PitchShifterPreset[]>(WIN_MAIN_RENDERER_EVENT_NAME.get_sound_effect_pitch_shifter_preset, async() => {
  //   return getStore(STORE_NAMES.SOUND_EFFECT).get('pitchShifterPreset') as LX.SoundEffect.PitchShifterPreset[] | null ?? []
  // })
  // mainOn<LX.SoundEffect.PitchShifterPreset[]>(WIN_MAIN_RENDERER_EVENT_NAME.save_sound_effect_pitch_shifter_preset, ({ params }) => {
  //   getStore(STORE_NAMES.SOUND_EFFECT).set('pitchShifterPreset', params)
  // })
}
