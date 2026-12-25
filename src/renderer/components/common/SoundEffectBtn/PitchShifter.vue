<template>
  <div :class="$style.pitch">
    <div :class="$style.header">
      <h3 id="sound_effect_pitch" :class="$style.title">{{ $t('player__sound_effect_pitch_shifter') }}</h3>
      <button type="button" class="tool-btn" @click="handleReset">
        <svg-icon name="ui-reset" />{{ $t('player__sound_effect_pitch_shifter_reset_btn') }}
      </button>
    </div>
    <div :class="$style.row">
      <span :class="$style.label">{{ label }}</span>
      <base-slider-bar
        :class="$style.slider" aria-labelledby="sound_effect_pitch" :value="semitones" :min="-12" :max="12" :step="1" :origin="0"
        :default-value="0" :keyboard="true" @change="handleUpdatePitch" @commit="handleCommitPitch"
      />
      <span :class="$style.scale" aria-hidden="true"><span>−12</span><span>0</span><span>+12</span></span>
    </div>
    <p :class="$style.note">{{ $t('player__sound_effect_pitch_shifter_tip') }}</p>
  </div>
</template>

<script setup>
import { computed } from '@common/utils/vueTools'
import { useI18n } from '@renderer/plugins/i18n'
import { updateSetting } from '@renderer/store/setting'
import { getEffectValue, setEffectDraft, commitEffectDraft } from '@renderer/store/soundEffectDraft'
import { semitonesToFactor, factorToSemitones } from '@renderer/utils/soundEffect'

const t = useI18n()
const pitchKey = 'player.soundEffect.pitchShifter.playbackRate'

const semitones = computed(() => factorToSemitones(getEffectValue(pitchKey)))
const label = computed(() => {
  const value = semitones.value
  if (Math.abs(value) < 0.05) return t('player__sound_effect_pitch_shifter_original')
  return t('player__sound_effect_pitch_shifter_preset_semitones', { num: value > 0 ? `+${value}` : String(value) })
})

const handleReset = () => {
  updateSetting({ [pitchKey]: 1 })
}

const handleUpdatePitch = (value) => {
  setEffectDraft({ [pitchKey]: semitonesToFactor(value) })
}

const handleCommitPitch = () => {
  commitEffectDraft([pitchKey])
}
</script>

<style lang="less" module>
@import './controls.less';

.pitch {
  display: flex;
  flex-flow: column nowrap;
  gap: 10px;
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.title {
  font-size: 15px;
  font-weight: 600;
}

.row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  column-gap: 12px;
}

.label {
  // Wide enough for "+12 semitones" so the slider does not resize under the cursor.
  min-width: 96px;
  font-size: 13.5px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.row > .slider {
  .mixin-slider();
  width: 100%;
}

.scale {
  grid-column: 2;
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--color-font-label);

  // The outer numbers are equally wide, so that the 0 stands in the middle.
  > span {
    width: 28px;
    text-align: center;

    &:first-child {
      text-align: left;
    }
    &:last-child {
      text-align: right;
    }
  }
}

.note {
  max-width: 560px;
  margin: 6px 0 0;
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-line;
  color: var(--color-font-label);
}
</style>
