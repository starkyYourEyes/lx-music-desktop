<template>
  <header :class="$style.header">
    <h2 :class="$style.title" :title="title">{{ title }}</h2>
    <p v-if="note" :class="$style.note">{{ note }}</p>
    <div v-if="$slots.default" :class="$style.actions"><slot /></div>
  </header>
</template>

<script setup lang="ts">
defineProps<{
  title: string
  /** One fact beside the title, such as the number of songs. */
  note?: string
}>()
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.header {
  flex: none;
  min-width: 0;
  min-height: 42px;
  display: flex;
  align-items: baseline;
  gap: 12px;
  padding: 12px @page-padding 14px;
}

.title {
  min-width: 0;
  font-size: 26px;
  line-height: 42px;
  font-weight: 650;
  letter-spacing: -.01em;
  .mixin-ellipsis-1();
}

.note {
  flex: 0 1 auto;
  min-width: 0;
  font-size: 13.5px;
  color: var(--color-font-label);
  .mixin-ellipsis-1();
}

.actions {
  flex: none;
  align-self: center;
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
}

@media (max-height: 640px) {
  .header {
    padding: 2px 18px 6px;
  }
  .title {
    font-size: 20px;
    line-height: 38px;
  }
}
</style>
