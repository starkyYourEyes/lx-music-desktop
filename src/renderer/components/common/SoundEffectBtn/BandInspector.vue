<template>
  <div :class="$style.inspector" role="group" aria-labelledby="sound_effect_band">
    <strong id="sound_effect_band" :class="$style.title">{{ title }}</strong>
    <label :class="$style.item">
      <span>{{ $t('player__sound_effect_eq_type') }}</span>
      <select :class="['select-box', $style.type]" data-field="type" :value="band.type" @change="handleType">
        <option v-for="type in TYPES" :key="type" :value="type">{{ $t(`player__sound_effect_eq_type_${type}`) }}</option>
      </select>
    </label>
    <label v-for="item in NUMBER_FIELDS" :key="item.key" :class="$style.item">
      <span>{{ $t(item.label) }}</span>
      <input
        :class="$style.number"
        type="number"
        :data-field="item.key"
        :min="item.min"
        :max="item.max"
        :step="item.step"
        :value="format(item.key, band[item.key])"
        :disabled="item.key == 'q' && band.type != 'peaking'"
        @change="handleNumber(item.key, $event)"
      >
      <span v-if="item.unit">{{ item.unit }}</span>
    </label>
    <button type="button" :class="['icon-btn', $style.delete]" data-action="delete-band" :aria-label="$t('player__sound_effect_eq_delete')" @click="emit('remove')">
      <svg-icon name="ui-trash" />
    </button>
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
@import './controls.less';

.inspector {
  display: flex;
  flex-flow: row wrap;
  align-items: center;
  gap: 8px 12px;
  min-height: 34px;
  font-size: 13px;
}

.title {
  font-weight: 600;
}

.item {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--color-font-label);
}

.inspector .type {
  min-width: 100px;
}

.number {
  .mixin-field();
  width: 68px;
  padding-right: 6px;
  font-variant-numeric: tabular-nums;
}

.delete {
  margin-left: auto;
}
</style>
