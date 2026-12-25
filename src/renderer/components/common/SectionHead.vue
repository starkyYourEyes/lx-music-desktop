<template>
  <div :class="$style.head">
    <div :class="$style.text">
      <h3 :class="$style.title">{{ title }}</h3>
      <p v-if="desc" :class="$style.desc">{{ desc }}</p>
    </div>
    <div :class="$style.actions"><slot /></div>
  </div>
</template>

<script setup lang="ts">
defineProps<{
  title: string
  desc?: string
}>()
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.head {
  display: flex;
  align-items: flex-end;
  gap: 16px;
  margin-bottom: 12px;
}

.text {
  flex: auto;
  min-width: 0;
}

.title {
  font-size: 18px;
  line-height: 1.35;
  font-weight: 650;
  .mixin-ellipsis-1();
}

.desc {
  margin-top: 2px;
  font-size: 13px;
  line-height: 1.4;
  color: var(--color-font-label);
  .mixin-ellipsis-1();
}

.actions {
  flex: none;
  display: flex;
  align-items: center;
  gap: 2px;
}
</style>
