<template>
  <span :class="$style.clock">
    <span :class="$style.size">{{ texts[0] }}</span>
    <span :class="$style.strip" :style="{ transform: `translateY(${-current * pitch}px)` }">
      <span v-for="(text, index) in texts" :key="index" :style="{ height: rowHeight }" :aria-hidden="index != current">{{ text }}</span>
    </span>
  </span>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from '@common/utils/vueTools'
import { formatPlayTime2 } from '@common/utils/common'
import { playProgress } from '@renderer/store/player/playProgress'

/**
 * The time of the song. The next seconds are drawn beforehand, one below the other, and the strip moves on by one each
 * second. With a text that changes, the page would be laid out and drawn again each time. Chromium keeps the memory it
 * needs for drawing, up to 16 MiB, until nothing was drawn for a whole second.
 */
const props = defineProps({
  withTotal: {
    type: Boolean,
    default: false,
  },
})

const ROWS = 10
const ROW_HEIGHT = 24

const second = computed(() => Math.trunc(playProgress.nowPlayTime))
const current = computed(() => second.value % ROWS)
const first = computed(() => second.value - current.value)
const texts = computed(() => Array.from({ length: ROWS }, (_, index) =>
  formatPlayTime2(first.value + index) + (props.withTotal ? ` / ${playProgress.maxPlayTimeStr}` : '')))

// The rows are at whole pixels of the screen, or the digits would be blurred.
const ratio = ref(window.devicePixelRatio)
const pitch = computed(() => Math.ceil(ROW_HEIGHT * ratio.value) / ratio.value)
// The browser cuts a length down to 1/64 of a pixel of the screen. With a quarter of that more it is still the one that is meant.
const rowHeight = computed(() => `${pitch.value + 1 / 256 / ratio.value}px`)
const updateRatio = () => { ratio.value = window.devicePixelRatio }
onMounted(() => { window.addEventListener('resize', updateRatio) })
onBeforeUnmount(() => { window.removeEventListener('resize', updateRatio) })
</script>

<style lang="less" module>
.clock {
  position: relative;
  display: block;
  overflow-y: clip;
}
.size {
  visibility: hidden;
}
.strip {
  position: absolute;
  top: 0;
  left: 0;

  > span {
    display: block;
  }
}
// Only there text has no smoothing with colours to lose: a layer of its own cannot have it.
:global(.transparent) .strip {
  will-change: transform;
}
</style>
