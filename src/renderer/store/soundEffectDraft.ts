import { reactive, watch } from '@common/utils/vueTools'
import { appSetting, updateSetting } from '@renderer/store/setting'

export type SoundEffectDraftKey = Extract<keyof LX.AppSetting, `player.soundEffect.${string}`>

// Values being dragged: they reach the audio at once, but are saved only on release.
const drafts = reactive<Partial<Pick<LX.AppSetting, SoundEffectDraftKey>>>({})
const stoppers = new Map<SoundEffectDraftKey, () => void>()

const dropDraft = (key: SoundEffectDraftKey) => {
  stoppers.get(key)?.()
  stoppers.delete(key)
  Reflect.deleteProperty(drafts, key)
}

export const getEffectValue = <K extends SoundEffectDraftKey>(key: K): LX.AppSetting[K] => {
  const draft = drafts[key]
  return draft === undefined ? appSetting[key] : draft as LX.AppSetting[K]
}

export const setEffectDraft = (patch: Partial<Pick<LX.AppSetting, SoundEffectDraftKey>>) => {
  for (const key of Object.keys(patch) as SoundEffectDraftKey[]) {
    // Any change of the saved value supersedes the draft; the watcher stops itself with the draft.
    if (!stoppers.has(key)) {
      stoppers.set(key, watch(() => appSetting[key], () => { dropDraft(key) }, { flush: 'sync' }))
    }
    // @ts-expect-error key/value pairing is correct per key but not expressible for a union of keys
    drafts[key] = patch[key]
  }
}

export const commitEffectDraft = (keys: SoundEffectDraftKey[]) => {
  const patch: Partial<Pick<LX.AppSetting, SoundEffectDraftKey>> = {}
  let changed = false
  for (const key of keys) {
    const value = drafts[key]
    if (value === undefined) continue
    // @ts-expect-error key/value pairing is correct per key but not expressible for a union of keys
    patch[key] = value
    changed = true
  }
  if (changed) updateSetting(patch)
}
