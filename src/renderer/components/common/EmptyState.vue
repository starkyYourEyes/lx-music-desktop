<template>
  <div :class="[$style.empty, { [$style.compact]: compact }]" role="status">
    <svg-icon :name="icon" :class="[$style.icon, { turning: loading }]" />
    <div :class="$style.text">
      <p :class="$style.message">{{ message }}</p>
      <p v-if="detail" :class="$style.detail">{{ detail }}</p>
    </div>
    <slot />
  </div>
</template>

<script setup lang="ts">
withDefaults(defineProps<{
  message: string
  /** What to know or do about it, in smaller text. */
  detail?: string
  icon?: string
  /** The icon turns, at the speed of a record: something is on its way. */
  loading?: boolean
  /** One line, for a part of a page. */
  compact?: boolean
}>(), {
  detail: '',
  icon: 'ui-disc',
})
</script>

<style lang="less" module>
.empty {
  display: flex;
  flex-flow: column nowrap;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 220px;
  padding: 24px 20px;
  color: var(--color-font-label);
  text-align: center;

  > :global(.pill-btn) {
    margin-top: 6px;
  }
}

.empty .icon {
  flex: none;
  width: 32px;
  height: 32px;
}

.text {
  display: flex;
  flex-flow: column nowrap;
  align-items: inherit;
  gap: 10px;
}

.message {
  font-size: 15px;
}

.empty.compact {
  flex-flow: row wrap;
  justify-content: flex-start;
  gap: 8px 12px;
  min-height: 48px;
  padding: 0;
  text-align: left;

  .icon {
    width: 20px;
    height: 20px;
  }
  // As wide as its words, but a long text breaks its lines beside the icon instead of going below it
  .text {
    flex: 1 1 140px;
    align-items: flex-start;
    gap: 2px;
    max-width: max-content;
  }
  .message {
    font-size: 14px;
  }
}

.detail {
  max-width: 560px;
  font-size: 13px;
  line-height: 1.5;
  white-space: pre-line;
  overflow-wrap: anywhere;
}
</style>
