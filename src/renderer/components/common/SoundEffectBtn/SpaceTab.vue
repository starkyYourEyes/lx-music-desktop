<template>
  <div :class="$style.space">
    <section :class="$style.section">
      <div :class="$style.groups" role="radiogroup" aria-labelledby="sound_effect_reverb">
        <div :class="$style.group">
          <h3 id="sound_effect_reverb" :class="$style.title">{{ $t('player__sound_effect_reverb') }}</h3>
          <div :class="$style.options">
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
          </div>
        </div>
        <div v-for="group in groups" :key="group.id" :class="$style.group">
          <h4 :class="$style.name" :data-group="group.id">{{ $t(`player__sound_effect_reverb_group_${group.id}`) }}</h4>
          <div :class="$style.options">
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
          </div>
        </div>
      </div>
      <div :class="$style.row">
        <span id="sound_effect_reverb_mix" :class="$style.name">{{ $t('player__sound_effect_reverb_mix') }}</span>
        <base-slider-bar
          :class="$style.slider"
          aria-labelledby="sound_effect_reverb_mix"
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
          :label="$t('player__sound_effect_panner_enabled')"
          :model-value="space.panner.enable"
          @update:model-value="handleEnable"
        />
      </div>
      <div :class="$style.row">
        <span id="sound_effect_panner_speed" :class="$style.name">{{ $t('player__sound_effect_panner_sound_speed') }}</span>
        <base-slider-bar
          :class="$style.slider" aria-labelledby="sound_effect_panner_speed" :value="space.panner.speed" :min="1" :max="50" :step="1"
          :default-value="25" :keyboard="true" @change="handleSpeed" @commit="commitParams"
        />
        <span :class="$style.value">{{ space.panner.speed }}</span>
      </div>
      <div :class="$style.row">
        <span id="sound_effect_panner_radius" :class="$style.name">{{ $t('player__sound_effect_panner_sound_r') }}</span>
        <base-slider-bar
          :class="$style.slider" aria-labelledby="sound_effect_panner_radius" :value="space.panner.radius" :min="1" :max="30" :step="1"
          :default-value="5" :keyboard="true" @change="handleRadius" @commit="commitParams"
        />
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
@import './controls.less';

.space {
  display: flex;
  flex-flow: column nowrap;
  gap: 18px;
}

.section {
  display: flex;
  flex-flow: column nowrap;
  gap: 10px;
}

.divided {
  padding-top: 18px;
  border-top: 1px solid var(--color-line);
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 13.5px;
}

.title {
  font-size: 15px;
  font-weight: 600;
}

.groups {
  display: flex;
  flex-flow: column nowrap;
  gap: 4px;
}

.group {
  display: flex;
  align-items: baseline;
  gap: 12px;

  > h3 {
    flex: none;
    width: 76px;
  }
}

// The names stand in one column, whatever they belong to.
.name {
  flex: none;
  width: 76px;
  font-size: 13px;
  font-weight: normal;
  color: var(--color-font-label);
}

.options {
  flex: auto;
  min-width: 0;
  display: flex;
  flex-flow: row wrap;
  gap: 2px;
}

.option {
  .mixin-tag();

  &.selected {
    font-weight: 550;
    color: var(--color-on-accent);
    background-color: var(--color-accent);
  }
}

.row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 30px;
}

.row > .slider {
  .mixin-slider();
  flex: auto;
}

.value {
  flex: none;
  width: 28px;
  font-size: 13px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

// Closer together, so that all of it fits into the lowest window
@media (max-height: 640px) {
  .space {
    gap: 10px;
  }
  .divided {
    padding-top: 10px;
  }
  .section {
    gap: 4px;
  }
  .groups {
    gap: 1px;
  }
  .row {
    min-height: 28px;
  }
}
</style>
