<template>
  <div :class="$style.inspector" role="group" :aria-label="title">
    <strong :class="$style.title">{{ title }}</strong>
    <label :class="$style.item">
      <span :class="$style.label">{{ $t('player__sound_effect_eq_type') }}</span>
      <select :class="$style.field" data-field="type" :value="band.type" @change="handleType">
        <option v-for="type in TYPES" :key="type" :value="type">{{ $t(`player__sound_effect_eq_type_${type}`) }}</option>
      </select>
    </label>
    <label v-for="item in NUMBER_FIELDS" :key="item.key" :class="$style.item">
      <span :class="$style.label">{{ $t(item.label) }}</span>
      <input
        :class="[$style.field, $style.number]"
        type="number"
        :data-field="item.key"
        :min="item.min"
        :max="item.max"
        :step="item.step"
        :value="format(item.key, band[item.key])"
        :disabled="item.key == 'q' && band.type != 'peaking'"
        @change="handleNumber(item.key, $event)"
      >
      <span v-if="item.unit" :class="$style.unit">{{ item.unit }}</span>
    </label>
    <base-btn min :class="$style.delete" data-action="delete-band" @click="emit('remove')">{{ $t('player__sound_effect_eq_delete') }}</base-btn>
  </div>
</template>

<script setup>
import { computed } from '@common/utils/vueTools'
import { clampBand } from '@common/soundEffect/eqMath'
import { useI18n } from '@renderer/plugins/i18n'

const props = defineProps({
  band: { type: Object, required: true },
  index: { type: Number, required: true },
})
const emit = defineEmits(['update', 'remove'])

const t = useI18n()

const TYPES = ['peaking', 'lowshelf', 'highshelf']
const NUMBER_FIELDS = [
  { key: 'freq', label: 'player__sound_effect_eq_freq', unit: 'Hz', min: 20, max: 20000, step: 1 },
  { key: 'gain', label: 'player__sound_effect_eq_gain', unit: 'dB', min: -15, max: 15, step: 0.5 },
  { key: 'q', label: 'player__sound_effect_eq_q', unit: '', min: 0.3, max: 10, step: 0.01 },
]
const DECIMALS = { freq: 0, gain: 1, q: 2 }

const title = computed(() => t('player__sound_effect_eq_band_label', { num: props.index + 1 }))

const format = (key, value) => Number(value).toFixed(DECIMALS[key])

const handleType = event => {
  const type = event.target.value
  if (TYPES.includes(type) && type != props.band.type) emit('update', { type })
}

/** Commits on change (blur or Enter): unreadable input reverts, out-of-range input is clamped. */
const handleNumber = (key, event) => {
  const target = event.target
  const text = String(target.value).trim()
  const raw = Number(text)
  if (!text || !Number.isFinite(raw)) {
    target.value = format(key, props.band[key])
    return
  }
  const scale = 10 ** DECIMALS[key]
  const value = Math.round(clampBand({ ...props.band, [key]: raw })[key] * scale) / scale
  target.value = format(key, value)
  if (value != props.band[key]) emit('update', { [key]: value })
}
</script>

<style lang="less" module>
.inspector {
  display: flex;
  flex-flow: row wrap;
  align-items: center;
  gap: 8px 14px;
  padding: 6px 10px;
  border-radius: 6px;
  background-color: var(--color-primary-light-100-alpha-900);
  border: 1px solid var(--color-primary-light-100-alpha-700);
  font-size: 12px;
}

.title {
  font-weight: 600;
  color: var(--color-font);
}

.item {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--color-font-label);
}

.field {
  height: 22px;
  box-sizing: border-box;
  padding: 0 4px;
  font-size: 12px;
  color: var(--color-font);
  background-color: var(--color-content-background);
  border: 1px solid var(--color-primary-light-100-alpha-700);
  border-radius: 4px;
  outline: none;
  &:focus {
    border-color: var(--color-primary);
  }
  &:disabled {
    opacity: .5;
  }
}

.number {
  width: 64px;
}

.unit {
  color: var(--color-font-label);
}

.delete {
  margin-left: auto;
}
</style>
