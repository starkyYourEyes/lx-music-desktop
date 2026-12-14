<template>
  <div :class="$style.equalizer">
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
    <p v-else :class="$style.hint">{{ $t('player__sound_effect_eq_hint') }}</p>
    <div :class="$style.info">
      <span :class="$style.preamp">{{ preampLabel }}</span>
      <span :class="$style.correction">
        <button type="button" :class="$style.link" :aria-expanded="pickerVisible" data-action="open-correction" @click="togglePicker">
          {{ $t('player__sound_effect_correction_status', { name: soundEffectState.correction?.name ?? $t('player__sound_effect_correction_none') }) }}
        </button>
        <button
          v-if="soundEffectState.correction"
          type="button"
          role="switch"
          :class="[$style.switch, { [$style.on]: soundEffectState.correctionEnabled }]"
          :aria-checked="soundEffectState.correctionEnabled"
          :aria-label="$t('player__sound_effect_correction')"
          @click="setCorrectionEnabled(!soundEffectState.correctionEnabled)"
        >
          {{ $t(soundEffectState.correctionEnabled ? 'player__sound_effect_correction_on' : 'player__sound_effect_correction_off') }}
        </button>
      </span>
      <span :class="$style.actions">
        <base-btn min data-action="import-autoeq" @click="handleImport">{{ $t('player__sound_effect_eq_import_autoeq') }}</base-btn>
        <base-btn min data-action="reset" @click="handleReset">{{ $t('player__sound_effect_eq_reset') }}</base-btn>
      </span>
    </div>
    <p v-if="message" :class="$style.message" role="alert">{{ message }}</p>
    <CorrectionPicker v-if="pickerVisible" @import="handleImport" @close="pickerVisible = false" />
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
.equalizer {
  display: flex;
  flex-flow: column nowrap;
  gap: 8px;
  min-height: 0;
  flex: none;
}

.hint {
  margin: 0;
  padding: 6px 0;
  font-size: 12px;
  color: var(--color-font-label);
}

.info {
  display: flex;
  flex-flow: row wrap;
  align-items: center;
  gap: 6px 12px;
  font-size: 12px;
  color: var(--color-font-label);
}

.preamp {
  flex: none;
  font-variant-numeric: tabular-nums;
}

.correction {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.link {
  min-width: 0;
  max-width: 260px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  border: none;
  background: transparent;
  padding: 0;
  font-size: 12px;
  color: var(--color-font-label);
  cursor: pointer;
  &:hover {
    color: var(--color-primary-font-hover);
  }
}

.switch {
  flex: none;
  border: 1px solid var(--color-primary-light-100-alpha-700);
  border-radius: 10px;
  background: transparent;
  color: var(--color-font-label);
  font-size: 11px;
  line-height: 1.4;
  padding: 0 8px;
  cursor: pointer;
  &.on {
    background-color: var(--color-primary);
    border-color: var(--color-primary);
    color: var(--color-primary-light-1000);
  }
}

.actions {
  display: flex;
  gap: 6px;
  margin-left: auto;
}

.message {
  margin: 0;
  font-size: 12px;
  color: var(--color-button-font-danger, #d33);
}
</style>
