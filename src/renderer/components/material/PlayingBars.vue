<template>
  <span :class="[$style.bars, { [$style.paused]: !isPlay }]" aria-hidden="true"><i /><i /><i /></span>
</template>

<script setup>
import { isPlay } from '@renderer/store/player/state'
</script>

<style lang="less" module>
// Marks the playing song. Deliberately still: an endless animation would keep the page repainting.
.bars {
  flex: none;
  display: inline-flex;
  align-items: flex-end;
  gap: 2px;
  width: 13px;
  height: 13px;
  color: var(--color-accent-font);

  i {
    width: 3px;
    height: 45%;
    border-radius: 1px;
    background-color: currentColor;

    &:nth-child(2) {
      height: 100%;
    }

    &:nth-child(3) {
      height: 68%;
    }
  }
}

// Lower, but not all the same: three dots mean "more".
.paused i {
  height: 28%;

  &:nth-child(2) {
    height: 62%;
  }

  &:nth-child(3) {
    height: 42%;
  }
}
</style>
