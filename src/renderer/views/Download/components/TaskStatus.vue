<template>
  <div :class="$style.status">
    <p :class="$style.line">
      <svg-icon v-if="task.status == downloadStatus.ERROR" name="ui-warning" :class="$style.warning" />
      <span :class="$style.text" :aria-label="task.statusText">{{ task.statusText }}</span>
      <span v-if="isShowProgress" :class="$style.amount">{{ amount }}</span>
    </p>
    <div v-if="isShowProgress" :class="$style.track">
      <div :class="$style.bar" :style="{ transform: `scaleX(${task.progress / 100})` }" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from '@common/utils/vueTools'
import { downloadStatus } from '@renderer/store/download/state'

const props = defineProps<{ task: LX.Download.ListItem }>()

const isShowProgress = computed(() => {
  return props.task.status == downloadStatus.RUN || (props.task.status != downloadStatus.COMPLETED && props.task.progress > 0)
})
const amount = computed(() => {
  const { status, speed, progress } = props.task
  return status == downloadStatus.RUN && speed ? `${speed}/s  ${progress}%` : `${progress}%`
})
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.status {
  padding-right: 16px;
  color: var(--color-font-label);
}

.line {
  display: flex;
  align-items: center;
  gap: 8px;
}

.warning {
  flex: none;
  width: 16px;
  height: 16px;
  color: var(--color-font);
}

.text {
  flex: auto;
  min-width: 0;
  .mixin-ellipsis-1();
}

.amount {
  flex: none;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  white-space: pre;
}

.track {
  height: 3px;
  margin-top: 6px;
  border-radius: 2px;
  background-color: var(--color-fill-strong);
  overflow: hidden;
}

.bar {
  height: 100%;
  background-color: var(--color-accent);
  transform-origin: left;
}
</style>
