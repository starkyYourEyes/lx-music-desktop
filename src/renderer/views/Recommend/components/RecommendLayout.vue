<template>
  <div :class="$style.page">
    <common-page-header :title="title" :note="note">
      <slot name="actions" />
      <button v-if="refreshLabel" type="button" class="icon-btn" :aria-label="refreshLabel" :disabled="refreshing" @click="emit('refresh')">
        <svg-icon name="ui-sync" :class="{ turning: refreshing }" />
      </button>
    </common-page-header>
    <div ref="content" class="scroll" :class="$style.content">
      <common-empty-state v-if="error && !refreshing" compact icon="ui-warning" :message="error">
        <button type="button" class="tool-btn" @click="emit('refresh')"><span>{{ $t('retry') }}</span></button>
      </common-empty-state>
      <common-empty-state v-if="notice" compact icon="ui-warning" :message="notice">
        <button type="button" class="icon-btn" :aria-label="$t('close')" @click="emit('dismiss')"><svg-icon name="ui-close" /></button>
      </common-empty-state>
      <slot />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from '@common/utils/vueTools'

/** The page of a platform: its header, what went wrong, and below that sections one under the other. */
withDefaults(defineProps<{
  title: string
  note?: string
  refreshLabel?: string
  refreshing?: boolean
  /** The page did not load the last time. Comes with a button that tries again. */
  error?: string
  /** Something else failed, such as playing a playlist. */
  notice?: string
}>(), {
  note: '',
  refreshLabel: '',
  error: '',
  notice: '',
})

const emit = defineEmits<(event: 'refresh' | 'dismiss') => void>()

const content = ref<HTMLElement | null>(null)

defineExpose({
  getScrollTop: () => content.value?.scrollTop ?? 0,
  scrollTo(top: number) { content.value?.scrollTo({ top }) },
})
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.page {
  height: 100%;
  display: flex;
  flex-flow: column nowrap;
}

.content {
  flex: auto;
  min-height: 0;
  display: flex;
  flex-flow: column nowrap;
  gap: 30px;
  // The scrollbar lies in the padding: what is below ends where the header above ends.
  padding: 4px (@page-padding - 6px) 30px @page-padding;
  overflow: hidden auto;
  scrollbar-gutter: stable;

  > * {
    flex: none;
  }
  // A page that has nothing but its state, which then stands in the middle
  > :only-child {
    flex: auto;
  }
}

@media (max-height: 640px) {
  .content {
    gap: 22px;
    padding: 2px 12px 20px 18px;
  }
}
</style>
