<template>
  <div :class="$style.volume" @wheel="handleWheel">
    <button type="button" class="icon-btn" :aria-label="label" @click="toggleMute">
      <svg-icon :name="icon" />
    </button>
    <base-slider-bar
      :class="[$style.slider, { [$style.muted]: isMute }]"
      :aria-label="label"
      keyboard
      :value="volume"
      :min="0"
      :max="1"
      :step="0.01"
      @change="handleUpdateVolume"
    />
  </div>
</template>

<script setup>
import { computed } from '@common/utils/vueTools'
import { useI18n } from '@renderer/plugins/i18n'
import { saveVolumeIsMute } from '@renderer/store/setting'
import { isMute, volume } from '@renderer/store/player/volume'

const t = useI18n()

const label = computed(() => isMute.value ? t('player__volume_muted') : `${t('player__volume')}${Math.round(volume.value * 100)}%`)
const icon = computed(() => isMute.value || !volume.value ? 'ui-volume-off' : volume.value < 0.5 ? 'ui-volume-low' : 'ui-volume')

const toggleMute = () => {
  saveVolumeIsMute(!isMute.value)
}
// Someone who moves the slider wants to hear something.
const handleUpdateVolume = value => {
  if (isMute.value) saveVolumeIsMute(false)
  window.app_event.setVolume(value)
}
const handleWheel = event => {
  handleUpdateVolume(Math.round(volume.value * 100 - event.deltaY / 50) / 100)
}
</script>

<style lang="less" module>
.volume {
  flex: none;
  display: flex;
  align-items: center;
  gap: 4px;
  padding-right: 6px;
}

.slider {
  width: 84px;
}
.muted {
  opacity: .45;
}

@container player-region (max-width: 59rem) {
  .volume {
    gap: 2px;
    padding-right: 4px;
  }
  .slider {
    width: 44px;
  }
}
</style>
