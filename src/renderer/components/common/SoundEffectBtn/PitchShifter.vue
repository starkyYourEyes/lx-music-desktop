<template>
  <div :class="$style.contnet">
    <div class="player__sound_effect_title" :class="$style.header">
      <h3>
        {{ $t('player__sound_effect_pitch_shifter') }}
        <svg-icon class="help-icon" name="information-slab-circle-outline" :aria-label="$t('player__sound_effect_pitch_shifter_tip')" />
      </h3>
      <base-btn min @click="handleReset">{{ $t('player__sound_effect_pitch_shifter_reset_btn') }}</base-btn>
    </div>
    <div :class="$style.eqList">
      <div :class="$style.eqItem">
        <span :class="$style.label">{{ label }}</span>
        <base-slider-bar :class="$style.slider" :value="semitones" :min="-12" :max="12" :step="1" :origin="0" :default-value="0" :keyboard="true" @change="handleUpdatePitch" @commit="handleCommitPitch" />
      </div>
    </div>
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
.contnet {
  display: flex;
  flex-flow: column nowrap;
  gap: 8px;
  min-height: 0;
  flex: none;
}
.header {
  display: flex;
  flex-flow: row nowrap;
  justify-content: space-between;
  align-items: center;
  padding-bottom: 5px;
  // padding-top: 5px;
}
.eqList {
  display: flex;
  flex-flow: column nowrap;
  gap: 15px;
  width: 100%;
}
.eqItem {
  display: flex;
  flex-flow: row nowrap;
  gap: 8px;
}
.label {
  flex: none;
  // Wide enough for "+12 semitones" so the slider does not resize under the cursor.
  min-width: 84px;
  font-size: 12px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.value {
  flex: none;
  width: 40px;
  font-size: 12px;
  text-align: center;

  &.active {
    color: var(--color-primary-font);
  }
}

.footer {
  display: flex;
  flex-flow: row nowrap;
  // justify-content: space-between;
  justify-content: center;
  align-items: center;
  // font-size: 13px;
  span {
    line-height: 1.2;
  }
}

.slider {
  flex: auto;
}

.checkbox {
  margin-right: 10px;
  font-size: 13px;
}

.saveList {
  display: flex;
  flex-flow: row wrap;
  margin-top: 10px;
  gap: 10px;
}

</style>
