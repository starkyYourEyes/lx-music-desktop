<template>
  <section :class="$style.panel" @dragover.prevent.stop @drop.prevent.stop="loadFile($event.dataTransfer.files[0])">
    <div :class="$style.line">
      <base-checkbox id="advanced-eq" :model-value="enabled" :label="$t('advanced_eq_enable')" @update:model-value="setEnabled" />
      <span :class="$style.note">{{ $t('advanced_eq_hint') }}</span>
    </div>
    <div :class="$style.line">
      <base-tab
        segmented :list="eq.profiles.map((_, index) => ({ id: index, label: index ? 'B' : 'A' }))"
        :model-value="eq.slot" @update:model-value="saveOptions({ slot: $event })"
      />
      <input :class="$style.name" :aria-label="$t('advanced_eq_name')" :value="current.name" maxlength="64" @change="rename">
      <button v-if="eq.profiles.length == 1" type="button" class="tool-btn" @click="replaceProfile(current, 1)">
        <svg-icon name="ui-copy" />{{ $t('advanced_eq_new_b') }}
      </button>
      <button v-else type="button" class="tool-btn" @click="removeB">
        <svg-icon name="ui-trash" />{{ $t('advanced_eq_remove_b') }}
      </button>
      <input ref="picker" type="file" hidden accept=".json" @change="loadFile($event.target.files[0])">
      <button type="button" class="tool-btn" :aria-label="$t('advanced_eq_import_hint')" @click="picker.click()">
        <svg-icon name="ui-import" />{{ $t('import') }} JSON
      </button>
      <button type="button" class="tool-btn" @click="exportFile">
        <svg-icon name="ui-export" />{{ $t('export') }}
      </button>
    </div>
    <p v-if="error || invalid" role="alert" :class="$style.error"><svg-icon name="ui-warning" />{{ $t(error || 'advanced_eq_invalid') }}</p>
    <div :class="$style.chart" :aria-label="$t('player__sound_effect_eq_curve_label')" ignore-tip role="img">
      <canvas ref="canvas" width="720" height="140" />
      <svg viewBox="0 0 720 140" preserveAspectRatio="none">
        <path :class="$style.grid" d="M0 35H720 M0 70H720 M0 105H720 M168 0V140 M408 0V140 M648 0V140" />
        <path v-if="target" :d="target" stroke-dasharray="5 4" />
        <path v-if="eq.ms" :class="$style.side" :d="side" />
        <path :class="$style.main" :d="main" />
      </svg>
      <span v-for="(label, i) in ['100 Hz', '1 kHz', '10 kHz']" :key="label" :class="$style.frequency" :style="{ left: `${(168 + i * 240) / 7.2}%` }">{{ label }}</span>
      <span :class="$style.gain">+12 dB</span>
      <span :class="[$style.gain, $style.low]">−12 dB</span>
      <span v-if="eq.ms" :class="$style.legend">
        <span>{{ $t('advanced_eq_mid') }}</span>
        <span :class="$style.sideName">{{ $t('advanced_eq_side') }}</span>
      </span>
    </div>
    <div :class="[$style.line, $style.checks]">
      <base-checkbox id="advanced-auto" :model-value="eq.auto" :label="$t('advanced_eq_auto') + ' ' + (-bank.trim).toFixed(1).replace('-', '−') + ' dB'" @update:model-value="saveOptions({ auto: $event })" />
      <base-checkbox id="advanced-ms" :model-value="eq.ms" label="M/S" @update:model-value="saveOptions({ ms: $event })" />
      <base-checkbox v-if="eq.profiles.length == 2" id="advanced-match" :model-value="eq.match" :label="$t('advanced_eq_match')" @update:model-value="saveOptions({ match: $event })" />
      <base-checkbox v-if="current.target" id="advanced-target" v-model="showTarget" :label="$t('advanced_eq_target')" />
      <span :aria-label="visualAllowed ? undefined : $t('advanced_eq_spectrum_tip')">
        <base-checkbox id="advanced-spectrum" :model-value="visualAllowed && spectrum" :disabled="!enabled || !visualAllowed" :label="$t('advanced_eq_spectrum')" @update:model-value="spectrum = $event" />
      </span>
    </div>
    <div :class="$style.line">
      <label v-for="key in ['input', 'output']" :key="key">
        <span>{{ $t('advanced_eq_' + key) }}</span>
        <input type="number" min="-24" max="24" step="any" :value="current[key + 'Gain']" @change="editNumber($event.target, key + 'Gain', true)">
        <span>dB</span>
      </label>
      <label>
        <span>{{ $t('advanced_eq_rate') }}</span>
        <select class="select-box" :value="eq.factor" @change="saveOptions({ factor: Number($event.target.value) })">
          <option v-for="factor in [1, 2, 4]" :key="factor" :value="factor">{{ factor }}×</option>
        </select>
      </label>
      <label>
        <span>{{ $t('advanced_eq_protect') }}</span>
        <select class="select-box" :value="eq.protect" @change="saveOptions({ protect: $event.target.value })">
          <option v-for="id in ['soft', 'limit', 'off']" :key="id" :value="id">{{ $t(id == 'off' ? 'player__sound_effect_reverb_off' : 'advanced_eq_' + id) }}</option>
        </select>
      </label>
    </div>
    <div :class="[$style.line, $style.bands]">
      <button
        v-for="(item, i) in current.bands" :key="i" type="button" :class="$style.band" :aria-pressed="selected == i"
        :aria-label="`${i + 1} · ${item.frequency} Hz · ${item.gain} dB`" @click="selected = i"
      >{{ i + 1 }}</button>
      <button type="button" class="tool-btn" :disabled="current.bands.length >= 40" @click="addBand">
        <svg-icon name="ui-plus" />{{ $t('advanced_eq_add') }}
      </button>
    </div>
    <div :class="$style.line">
      <label>
        <span>{{ $t('player__sound_effect_eq_type') }}</span>
        <select class="select-box" :value="band.type" @change="changeType($event.target.value)">
          <option v-for="type in types" :key="type" :value="type">{{ $t('player__sound_effect_eq_type_' + type) }}</option>
        </select>
      </label>
      <label v-for="field in fields" :key="field.key">
        <span>{{ $t(field.label) }}</span>
        <input
          type="number" :min="field.min" :max="field.max" step="any" :value="band[field.key]"
          :disabled="field.key == 'gain' && band.type.endsWith('pass')" @change="editNumber($event.target, field.key)"
        >
        <span v-if="field.unit">{{ field.unit }}</span>
      </label>
      <label v-if="eq.ms">
        <span>{{ $t('advanced_eq_channel') }}</span>
        <select class="select-box" :value="band.channel || 'both'" @change="editBand({ channel: $event.target.value })">
          <option v-for="channel in ['both', 'mid', 'side']" :key="channel" :value="channel">{{ $t('advanced_eq_' + channel) }}</option>
        </select>
      </label>
    </div>
    <div :class="$style.line">
      <button
        v-for="mode in ['solo', 'mute', 'bypass']" :key="mode" type="button" :class="['tool-btn', $style.toggle]" :disabled="!enabled"
        :aria-pressed="modes[eq.slot][selected] == mode" @click="toggleMode(selected, mode)"
      >{{ $t('advanced_eq_' + mode) }}</button>
      <span :class="$style.note">{{ $t('advanced_eq_modes') }}</span>
      <button type="button" class="tool-btn" :disabled="current.bands.length == 1" @click="removeBand">
        <svg-icon name="ui-trash" />{{ $t('player__sound_effect_eq_delete') }}
      </button>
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
  { key: 'frequency', label: 'player__sound_effect_eq_freq', unit: 'Hz', min: 20, max: Math.min(20000, (getEffectsSampleRate() ?? 48000) / 2 - 1) },
  { key: 'gain', label: 'player__sound_effect_eq_gain', unit: 'dB', min: -24, max: 24 },
  { key: 'q', label: 'player__sound_effect_eq_q', unit: '', min: 0.1, max: 10 },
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
@import '@renderer/components/common/SoundEffectBtn/controls.less';

.panel {
  flex: 1 0 auto;
  display: flex;
  flex-flow: column nowrap;
  gap: 10px;
  font-size: 13px;
}

.line {
  display: flex;
  flex-flow: row wrap;
  align-items: center;
  gap: 8px 16px;

  > label {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--color-font-label);
  }

  input[type="number"], .name {
    .mixin-field();
  }

  input[type="number"] {
    width: 76px;
    padding-right: 6px;
    font-variant-numeric: tabular-nums;
  }

  .name {
    flex: 1 1 0;
    min-width: 90px;
    height: 34px;
  }

  > .name, > :global(.tool-btn) + :global(.tool-btn) {
    margin-left: -8px;
  }

  > label :global(.select-box) {
    min-width: 84px;
  }
}

.checks {
  min-height: 28px;
}

.note {
  flex: 1 1 0;
  min-width: 180px;
  font-size: 13px;
  line-height: 1.45;
  color: var(--color-font-label);
}

.error {
  .mixin-error();
}

.bands {
  gap: 6px;
  padding-top: 12px;
  border-top: 1px solid var(--color-line);
}

.band {
  .mixin-tag();
  min-width: 34px;
  height: 34px;
  padding: 0 6px;
  font-variant-numeric: tabular-nums;
  box-shadow: inset 0 0 0 1px var(--color-line);

  &[aria-pressed="true"] {
    font-weight: 550;
    color: var(--color-on-accent);
    background-color: var(--color-accent);
    box-shadow: none;
  }
}

.line .toggle[aria-pressed="true"] {
  color: var(--color-on-accent);
  background-color: var(--color-accent);
  box-shadow: none;
}

.chart {
  // The side channel: a colour that differs from the accent in every theme and is as easy to see.
  // The hue is a quoted max() because Less would compute it itself and postcss-calc does not know the "h" in a calc().
  --color-side: oklch(from var(--color-accent-font) clamp(.55, l, .75) max(c, .13) ~"max(0, h + 150)");
  flex: none;
  position: relative;
  height: clamp(94px, 13vh, 122px);
  border-radius: @radius-control;
  background-color: var(--color-fill);
  overflow: hidden;

  canvas, svg {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
  }

  canvas {
    color: var(--color-accent-font);
    opacity: .22;
  }

  path {
    fill: none;
    stroke: var(--color-font-label);
    vector-effect: non-scaling-stroke;

    &.grid {
      stroke: var(--color-line);
    }
    &.main {
      stroke: var(--color-accent-font);
      stroke-width: 2;
    }
    &.side {
      stroke: var(--color-side);
      stroke-width: 2;
    }
  }

  // The labels are not part of the drawing, which is stretched to the size of the panel.
  // Their edge keeps them readable where a curve runs through them.
  > span {
    @edge: 0 0 3px var(--color-raised-background);
    position: absolute;
    font-size: 12px;
    line-height: 1;
    white-space: nowrap;
    color: var(--color-font-label);
    text-shadow: @edge, @edge, @edge;
  }
}

.chart > .frequency {
  bottom: 5px;
  margin-left: 4px;
}

// Beside their lines, on the far side of the curves
.chart > .gain {
  left: 6px;
  bottom: 75%;
  margin-bottom: 3px;

  &.low {
    bottom: auto;
    top: 75%;
    margin: 3px 0 0;
  }
}

.chart > .legend {
  top: 7px;
  right: 10px;
  display: flex;
  gap: 14px;

  > span {
    display: flex;
    align-items: center;
    gap: 6px;

    &::before {
      content: '';
      width: 14px;
      height: 2px;
      border-radius: 1px;
      background-color: var(--color-accent-font);
    }
    &.sideName::before {
      background-color: var(--color-side);
    }
  }
}
</style>
