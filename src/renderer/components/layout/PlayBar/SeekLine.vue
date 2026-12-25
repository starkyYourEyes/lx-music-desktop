<template>
  <div
    ref="dom_track"
    :class="[$style.track, inline ? $style.inline : $style.edge]"
    role="slider"
    tabindex="0"
    :aria-label="$t('player__progress')"
    aria-valuemin="0"
    :aria-valuemax="Math.round(playProgress.maxPlayTime)"
    :aria-valuenow="Math.round(playProgress.nowPlayTime)"
    :aria-valuetext="`${nowPlayTimeStr} / ${maxPlayTimeStr}`"
    ignore-tip
    @mousedown="handlePress"
    @mousemove="handleMove"
    @mouseleave="handleLeave"
    @keydown.left.prevent="seekBy(-5)"
    @keydown.right.prevent="seekBy(5)"
  >
    <common-progress-bar
      :class-name="$style.line"
      :progress="progress"
      :handle-transition-end="handleTransitionEnd"
      :is-active-transition="isActiveTransition"
    />
    <!-- As wide as the line, so a move in percent stays a cheap transform. -->
    <span :class="[$style.rail, { [$style.moving]: isActiveTransition }]" :style="{ transform: `translateX(clamp(5px, ${position}%, 100% - 5px))` }" aria-hidden="true">
      <span :class="$style.thumb" />
    </span>
    <span v-if="pointer != null && playProgress.maxPlayTime" :class="$style.tooltip" :style="{ left: `clamp(24px, ${pointer * 100}%, 100% - 24px)` }" aria-hidden="true">
      {{ formatPlayTime2(pointer * playProgress.maxPlayTime) }}
    </span>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref } from '@common/utils/vueTools'
import { formatPlayTime2 } from '@common/utils/common'
import { playProgress } from '@renderer/store/player/playProgress'
import usePlayProgress from '@renderer/utils/compositions/usePlayProgress'

defineProps({
  /** A line of its own among other controls, instead of the upper edge of the bar. */
  inline: {
    type: Boolean,
    default: false,
  },
})

const {
  progress,
  nowPlayTimeStr,
  maxPlayTimeStr,
  isActiveTransition,
  handleTransitionEnd,
} = usePlayProgress()

const position = computed(() => Math.min(Math.max(progress.value || 0, 0), 1) * 100)

// Where the pointer is on the line, from 0 to 1. A press keeps it alive outside of the line.
const dom_track = ref(null)
const pointer = ref(null)
let isPressed = false

const handleMove = event => {
  if (!dom_track.value) return
  const { left, width } = dom_track.value.getBoundingClientRect()
  pointer.value = Math.min(Math.max((event.clientX - left) / width, 0), 1)
}
const handleLeave = () => {
  if (!isPressed) pointer.value = null
}
const handleRelease = event => {
  isPressed = false
  document.removeEventListener('mousemove', handleMove)
  document.removeEventListener('mouseup', handleRelease)
  if (!dom_track.value?.contains(event?.target)) pointer.value = null
}
const handlePress = () => {
  isPressed = true
  document.addEventListener('mousemove', handleMove)
  document.addEventListener('mouseup', handleRelease)
}
onBeforeUnmount(handleRelease)

const seekBy = seconds => {
  if (!playProgress.maxPlayTime) return
  window.app_event.setProgress(Math.min(Math.max(playProgress.nowPlayTime + seconds, 0), playProgress.maxPlayTime), 'bar')
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.track {
  --line-height: 3px;
  position: relative;
  height: 14px;
  outline: none;
  -webkit-app-region: no-drag;

  // The slim line is drawn in the middle, all of the track takes the pointer.
  .line {
    position: absolute;
    top: calc(50% - var(--line-height) / 2);
    left: 0;
    height: var(--line-height);
    border-radius: 0;
    background-color: var(--color-fill-strong);
  }

  &:hover,
  &:focus-visible {
    --line-height: 5px;
  }
  &:focus-visible .thumb {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }
}

.edge {
  position: absolute;
  z-index: 1;
  top: -7px;
  left: 0;
  width: 100%;
}
.inline {
  flex: auto;
  min-width: 0;

  .line {
    border-radius: 3px;
  }
}

// Between the buttons of a narrow window there is no room for a line.
@container player-region (max-width: 84rem) {
  .inline {
    position: absolute;
    z-index: 1;
    top: -7px;
    left: 0;
    width: 100%;

    .line {
      border-radius: 0;
    }
  }
}

.rail {
  position: absolute;
  top: 50%;
  left: 0;
  width: 100%;
  height: 0;
  pointer-events: none;
  will-change: transform; // it moves four times a second, and would redraw a part of the window each time
}
.moving {
  transition: transform .2s ease-out;
}
.thumb {
  position: absolute;
  top: -5.5px;
  left: -5.5px;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background-color: var(--color-accent);
  box-shadow: 0 0 0 2px var(--color-content-background);
}

.tooltip {
  position: absolute;
  z-index: 1;
  bottom: 100%;
  margin-bottom: 4px;
  padding: 4px 7px;
  border-radius: 6px;
  color: var(--color-font);
  background-color: var(--color-raised-background);
  box-shadow: var(--shadow-pop);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
  white-space: nowrap;
  transform: translateX(-50%);
  pointer-events: none;
}
</style>
