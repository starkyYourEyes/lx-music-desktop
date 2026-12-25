<template>
  <div :class="[$style.equalizer, { [$style.picking]: pickerVisible }]">
    <CorrectionPicker v-if="pickerVisible" @import="handleImport" @close="pickerVisible = false" />
    <template v-else>
      <EqCurve
        :bands="bands"
        :total-bands="totalBands"
        :selected="selected"
        :session="soundEffectState.deviceKey"
        @select="handleSelect"
        @change="handleChange"
        @commit="commitParams"
        @add="handleAdd"
        @remove="handleRemove"
      />
      <BandInspector v-if="selectedBand" :band="selectedBand" :index="selected" @update="handleInspectorUpdate" @remove="handleRemove(selected)" />
      <p v-else-if="!message" :class="$style.hint">{{ $t('player__sound_effect_eq_hint') }}</p>
    </template>
    <p v-if="message" :class="$style.message" role="alert"><svg-icon name="ui-warning" />{{ message }}</p>
    <div :class="$style.info">
      <button type="button" :class="['tool-btn', $style.correction]" :aria-expanded="pickerVisible" data-action="open-correction" @click="togglePicker">
        <svg-icon name="ui-headphones" />
        <span :class="$style.correctionName">{{ $t('player__sound_effect_correction_status', { name: soundEffectState.correction?.name ?? $t('player__sound_effect_correction_none') }) }}</span>
        <svg-icon name="ui-chevron-down" />
      </button>
      <button
        v-if="soundEffectState.correction"
        type="button"
        role="switch"
        :class="[$style.switch, { [$style.on]: soundEffectState.correctionEnabled }]"
        :aria-checked="soundEffectState.correctionEnabled"
        :aria-label="$t('player__sound_effect_correction')"
        @click="setCorrectionEnabled(!soundEffectState.correctionEnabled)"
      />
      <span :class="$style.preamp">{{ preampLabel }}</span>
      <template v-if="!pickerVisible">
        <button type="button" class="tool-btn" data-action="import-autoeq" @click="handleImport">
          <svg-icon name="ui-import" />{{ $t('player__sound_effect_eq_import_autoeq') }}
        </button>
        <button type="button" class="tool-btn" data-action="reset" @click="handleReset">
          <svg-icon name="ui-reset" />{{ $t('player__sound_effect_eq_reset') }}
        </button>
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch } from '@common/utils/vueTools'
import { clampBand, clampCorrectionBand, effectiveBands } from '@common/soundEffect/eqMath'
import { EQ_LIMITS, STATE_LIMITS } from '@common/soundEffect/types'
import { AUTOEQ_INVALID, AUTOEQ_TOO_MANY, parseAutoEqText } from '@common/soundEffect/autoEqParser'
import {
  soundEffectState,
  editParams,
  commitParams,
  resetScene,
  setCorrection,
  setCorrectionEnabled,
  CORRECTION_LIMIT_ERROR,
} from '@renderer/core/soundEffect/state'
import { useI18n } from '@renderer/plugins/i18n'
import { showSelectDialog } from '@renderer/utils/ipc'
import { readFile } from '@common/utils/nodejs'
import EqCurve from './EqCurve.vue'
import BandInspector from './BandInspector.vue'
import CorrectionPicker from './CorrectionPicker.vue'

const t = useI18n()

const NEW_BAND_Q = 1.4
const MAX_NAME_LENGTH = 50

const selected = ref(null)
const message = ref('')
const pickerVisible = ref(false)

const bands = computed(() => soundEffectState.params.eq)
const selectedBand = computed(() => selected.value == null ? null : bands.value[selected.value] ?? null)
const totalBands = computed(() => soundEffectState.correctionEnabled && soundEffectState.correction ? effectiveBands(soundEffectState) : null)

/** The preamp the player applies (computed once per change in useSoundEffect), so the readout always matches. */
const preampLabel = computed(() => {
  const db = 20 * Math.log10(soundEffectState.preamp)
  const text = db <= -0.05 ? `−${Math.abs(db).toFixed(1)}` : '0.0'
  return t('player__sound_effect_eq_preamp', { db: text })
})

watch(() => [soundEffectState.activeSceneId, soundEffectState.deviceKey], () => { selected.value = null })
watch(() => bands.value.length, length => {
  if (selected.value != null && selected.value >= length) selected.value = null
})

const handleSelect = index => {
  selected.value = index
  message.value = ''
}

const handleChange = (index, patch) => {
  editParams(params => {
    const band = params.eq[index]
    if (band) Object.assign(band, clampBand({ ...band, ...patch }))
  })
}

const handleInspectorUpdate = patch => {
  if (selected.value == null) return
  handleChange(selected.value, patch)
  commitParams()
}

const handleAdd = ({ freq, gain }) => {
  if (bands.value.length >= EQ_LIMITS.maxBands) {
    message.value = t('player__sound_effect_eq_band_full', { num: EQ_LIMITS.maxBands })
    return
  }
  message.value = ''
  editParams(params => {
    params.eq.push(clampBand({ type: 'peaking', freq, gain, q: NEW_BAND_Q }))
  })
  commitParams()
  selected.value = bands.value.length - 1
}

const handleRemove = index => {
  if (index == null || !bands.value[index]) return
  editParams(params => {
    params.eq.splice(index, 1)
  })
  commitParams()
  // The selection follows its band: removing the selected band selects the neighbour that takes
  // its place (or the new last band); removing another band only shifts the index
  const current = selected.value
  const length = bands.value.length
  if (current == null) return
  if (current == index) selected.value = length ? Math.min(index, length - 1) : null
  else if (current > index) selected.value = current - 1
}

const handleReset = () => {
  message.value = ''
  selected.value = null
  resetScene()
}

const togglePicker = () => {
  message.value = ''
  pickerVisible.value = !pickerVisible.value
}

const correctionName = filePath => {
  const base = filePath.split(/[\\/]/).pop() ?? ''
  return base.replace(/\.txt$/i, '').replace(/\s*(ParametricEQ|FixedBandEQ)$/i, '').trim().slice(0, MAX_NAME_LENGTH) || base
}

const newCorrectionId = () => `import:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

const handleImport = async() => {
  message.value = ''
  const result = await showSelectDialog({
    title: t('player__sound_effect_eq_import_autoeq'),
    properties: ['openFile'],
    filters: [
      { name: 'AutoEq', extensions: ['txt'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  })
  if (result.canceled || !result.filePaths?.length) return
  const filePath = result.filePaths[0]
  let parsed
  try {
    parsed = parseAutoEqText((await readFile(filePath)).toString('utf8'))
  } catch (error) {
    message.value = error?.message == AUTOEQ_TOO_MANY
      ? t(AUTOEQ_TOO_MANY, { num: EQ_LIMITS.maxBands })
      : t(AUTOEQ_INVALID)
    return
  }
  try {
    setCorrection({
      id: newCorrectionId(),
      name: correctionName(filePath),
      source: 'import',
      bands: parsed.map(clampCorrectionBand),
    })
  } catch (error) {
    if (error?.message != CORRECTION_LIMIT_ERROR) throw error
    message.value = t(CORRECTION_LIMIT_ERROR, { num: STATE_LIMITS.corrections })
    return
  }
  pickerVisible.value = false
}
</script>

<style lang="less" module>
@import './controls.less';

.equalizer {
  flex: 1 0 auto;
  display: flex;
  flex-flow: column nowrap;
  gap: 8px;

  // The list of headphones scrolls itself, above the button that opened it.
  &.picking {
    flex: 1 1 0;
    min-height: 0;

    > .info {
      padding-top: 12px;
      border-top: 1px solid var(--color-line);
    }
  }
}

.hint {
  display: flex;
  align-items: center;
  min-height: 34px; // as high as the values of a node, which take its place
  margin: 0;
  font-size: 13px;
  line-height: 1.4;
  color: var(--color-font-label);
}

.message {
  .mixin-error();
  align-items: center;
  min-height: 34px;

  > :global(.svg-icon) {
    margin-top: 0;
  }
}

.info {
  display: flex;
  flex-flow: row nowrap;
  align-items: center;
  gap: 10px;
  margin-top: auto;
}

.info .correction {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 320px;
}

.correctionName {
  min-width: 0;
  .mixin-ellipsis-1();
}

// The same look as the switches of the settings (Setting/components/common/SettingSwitch.vue)
.switch {
  position: relative;
  flex: none;
  box-sizing: border-box;
  width: 40px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 11px;
  color: var(--color-content-background);
  background-color: color-mix(in srgb, var(--color-1000) 42%, transparent);
  cursor: pointer;
  transition: background-color .2s ease;

  &::after {
    content: '';
    position: absolute;
    top: 3px;
    left: 3px;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background-color: currentColor;
    transition: transform .2s ease;
  }

  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }

  &.on {
    color: var(--color-on-accent);
    background-color: var(--color-accent);
  }

  &.on::after {
    transform: translateX(1.125rem);
  }
}

.preamp {
  flex: none;
  margin-right: auto;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--color-font-label);
}
</style>
