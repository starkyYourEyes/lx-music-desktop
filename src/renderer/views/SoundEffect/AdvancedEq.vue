<template>
  <section :class="$style.panel" @dragover.prevent.stop @drop.prevent.stop="loadFile($event.dataTransfer.files[0])">
    <div :class="$style.line">
      <base-checkbox id="advanced-eq" :model-value="enabled" :label="$t('advanced_eq_enable')" @update:model-value="setEnabled" />
      <span :class="$style.note">{{ $t('advanced_eq_hint') }}</span>
    </div>
    <div :class="$style.line">
      <base-btn v-for="(_, index) in eq.profiles" :key="index" min :outline="eq.slot != index" :aria-pressed="eq.slot == index" @click="saveOptions({ slot: index })">
        {{ index ? 'B' : 'A' }}
      </base-btn>
      <input :class="$style.name" :aria-label="$t('advanced_eq_name')" :value="current.name" maxlength="64" @change="rename">
      <base-btn v-if="eq.profiles.length == 1" min outline @click="replaceProfile(current, 1)">{{ $t('advanced_eq_new_b') }}</base-btn>
      <base-btn v-else min outline @click="removeB">{{ $t('advanced_eq_remove_b') }}</base-btn>
      <input ref="picker" type="file" hidden accept=".json" @change="loadFile($event.target.files[0])">
      <base-btn min outline :title="$t('advanced_eq_import_hint')" @click="picker.click()">{{ $t('import') }} JSON</base-btn>
      <base-btn min outline @click="exportFile">{{ $t('export') }}</base-btn>
    </div>
    <p v-if="error || invalid" role="alert" :class="$style.error">{{ $t(error || 'advanced_eq_invalid') }}</p>
    <div :class="$style.chart" :aria-label="$t('player__sound_effect_eq_curve_label')" role="img">
      <canvas ref="canvas" width="720" height="140" />
      <svg viewBox="0 0 720 140" preserveAspectRatio="none">
        <path d="M0 35H720 M0 70H720 M0 105H720 M168 0V140 M408 0V140 M648 0V140" opacity=".25" />
        <g v-for="(label, i) in ['100 Hz', '1 kHz', '10 kHz']" :key="label">
          <text :x="172 + i * 240" y="134">{{ label }}</text>
        </g>
        <text x="5" y="30">+12 dB</text><text x="5" y="100">−12 dB</text>
        <g v-if="eq.ms">
          <text x="522" y="18" :class="$style.midLabel">M · {{ $t('advanced_eq_mid') }}</text>
          <text x="610" y="18" :class="$style.sideLabel">S · {{ $t('advanced_eq_side') }}</text>
        </g>
        <path v-if="target" :d="target" stroke-dasharray="5 4" />
        <path v-if="eq.ms" :class="$style.side" :d="side" />
        <path :class="$style.main" :d="main" />
      </svg>
    </div>
    <div :class="$style.line">
      <base-checkbox id="advanced-auto" :model-value="eq.auto" :label="$t('advanced_eq_auto') + ' ' + (-bank.trim).toFixed(1) + ' dB'" @update:model-value="saveOptions({ auto: $event })" />
      <base-checkbox id="advanced-ms" :model-value="eq.ms" label="M/S" @update:model-value="saveOptions({ ms: $event })" />
      <base-checkbox v-if="eq.profiles.length == 2" id="advanced-match" :model-value="eq.match" :label="$t('advanced_eq_match')" @update:model-value="saveOptions({ match: $event })" />
      <base-checkbox v-if="current.target" id="advanced-target" v-model="showTarget" :label="$t('advanced_eq_target')" />
      <span :title="visualAllowed ? undefined : $t('advanced_eq_spectrum_tip')">
        <base-checkbox id="advanced-spectrum" :model-value="visualAllowed && spectrum" :disabled="!enabled || !visualAllowed" :label="$t('advanced_eq_spectrum')" @update:model-value="spectrum = $event" />
      </span>
    </div>
    <div :class="$style.line">
      <label v-for="key in ['input', 'output']" :key="key">
        {{ $t('advanced_eq_' + key) }} dB
        <input type="number" min="-24" max="24" step="any" :value="current[key + 'Gain']" @change="editNumber($event.target, key + 'Gain', true)">
      </label>
      <label>{{ $t('advanced_eq_rate') }}
        <select :value="eq.factor" @change="saveOptions({ factor: Number($event.target.value) })">
          <option v-for="factor in [1, 2, 4]" :key="factor" :value="factor">{{ factor }}×</option>
        </select>
      </label>
      <label>{{ $t('advanced_eq_protect') }}
        <select :value="eq.protect" @change="saveOptions({ protect: $event.target.value })">
          <option v-for="id in ['soft', 'limit', 'off']" :key="id" :value="id">{{ $t(id == 'off' ? 'player__sound_effect_reverb_off' : 'advanced_eq_' + id) }}</option>
        </select>
      </label>
    </div>
    <div :class="[$style.line, $style.bands]">
      <button
        v-for="(item, i) in current.bands" :key="i" type="button" :aria-pressed="selected == i"
        :title="item.frequency + ' Hz · ' + item.gain + ' dB'" @click="selected = i"
      >{{ i + 1 }}</button>
      <base-btn min outline :disabled="current.bands.length >= 40" @click="addBand">+ {{ $t('advanced_eq_add') }}</base-btn>
    </div>
    <div :class="$style.line">
      <label>{{ $t('player__sound_effect_eq_type') }}
        <select :value="band.type" @change="changeType($event.target.value)">
          <option v-for="type in types" :key="type" :value="type">{{ $t('player__sound_effect_eq_type_' + type) }}</option>
        </select>
      </label>
      <label v-for="field in fields" :key="field.key">{{ field.unit }}
        <input
          type="number" :min="field.min" :max="field.max" step="any" :value="band[field.key]"
          :disabled="field.key == 'gain' && band.type.endsWith('pass')" @change="editNumber($event.target, field.key)"
        >
      </label>
      <label v-if="eq.ms">{{ $t('advanced_eq_channel') }}
        <select :value="band.channel || 'both'" @change="editBand({ channel: $event.target.value })">
          <option v-for="channel in ['both', 'mid', 'side']" :key="channel" :value="channel">{{ $t('advanced_eq_' + channel) }}</option>
        </select>
      </label>
    </div>
    <div :class="$style.line">
      <base-btn
        v-for="mode in ['solo', 'mute', 'bypass']" :key="mode" min :disabled="!enabled"
        :aria-pressed="modes[eq.slot][selected] == mode" :outline="modes[eq.slot][selected] != mode" @click="toggleMode(selected, mode)"
      >{{ $t('advanced_eq_' + mode) }}</base-btn>
      <span :class="$style.note">{{ $t('advanced_eq_modes') }}</span>
      <base-btn min outline :disabled="current.bands.length == 1" @click="removeBand">{{ $t('player__sound_effect_eq_delete') }}</base-btn>
    </div>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from '@common/utils/vueTools'
import { isFeatureEnabled } from '@common/performance/featurePolicy'
import { saveStrToFile } from '@common/utils/nodejs'
import { dialog } from '@renderer/plugins/Dialog'
import { useI18n } from '@renderer/plugins/i18n'
import { acquireAnalyser, getEffectsSampleRate } from '@renderer/plugins/player'
import { targetCurve } from '@renderer/plugins/player/advancedEq/profile'
import { buildBank, clearModes, current, eq, importProfile, invalid, modes, refreshSampleRate, replaceProfile, saveOptions, toggleMode } from '@renderer/store/advancedEq'
import { isPlay } from '@renderer/store/player/state'
import { appSetting, updateSetting } from '@renderer/store/setting'
import { openSaveDir } from '@renderer/utils/ipc'

refreshSampleRate()
const t = useI18n()
const types = ['peaking', 'lowshelf', 'highshelf', 'lowpass', 'highpass']
const fields = [
  { key: 'frequency', unit: 'Hz', min: 20, max: Math.min(20000, (getEffectsSampleRate() ?? 48000) / 2 - 1) },
  { key: 'gain', unit: 'dB', min: -24, max: 24 },
  { key: 'q', unit: 'Q', min: 0.1, max: 10 },
]
const error = ref('')
const picker = ref(null)
const selected = ref(0)
const band = computed(() => current.value.bands[selected.value] ?? current.value.bands[0])
const enabled = computed(() => appSetting['player.soundEffect.advancedEQ'])
const setEnabled = value => {
  if (value && invalid.value) saveOptions({})
  updateSetting({ 'player.soundEffect.advancedEQ': value })
}
watch(enabled, clearModes)
watch(() => eq.value.slot, () => { selected.value = 0 })
watch(current, profile => { selected.value = Math.min(selected.value, profile.bands.length - 1) })
const rename = ({ target }) => {
  if (target.value.trim()) replaceProfile({ ...current.value, name: target.value.trim() })
  else target.value = current.value.name
}
const editBand = changes => {
  const bands = [...current.value.bands]
  bands[selected.value] = { ...band.value, ...changes }
  saveOptions({ profiles: eq.value.profiles.map((p, i) => i == eq.value.slot ? { ...p, bands } : p) })
}
const changeType = type => { editBand({ type, gain: type.endsWith('pass') ? 0 : band.value.gain }) }
const editNumber = (input, key, global = false) => {
  if (!input.validity.valid || !Number.isFinite(input.valueAsNumber)) {
    input.value = (global ? current.value : band.value)[key]
    return
  }
  if (global) replaceProfile({ ...current.value, [key]: input.valueAsNumber })
  else editBand({ [key]: input.valueAsNumber })
}
const addBand = () => {
  const bands = [...current.value.bands, { type: 'peaking', frequency: 1000, gain: 0, q: 1 }]
  replaceProfile({ ...current.value, bands })
  selected.value = bands.length - 1
}
const removeBand = () => {
  const bands = current.value.bands.filter((_, i) => i != selected.value)
  replaceProfile({ ...current.value, bands })
}
const removeB = async() => {
  if (!await dialog.confirm({ message: t('advanced_eq_remove_confirm') })) return
  saveOptions({ profiles: [eq.value.profiles[0]], slot: 0 })
  clearModes()
}
const loadFile = async file => {
  if (!file) return
  error.value = ''
  picker.value.value = ''
  try {
    await importProfile(file)
    selected.value = 0
  } catch {
    error.value = 'advanced_eq_invalid'
  }
}
const exportFile = async() => {
  error.value = ''
  const profile = current.value
  try {
    const { canceled, filePath } = await openSaveDir({
      title: t('export'), defaultPath: 'advanced-eq.json', filters: [{ name: 'JSON', extensions: ['json'] }],
    })
    if (!canceled && filePath) await saveStrToFile(filePath, JSON.stringify(profile, null, 2))
  } catch {
    error.value = 'advanced_eq_save_error'
  }
}

const showTarget = ref(true)
const bank = computed(() => buildBank(current.value, eq.value.slot))
const path = values => values.map((db, i) => (i ? 'L' : 'M') + (i * 2) + ' ' + (70 - db * 35 / 12).toFixed(1)).join('')
const main = computed(() => path(bank.value.curve.map(row => row[0] - bank.value.trim)))
const side = computed(() => path(bank.value.curve.map(row => row[1] - bank.value.trim)))
const target = computed(() => showTarget.value && current.value.target && path(targetCurve(current.value, bank.value)))

const canvas = ref(null)
const spectrum = ref(true)
const visualAllowed = computed(() => isFeatureEnabled(appSetting, 'audioVisualization'))
const visible = ref(!document.hidden)
const visibilityChanged = () => { visible.value = !document.hidden }
onMounted(() => { document.addEventListener('visibilitychange', visibilityChanged) })
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', visibilityChanged)
  clearModes()
})

// Borrow the shared input analyser only while the graph is visible and playback is running.
watch(() => enabled.value && visualAllowed.value && spectrum.value && visible.value && isPlay.value && canvas.value, (element, _, onCleanup) => {
  if (!element) return
  const lease = acquireAnalyser()
  if (!lease) return
  const { analyser } = lease
  const bins = new Uint8Array(analyser.frequencyBinCount)
  const ctx = element.getContext('2d')
  ctx.fillStyle = getComputedStyle(element).color
  const scale = analyser.fftSize / analyser.context.sampleRate
  const indices = Array.from({ length: 120 }, (_, i) => Math.min(bins.length - 1, Math.round(20 * 1000 ** (i / 120) * scale)))
  const draw = () => {
    analyser.getByteFrequencyData(bins)
    ctx.clearRect(0, 0, 720, 140)
    for (let i = 0; i < indices.length; i++) ctx.fillRect(i * 6, 140, 5, -bins[indices[i]] * 140 / 255)
  }
  draw()
  const timer = setInterval(draw, 80)
  onCleanup(() => {
    clearInterval(timer)
    ctx.clearRect(0, 0, 720, 140)
    lease.release()
  })
}, { flush: 'post', immediate: true })
</script>

<style lang="less" module>
.panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: min(660px, 69vw);
  font-size: 12px;
}
.line {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  align-items: center;
  label {
    display: flex;
    gap: 4px;
    align-items: center;
  }
  input[type=number], .name, select, &.bands button[aria-pressed] {
    color: inherit;
    background: var(--color-content-background);
    border: 1px solid var(--color-primary-light-100-alpha-700);
    border-radius: 4px;
    padding: 3px 5px;
    font: inherit;
  }
  input[type=number] { width: 72px; }
  input:disabled { opacity: .45; }
  .name { flex: 1; min-width: 80px; }
}
.bands {
  gap: 5px;
  button[aria-pressed] {
    cursor: pointer;
    min-width: 25px;
    &[aria-pressed=true] {
      color: var(--color-primary-light-1000);
      background: var(--color-primary);
    }
  }
}
.note {
  color: var(--color-font-label);
  flex: 1;
  line-height: 1.45;
}
.error { color: var(--color-button-font-danger, #d33); }
.chart {
  position: relative;
  height: clamp(94px, 16vh, 135px);
  background: var(--color-primary-light-100-alpha-900);
  border-radius: 5px;
  overflow: hidden;
  canvas, svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  canvas { color: var(--color-primary); opacity: .22; }
  text { fill: var(--color-font-label); font-size: 14px; }
  .midLabel { fill: var(--color-primary-font); }
  .sideLabel { fill: #c5742e; }
  path {
    fill: none;
    stroke: var(--color-font-label);
    &.main { stroke: var(--color-primary); stroke-width: 2; }
    &.side { stroke: #de8a40; stroke-width: 2; }
  }
}
</style>
