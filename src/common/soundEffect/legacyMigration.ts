import type { DeviceSoundState, Scene, SceneSpace, SoundEffectStateV1 } from './types'
import { BUILTIN_SCENES, flatTenBands, tenBandsFromGains } from './builtinScenes'
import { REVERBS } from './reverbs'
import { legacyMix } from './mix'

const num = (v: unknown, fallback: number) => typeof v == 'number' && Number.isFinite(v) ? v : fallback

const HZ_KEYS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const

const reverbMix = (file: string, savedMain: number, savedSend: number) => {
  const reverb = REVERBS.find(r => r.file == file)
  // Unknown file: it can't be loaded anyway, so drop the reverb.
  return reverb ? { reverb: file, mix: num(legacyMix(reverb, num(savedMain, 10) / 10, num(savedSend, 0) / 10), 50) } : { reverb: '', mix: 50 }
}

const spaceOff = (): SceneSpace => ({ reverb: '', mix: 50, panner: { enable: false, speed: 25, radius: 5 } })

export const migrateLegacySoundEffects = ({ setting, eqPresets, convolutionPresets }: {
  setting: Partial<LX.AppSetting>
  eqPresets: LX.SoundEffect.EQPreset[]
  convolutionPresets: LX.SoundEffect.ConvolutionPreset[]
}): SoundEffectStateV1 => {
  const gains = HZ_KEYS.map(hz => num(setting[`player.soundEffect.biquadFilter.hz${hz}`], 0))
  const fileName = setting['player.soundEffect.convolution.fileName'] ?? ''
  const panner = {
    enable: setting['player.soundEffect.panner.enable'] ?? false,
    speed: setting['player.soundEffect.panner.speed'] ?? 25,
    radius: setting['player.soundEffect.panner.soundR'] ?? 5,
  }

  const matched = fileName == '' && !panner.enable
    ? BUILTIN_SCENES.find(s => s.eq.length == gains.length && s.eq.every((b, i) => b.gain === gains[i]))
    : undefined

  const lastUsed: DeviceSoundState = {
    label: '',
    sceneId: matched ? matched.id : 'builtin:original',
    edits: {},
    correctionId: null,
    correctionEnabled: false,
  }
  if (!matched) {
    const { reverb, mix } = fileName
      ? reverbMix(fileName, setting['player.soundEffect.convolution.mainGain'] ?? 10, setting['player.soundEffect.convolution.sendGain'] ?? 0)
      : { reverb: '', mix: 50 }
    lastUsed.edits['builtin:original'] = {
      eq: tenBandsFromGains(gains),
      space: { reverb, mix, panner },
    }
  }

  const scenes: Scene[] = []
  // The store may hold anything under the legacy keys.
  for (const p of Array.isArray(eqPresets) ? eqPresets : []) {
    scenes.push({
      id: 'user:eq:' + p.id,
      name: p.name,
      builtIn: false,
      eq: tenBandsFromGains(HZ_KEYS.map(hz => num(p[`hz${hz}`], 0))),
      space: spaceOff(),
    })
  }
  for (const p of Array.isArray(convolutionPresets) ? convolutionPresets : []) {
    const { reverb, mix } = reverbMix(p.source, p.mainGain, p.sendGain)
    scenes.push({
      id: 'user:rv:' + p.id,
      name: p.name,
      builtIn: false,
      eq: flatTenBands(),
      space: { ...spaceOff(), reverb, mix },
    })
  }

  return { schemaVersion: 1, scenes, corrections: [], devices: {}, lastUsed }
}
