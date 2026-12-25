<template>
  <material-popup-btn ref="dom_popup" :class="$style.content">
    <button type="button" class="icon-btn" :aria-label="$t('list__more')" ignore-tip>
      <svg-icon name="ui-more" />
    </button>
    <template #content>
      <div :class="$style.panel">
        <section :class="$style.speed">
          <div :class="$style.speedHead">
            <svg-icon name="ui-speed" />
            <span>{{ $t('player__playback_speed') }}</span>
            <output>{{ formatRate(playbackRate) }}</output>
          </div>
          <base-slider-bar
            :class="$style.slider"
            keyboard
            :aria-label="$t('player__playback_speed')"
            :value="playbackRate"
            :min="0.5"
            :max="2"
            :step="0.01"
            :origin="1"
            :default-value="1"
            @change="setRate"
          />
          <div :class="$style.rates">
            <button v-for="rate in RATES" :key="rate" type="button" :aria-pressed="playbackRate == rate" @click="setRate(rate)">{{ formatRate(rate) }}</button>
          </div>
          <base-checkbox
            id="player__playback_preserves_pitch"
            :model-value="appSetting['player.preservesPitch']"
            :label="$t('player__playback_preserves_pitch')"
            @update:model-value="updateSetting({ 'player.preservesPitch': $event })"
          />
        </section>
        <button v-for="entry in entries" :key="entry.icon" type="button" :class="$style.entry" :aria-pressed="entry.isOn" @click="handleClick(entry)">
          <svg-icon :name="entry.icon" />
          <span>{{ entry.name }}</span>
          <svg-icon v-if="entry.isOn" name="ui-check" />
        </button>
      </div>
    </template>
  </material-popup-btn>
</template>

<script setup lang="ts">
import { computed, ref } from '@common/utils/vueTools'
import { isFeatureEnabled } from '@common/performance/featurePolicy'
import { useI18n } from '@renderer/plugins/i18n'
import { isFullscreen } from '@renderer/store'
import { setShowPlayLrcSelectContentLrc } from '@renderer/store/player/action'
import { playbackRate } from '@renderer/store/player/playbackRate'
import { isShowLrcSelectContent } from '@renderer/store/player/state'
import { appSetting, setEnableAudioVisualization, updateSetting } from '@renderer/store/setting'
import { setFullScreen } from '@renderer/utils/ipc'
import { formatRate, setRate } from '../playbackRate'

interface Entry {
  icon: string
  name: string
  /** Only for an entry that switches something on and off. */
  isOn?: boolean
  action: () => void
}

const RATES = [0.75, 1, 1.25, 1.5, 2]

const emit = defineEmits<{ lyricSettings: [] }>()

const t = useI18n()
const dom_popup = ref<{ hide: () => void } | null>(null)

const entries = computed(() => {
  const isVisualizationOn = appSetting['player.audioVisualization']
  const entries: Entry[] = [
    { icon: 'ui-text-size', name: t('lyric_menu__title'), action: () => { emit('lyricSettings') } },
    { icon: 'ui-text-select', name: t('lyric__select'), isOn: isShowLrcSelectContent.value, action: () => { setShowPlayLrcSelectContentLrc(!isShowLrcSelectContent.value) } },
  ]
  if (isFeatureEnabled(appSetting, 'audioVisualization')) {
    entries.push({ icon: 'ui-waveform', name: t('audio_visualization'), isOn: isVisualizationOn, action: () => { setEnableAudioVisualization(!isVisualizationOn) } })
  }
  entries.push({
    icon: isFullscreen.value ? 'ui-fullscreen-exit' : 'ui-fullscreen',
    name: t(isFullscreen.value ? 'fullscreen_exit' : 'fullscreen'),
    action: () => {
      void setFullScreen(!isFullscreen.value).then(isOn => { isFullscreen.value = isOn })
    },
  })
  return entries
})

const handleClick = (entry: Entry) => {
  dom_popup.value?.hide()
  entry.action()
}
</script>

<style lang="less" module>
.content {
  flex: none;
  display: inline-flex;
}

.panel {
  display: flex;
  flex-direction: column;
  width: 264px;
  margin: -4px;
}

.speed {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 6px;
  padding: 6px 10px 12px;
  border-bottom: 1px solid var(--color-line);
  font-size: 13px;
}

.speedHead {
  display: flex;
  align-items: center;
  gap: 10px;

  > :global(.svg-icon) {
    width: 18px;
    height: 18px;
  }

  output {
    margin-left: auto;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
}

.slider {
  width: 100%;
}

.rates {
  display: flex;
  gap: 4px;

  button {
    flex: 1 1 0;
    height: 28px;
    padding: 0;
    border: none;
    border-radius: 6px;
    color: var(--color-font);
    background-color: var(--color-fill);
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
    cursor: pointer;

    &:hover {
      background-color: var(--color-fill-strong);
    }

    &:focus-visible {
      outline: 2px solid var(--color-accent);
    }

    &[aria-pressed="true"] {
      color: var(--color-on-accent);
      background-color: var(--color-accent);
    }
  }
}

.entry {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 34px;
  padding: 0 10px;
  border: none;
  border-radius: 6px;
  color: var(--color-font);
  background-color: transparent;
  font-size: 13px;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;

  > :global(.svg-icon) {
    flex: none;
    width: 18px;
    height: 18px;
  }

  span {
    flex: auto;
  }

  &:hover,
  &:focus-visible {
    background-color: var(--color-fill);
    outline: none;
  }

  &:active {
    background-color: var(--color-fill-strong);
  }

  &[aria-pressed="true"] {
    color: var(--color-accent-font);
    font-weight: 600;
  }
}
</style>
