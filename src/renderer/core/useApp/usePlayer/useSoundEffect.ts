import { computed, watch } from '@common/utils/vueTools'
import { onScopeDispose } from 'vue'
import {
  getAudioContext, getEffectsSampleRate, setEqualizer, setSoundEffectMode, setConvolver,
  setPannerSoundR, setPannerPeriod, startPanner, stopPanner, setConvolverMainGain,
  setConvolverSendGain, setPitchShifter, setAudioFeaturePolicy, prepareAudioFeature,
  getAudioFeatureState, subscribeAudioFeatureState, enableAdvancedEq, disableAdvancedEq,
} from '@renderer/plugins/player'
import { getFeatureMode } from '@common/performance/featurePolicy'
import { autoPreamp, effectiveBands } from '@common/soundEffect/eqMath'
import { reverbGains } from '@common/soundEffect/mix'
import { REVERBS } from '@common/soundEffect/reverbs'
import type { EqBand } from '@common/soundEffect/types'
import { reportFeatureState, registerFeaturePreparation } from '@renderer/core/features/runtime'
import { commitParams, initSoundEffectState, setAppliedPreamp, soundEffectState } from '@renderer/core/soundEffect/state'
import { panPeriodSeconds } from '@renderer/utils/soundEffect'
import { appSetting, updateSetting } from '@renderer/store/setting'
import { getEffectValue } from '@renderer/store/soundEffectDraft'
import { createConvolutionBufferCache } from './convolutionBufferCache'

// Used for the preamp until the audio context exists
const DEFAULT_SAMPLE_RATE = 48000

const loadBuffer = async(name: string, signal: AbortSignal) => new Promise<AudioBuffer>((resolve, reject) => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const path = require('@renderer/assets/medias/filters/' + name) as string
  const request = new XMLHttpRequest()
  request.open('GET', path, true)
  request.responseType = 'arraybuffer'
  const abort = () => { request.abort(); reject(new Error('Convolution load cancelled')) }
  signal.addEventListener('abort', abort, { once: true })
  const cleanup = () => { signal.removeEventListener('abort', abort) }
  request.onload = () => {
    cleanup()
    if (signal.aborted) return
    if (request.status && (request.status < 200 || request.status >= 300)) {
      reject(new Error(`Convolution load failed: ${request.status}`))
      return
    }
    void getAudioContext().decodeAudioData(request.response).then(resolve, reject)
  }
  request.onerror = () => { cleanup(); reject(new Error('Convolution load failed')) }
  request.onabort = () => { cleanup(); reject(new Error('Convolution load cancelled')) }
  request.send()
})

export default () => {
  initSoundEffectState().catch((error: unknown) => {
    console.error('sound effect state could not be loaded', error)
  })
  // A drag's debounced save must not be lost when the window closes
  window.addEventListener('beforeunload', commitParams)
  const cache = createConvolutionBufferCache(loadBuffer)
  const space = () => soundEffectState.params.space
  const soundMode = computed(() => getFeatureMode(appSetting, 'soundEffects'))
  const visualMode = computed(() => getFeatureMode(appSetting, 'audioVisualization'))
  const effectsEnabled = computed(() => soundMode.value != 'off' &&
    appSetting['player.soundEffect.mode'] == 'effects')
  let bufferGeneration = 0
  let effectError: string | null = null
  const report = () => {
    const state = getAudioFeatureState()
    reportFeatureState('soundEffects', {
      loaded: state.effectsLoaded,
      active: state.effectsActive,
      restartRequired: state.effectsRestartRequired,
      error: effectError ?? state.error,
    })
    reportFeatureState('audioVisualization', {
      loaded: state.analyserLoaded,
      active: state.analyserActive,
      restartRequired: state.visualizationRestartRequired,
      error: null,
    })
  }
  const unsubscribe = subscribeAudioFeatureState(report)
  const prepareEffects = () => { prepareAudioFeature('soundEffects'); report() }
  const prepareVisualization = () => { prepareAudioFeature('audioVisualization'); report() }
  const unregisterEffects = registerFeaturePreparation('soundEffects', async() => {
    prepareEffects()
    if (effectsEnabled.value) {
      if (effectError) await applyConvolution()
      if (getAudioFeatureState().error) setPitchShifter(getEffectValue('player.soundEffect.pitchShifter.playbackRate'))
    }
  })
  const unregisterVisualization = registerFeaturePreparation('audioVisualization', prepareVisualization)
  watch(() => [soundMode.value, visualMode.value], () => {
    setAudioFeaturePolicy({
      soundEffects: soundMode.value,
      audioVisualization: visualMode.value,
    })
  }, { immediate: true, flush: 'sync' })
  watch(() => effectsEnabled.value ? 'effects' : 'original', setSoundEffectMode, { immediate: true, flush: 'sync' })
  watch(() => effectsEnabled.value && appSetting['player.soundEffect.advancedEQ'], (enabled, _, onCleanup) => {
    if (!enabled) return
    let disposed = false
    let unsubscribe: (() => void) | undefined
    onCleanup(() => {
      disposed = true
      unsubscribe?.()
      disableAdvancedEq()
    })
    const fail = (error?: unknown) => {
      if (disposed) return
      disableAdvancedEq()
      updateSetting({ 'player.soundEffect.advancedEQ': false })
      console.error('Advanced EQ failed', error)
      void import('@renderer/plugins/Dialog').then(({ dialog }) => dialog({ message: window.i18n.t('advanced_eq_failed') }))
    }
    void import(/* webpackChunkName: 'advanced-eq' */ '@renderer/store/advancedEq').then(async({ attachProcessor, processorConfig, invalid }) => {
      if (disposed) return
      if (invalid.value) { fail(); return }
      const node = await enableAdvancedEq(fail, processorConfig)
      if (node && !disposed) unsubscribe = attachProcessor(node, fail)
    }).catch(fail)
  }, { immediate: true, flush: 'sync' })
  watch(() => [soundMode.value, visualMode.value], () => {
    prepareEffects()
    prepareVisualization()
  }, { immediate: true })

  // Compared by value: state.ts re-clones the correction on every edit, and a drag should only
  // reach the player when the bands actually changed.
  let eqBands: EqBand[] = []
  let eqPreamp = 1
  let eqSampleRate: number | null = null
  watch(() => JSON.stringify(effectiveBands(soundEffectState)), json => {
    eqBands = JSON.parse(json) as EqBand[]
    eqSampleRate = getEffectsSampleRate()
    eqPreamp = autoPreamp(eqBands, eqSampleRate ?? DEFAULT_SAMPLE_RATE)
    setEqualizer({ bands: eqBands, preamp: eqPreamp })
    setAppliedPreamp(eqPreamp)
  }, { immediate: true })
  // Recompute the preamp for the real rate once the audio context exists. Deferred because the
  // player notifies from inside its graph construction.
  const unsubscribeSampleRate = subscribeAudioFeatureState(() => {
    queueMicrotask(() => {
      const sampleRate = getEffectsSampleRate()
      if (sampleRate == null || sampleRate == eqSampleRate) return
      eqSampleRate = sampleRate
      const preamp = autoPreamp(eqBands, sampleRate)
      if (preamp == eqPreamp) return
      eqPreamp = preamp
      setEqualizer({ bands: eqBands, preamp })
      setAppliedPreamp(preamp)
    })
  })

  watch([effectsEnabled, () => space().panner.enable], ([enabled, pannerEnabled]) => {
    if (enabled && pannerEnabled) startPanner()
    else stopPanner()
  }, { immediate: true })
  watch(() => space().panner.radius, value => { setPannerSoundR(value / 10) }, { immediate: true })
  watch(() => space().panner.speed, value => { setPannerPeriod(panPeriodSeconds(value)) }, { immediate: true })

  const currentReverb = () => REVERBS.find(reverb => reverb.file == space().reverb) ?? null
  const applyConvolution = async() => {
    const token = ++bufferGeneration
    const reverb = currentReverb()
    effectError = null
    if (!effectsEnabled.value || !reverb) {
      cache.clear()
      setConvolver(null, 0, 0)
      report()
      return
    }
    try {
      const buffer = await cache.get(reverb.file)
      if (token != bufferGeneration || !effectsEnabled.value) return
      // Read the mix now: it may have moved while the impulse was loading
      const { dry, wet } = reverbGains(reverb, space().mix)
      setConvolver(buffer, dry, wet)
    } catch (error) {
      if (token != bufferGeneration) return
      effectError = error instanceof Error ? error.message : String(error)
    }
    report()
  }
  watch([effectsEnabled, () => space().reverb], () => { void applyConvolution() }, { immediate: true })
  watch([() => space().mix, () => space().reverb], ([mix, file], [, oldFile]) => {
    const reverb = currentReverb()
    // A new impulse gets its gains when it has loaded, not on the old one
    if (file != oldFile || !effectsEnabled.value || !reverb) return
    const { dry, wet } = reverbGains(reverb, mix)
    setConvolverMainGain(dry)
    setConvolverSendGain(wet)
  })

  watch(() => [effectsEnabled.value, getEffectValue('player.soundEffect.pitchShifter.playbackRate')], () => {
    setPitchShifter(effectsEnabled.value ? getEffectValue('player.soundEffect.pitchShifter.playbackRate') : 1)
  }, { immediate: true })
  onScopeDispose(() => {
    window.removeEventListener('beforeunload', commitParams)
    unsubscribeSampleRate()
    bufferGeneration++
    cache.clear()
    stopPanner()
    unregisterEffects()
    unregisterVisualization()
    unsubscribe()
  })
}
