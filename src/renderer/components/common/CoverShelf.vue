<template>
  <common-page-section
    :title="title" :desc="desc" :count="count" :loading="loading" :error="error" :empty-text="emptyText" :refresh-label="refreshLabel"
    @refresh="emit('refresh')"
  >
    <template #actions>
      <slot name="actions" />
      <template v-if="canGoBack || canGoOn">
        <button type="button" class="icon-btn" :aria-label="$t('shelf__previous')" :disabled="!canGoBack" @click="turn(-1)"><svg-icon name="ui-back" /></button>
        <button type="button" class="icon-btn" :aria-label="$t('shelf__next')" :disabled="!canGoOn" @click="turn(1)"><svg-icon name="ui-chevron-right" /></button>
      </template>
    </template>
    <div ref="shelf" :class="$style.shelf" @scroll.passive="updateEnds"><slot /></div>
    <template #placeholder>
      <div :class="$style.shelf" aria-hidden="true">
        <span v-for="index in 8" :key="index" :class="$style.blank" />
      </div>
    </template>
  </common-page-section>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from '@common/utils/vueTools'
import { isShowAnimation } from '@renderer/store/setting'

/** A row of cover cards that scrolls sideways. The cards go into the default slot. */
const props = withDefaults(defineProps<{
  title: string
  desc?: string
  count: number
  loading?: boolean
  error?: string
  emptyText?: string
  refreshLabel?: string
}>(), {
  desc: '',
  error: '',
  emptyText: '',
  refreshLabel: '',
})

const emit = defineEmits<(event: 'refresh') => void>()

const shelf = ref<HTMLElement | null>(null)
const canGoBack = ref(false)
const canGoOn = ref(false)

const updateEnds = () => {
  const { scrollLeft = 0, scrollWidth = 0, clientWidth = 0 } = shelf.value ?? {}
  canGoBack.value = scrollLeft > 1
  canGoOn.value = scrollLeft < scrollWidth - clientWidth - 1
}

/** Goes on by as many cards as are in view. */
const turn = (direction: -1 | 1) => {
  const element = shelf.value
  if (!element) return
  const [first, second] = element.children as unknown as HTMLElement[]
  const step = second.offsetLeft - first.offsetLeft
  element.scrollBy({
    left: direction * Math.max(1, Math.round(element.clientWidth / step)) * step,
    behavior: isShowAnimation.value ? 'smooth' : 'auto',
  })
}

const resizeObserver = new ResizeObserver(updateEnds)
watch([shelf, () => props.count], ([element], [previous]) => {
  if (element != previous) {
    resizeObserver.disconnect()
    if (element) resizeObserver.observe(element)
  }
  updateEnds()
}, { flush: 'post' })
onBeforeUnmount(() => { resizeObserver.disconnect() })

defineExpose({
  scrollToStart() { shelf.value?.scrollTo({ left: 0 }) },
})
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.shelf {
  --cards: 7;
  display: grid;
  grid-auto-flow: column;
  // Whole cards: the next one starts beyond the edge.
  grid-auto-columns: calc((100% - (var(--cards) - 1) * 1.25rem) / var(--cards));
  gap: 20px;
  // Room for the shadows of the covers, which the scrolling would cut off
  margin: -6px -8px -10px;
  padding: 6px 8px 10px;
  overflow: auto hidden;
  scroll-snap-type: x proximity;
  scroll-padding: 0 8px;

  > * {
    scroll-snap-align: start;
  }

  &::-webkit-scrollbar {
    display: none;
  }
}

.blank::before {
  content: '';
  display: block;
  aspect-ratio: 1;
  margin-bottom: 44px;
  border-radius: @radius-cover;
  background-color: var(--color-fill-strong);
}

@container page-region (max-width: 66rem) {
  .shelf {
    --cards: 6;
  }
}
@container page-region (max-width: 54rem) {
  .shelf {
    --cards: 5;
  }
}
@container page-region (max-width: 40rem) {
  .shelf {
    --cards: 4;
  }
}
</style>
