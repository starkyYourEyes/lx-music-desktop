<template>
  <modern-bar detail progress-style="full" :show-queue="showQueue" @update:show-queue="emit('update:showQueue', $event)">
    <template #track>
      <button type="button" class="icon-btn" :aria-label="$t('comment__show')" :aria-pressed="isShowPlayComment" @click="setShowPlayComment(!isShowPlayComment)">
        <svg-icon name="ui-comment" />
      </button>
    </template>
    <template #tools>
      <div :class="$style.tools">
        <common-sound-effect-btn />
        <!-- What has been switched on under "more" shows, and is switched off again, right here. -->
        <button v-if="playbackRate != 1" type="button" class="icon-btn" :class="$style.rate" :aria-label="$t('player__playback_speed_reset')" @click="setRate(1)">
          {{ formatRate(playbackRate) }}
        </button>
        <button v-if="isShowLrcSelectContent" type="button" class="icon-btn" aria-pressed="true" :aria-label="$t('lyric__select_exit')" @click="setShowPlayLrcSelectContentLrc(false)">
          <svg-icon name="ui-text-select" />
        </button>
        <button v-if="isVisualizationOn" type="button" class="icon-btn" aria-pressed="true" :aria-label="$t('audio_visualization')" @click="setEnableAudioVisualization(false)">
          <svg-icon name="ui-waveform" />
        </button>
        <more-btn @lyric-settings="emit('lyricSettings')" />
      </div>
    </template>
  </modern-bar>
</template>

<script setup lang="ts">
import { computed } from '@common/utils/vueTools'
import { isFeatureEnabled } from '@common/performance/featurePolicy'
import { setShowPlayComment, setShowPlayLrcSelectContentLrc } from '@renderer/store/player/action'
import { playbackRate } from '@renderer/store/player/playbackRate'
import { isShowLrcSelectContent, isShowPlayComment } from '@renderer/store/player/state'
import { appSetting, setEnableAudioVisualization } from '@renderer/store/setting'
import ModernBar from '../PlayBar/ModernBar.vue'
import MoreBtn from './components/MoreBtn.vue'
import { formatRate, setRate } from './playbackRate'

defineProps<{ showQueue?: boolean }>()
const emit = defineEmits<{
  'update:showQueue': [isShow: boolean]
  lyricSettings: []
}>()

const isVisualizationOn = computed(() => appSetting['player.audioVisualization'] && isFeatureEnabled(appSetting, 'audioVisualization'))
</script>

<style lang="less" module>
.tools {
  display: flex;
  align-items: center;
  gap: 3px;
  margin-right: 9px;
  padding-right: 9px;
  border-right: 1px solid var(--color-line);
}

.tools .rate {
  width: auto;
  padding: 0 7px;
  color: var(--color-accent-font);
  font-size: 13px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

@container player-region (max-width: 59rem) {
  .tools {
    gap: 0;
    margin-right: 4px;
    padding-right: 4px;
  }
}
</style>
