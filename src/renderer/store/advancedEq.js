// Adapted from fssdyql/LX-music-BLive-desktop (Apache-2.0, feeaea7). See UPSTREAM.md.
import { computed, ref, watch } from '@common/utils/vueTools'
import { getEffectsSampleRate } from '@renderer/plugins/player'
import { makeBank, validateProfile } from '@renderer/plugins/player/advancedEq/profile'
import { appSetting, updateSetting } from '@renderer/store/setting'

const key = 'player.soundEffect.advancedProfiles'
const rate = ref(getEffectsSampleRate() ?? 48000)
export const refreshSampleRate = () => { rate.value = getEffectsSampleRate() ?? 48000 }
const defaults = {
  slot: 0,
  profiles: [{ version: 1, name: 'Flat', inputGain: 0, outputGain: 0, bands: [{ type: 'peaking', frequency: 1000, q: 1, gain: 0 }] }],
  factor: 1,
  protect: 'soft',
  auto: true,
  ms: false,
  match: true,
}

// Only the two working profiles are stored. Keep larger libraries in user-selected JSON files.
const validate = data => {
  const { profiles, slot, factor, protect, match, auto, ms } = data
  if (!Array.isArray(profiles) || ![1, 2].includes(profiles.length) || ![0, 1].includes(slot) || !profiles[slot] ||
    ![1, 2, 4].includes(factor) || !['soft', 'limit', 'off'].includes(protect) ||
    [match, auto, ms].some(flag => typeof flag != 'boolean')) throw new Error('Invalid advanced EQ settings')
  for (const profile of profiles) validateProfile(profile, rate.value)
  return { profiles, slot, factor, protect, match, auto, ms }
}

const stored = computed(() => {
  const text = appSetting[key]
  if (!text) return defaults
  if (typeof text != 'string' || text.length > 65536) return null
  try {
    return validate(JSON.parse(text))
  } catch {
    return null
  }
})
export const invalid = computed(() => !stored.value)
export const eq = computed(() => stored.value ?? defaults)
export const current = computed(() => eq.value.profiles[eq.value.slot])
export const modes = ref([[], []])
export const clearModes = () => { modes.value = [[], []] }
export const saveOptions = changes => {
  const next = validate({ ...eq.value, ...changes })
  updateSetting({ [key]: JSON.stringify(next) })
}
export const replaceProfile = (profile, slot = eq.value.slot) => {
  const profiles = [...eq.value.profiles]
  profiles[slot] = profile
  saveOptions({ profiles, slot })
  modes.value[slot] = []
}
export const importProfile = async file => {
  if (!/\.json$/i.test(file.name) || file.size > 256 * 1024) throw new Error('Invalid JSON file')
  const slot = eq.value.slot
  const text = await file.text()
  replaceProfile(JSON.parse(text.replace(/^\uFEFF/, '')), slot)
}
export const toggleMode = (index, mode) => {
  const slot = modes.value[eq.value.slot]
  const next = slot[index] == mode ? '' : mode
  if (next == 'solo' && slot.includes('solo')) slot[slot.indexOf('solo')] = ''
  slot[index] = next
}

export const buildBank = (profile, slot) => {
  const { ms, factor, auto } = eq.value
  validateProfile(profile, rate.value)
  const bank = makeBank(profile, rate.value * factor, ms, modes.value[slot])
  const trim = auto ? bank.peak : 0
  return { ...bank, trim, gains: bank.gains.map(gain => gain * 10 ** (-trim / 20)) }
}

// Compute coefficients after the shared context exists so the filter rate matches the device.
export const processorConfig = () => {
  refreshSampleRate()
  if (!stored.value) throw new Error('Invalid advanced EQ settings')
  const { profiles, ...processing } = stored.value
  const banks = profiles.map((profile, index) => {
    const { channels, gains } = buildBank(profile, index)
    return { channels, gains }
  })
  return { ...processing, banks }
}

// A/B switches keep both banks and their RMS meters warm. No plot data crosses the port.
const signature = computed(() => {
  const { profiles, factor, protect, match, auto, ms } = eq.value
  return JSON.stringify([profiles, factor, protect, match, auto, ms, modes.value])
})
export const attachProcessor = (node, onError) => {
  return watch([signature, () => stored.value?.slot], ([config, slot], [previous]) => {
    try {
      if (invalid.value) throw new Error('Invalid advanced EQ settings')
      node.port.postMessage(config == previous ? { slot } : processorConfig())
    } catch (error) {
      onError(error)
    }
  })
}
