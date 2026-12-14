<template>
  <div :class="$style.space">
    <section :class="$style.section">
      <h3 :class="$style.title">{{ $t('player__sound_effect_reverb') }}</h3>
      <div :class="$style.list" role="radiogroup" :aria-label="$t('player__sound_effect_reverb')">
        <button
          type="button"
          role="radio"
          data-reverb=""
          :class="[$style.option, { [$style.selected]: space.reverb == '' }]"
          :aria-checked="space.reverb == ''"
          @click="handleSelect('')"
        >
          {{ $t('player__sound_effect_reverb_off') }}
        </button>
        <template v-for="group in groups" :key="group.id">
          <h4 :class="$style.group" :data-group="group.id">{{ $t(`player__sound_effect_reverb_group_${group.id}`) }}</h4>
          <button
            v-for="item in group.items"
            :key="item.file"
            type="button"
            role="radio"
            :data-reverb="item.file"
            :class="[$style.option, { [$style.selected]: space.reverb == item.file }]"
            :aria-checked="space.reverb == item.file"
            @click="handleSelect(item.file)"
          >
            {{ showDecay(item) ? `${$t(item.nameKey)} · ${item.rt60.toFixed(1)} s` : $t(item.nameKey) }}
          </button>
        </template>
      </div>
      <div :class="$style.row">
        <span :class="$style.label">{{ $t('player__sound_effect_reverb_mix') }}</span>
        <base-slider-bar
          :class="$style.slider"
          :value="space.mix"
          :min="0"
          :max="100"
          :step="1"
          :default-value="50"
          :disabled="space.reverb == ''"
          :keyboard="true"
          @change="handleMix"
          @commit="commitParams"
        />
        <span :class="$style.value">{{ space.mix }}</span>
      </div>
    </section>
    <section :class="[$style.section, $style.divided]">
      <div :class="$style.header">
        <h3 :class="$style.title">{{ $t('player__sound_effect_panner') }}</h3>
        <base-checkbox
          id="player__sound_effect_panner_enabled"
          :class="$style.checkbox"
          :label="$t('player__sound_effect_panner_enabled')"
          :model-value="space.panner.enable"
          @update:model-value="handleEnable"
        />
      </div>
      <div :class="$style.row">
        <span :class="$style.label">{{ $t('player__sound_effect_panner_sound_speed') }}</span>
        <base-slider-bar :class="$style.slider" :value="space.panner.speed" :min="1" :max="50" :step="1" :default-value="25" :keyboard="true" @change="handleSpeed" @commit="commitParams" />
        <span :class="$style.value">{{ space.panner.speed }}</span>
      </div>
      <div :class="$style.row">
        <span :class="$style.label">{{ $t('player__sound_effect_panner_sound_r') }}</span>
        <base-slider-bar :class="$style.slider" :value="space.panner.radius" :min="1" :max="30" :step="1" :default-value="5" :keyboard="true" @change="handleRadius" @commit="commitParams" />
        <span :class="$style.value">{{ space.panner.radius }}</span>
      </div>
    </section>
  </div>
</template>

<script setup>
import { computed } from '@common/utils/vueTools'
import { REVERBS } from '@common/soundEffect/reverbs'
import { soundEffectState, editParams, commitParams } from '@renderer/core/soundEffect/state'

const GROUPS = ['room', 'hall', 'special']

const space = computed(() => soundEffectState.params.space)
const groups = GROUPS.map(id => ({ id, items: REVERBS.filter(r => r.group == id) }))
/** Effects such as the telephone filter have no meaningful decay time */
const showDecay = item => item.group != 'special' && item.rt60 > 0

const handleSelect = file => {
  editParams(p => { p.space.reverb = file })
  commitParams()
}
const handleMix = value => {
  editParams(p => { p.space.mix = Math.round(value) })
}
const handleEnable = enable => {
  editParams(p => { p.space.panner.enable = enable })
  commitParams()
}
const handleSpeed = value => {
  editParams(p => { p.space.panner.speed = Math.round(value) })
}
const handleRadius = value => {
  editParams(p => { p.space.panner.radius = Math.round(value) })
}
</script>

<style lang="less" module>
.space {
  display: flex;
  flex-flow: column nowrap;
  gap: 15px;
}
.section {
  display: flex;
  flex-flow: column nowrap;
  gap: 10px;
}
.divided {
  padding-top: 15px;
  border-top: 1px dashed var(--color-primary-light-100-alpha-700);
}
.header {
  display: flex;
  flex-flow: row nowrap;
  justify-content: space-between;
  align-items: center;
}
.title {
  font-size: 14px;
  margin: 0;
}
.list {
  display: flex;
  flex-flow: row wrap;
  align-items: center;
  gap: 6px;
}
.group {
  flex: none;
  width: 100%;
  margin: 4px 0 0;
  font-size: 12px;
  font-weight: normal;
  color: var(--color-font-label);
}
.option {
  border: 1px solid var(--color-primary-light-100-alpha-700);
  border-radius: 4px;
  background: transparent;
  color: var(--color-font);
  padding: 3px 10px;
  font-size: 12px;
  cursor: pointer;
  &:hover {
    background-color: var(--color-primary-light-200-alpha-700);
  }
  &.selected {
    color: var(--color-primary-font);
    border-color: var(--color-primary);
    background-color: var(--color-primary-light-200-alpha-700);
  }
}
.row {
  display: flex;
  flex-flow: row nowrap;
  align-items: center;
  gap: 8px;
}
.label {
  flex: none;
  min-width: 70px;
  font-size: 12px;
}
.slider {
  flex: auto;
}
.value {
  flex: none;
  width: 40px;
  font-size: 12px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.checkbox {
  margin-right: 10px;
  font-size: 13px;
}
</style>
