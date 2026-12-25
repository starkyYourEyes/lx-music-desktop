<template>
  <button type="button" :class="[$style.partyBtn, { [$style.active]: !!party.room }]" :aria-label="label" @click="party.isShowModal = true">
    <svg-icon name="ui-headphones" />
    <span :class="$style.label">{{ label }}</span>
  </button>
</template>

<script setup>
import { computed } from '@common/utils/vueTools'
import { party } from '@renderer/store/party'

const label = computed(() => {
  if (!party.room) return '一起听'
  return party.isConnected ? `房间 ${party.room.roomCode}` : '一起听已断开'
})
</script>

<style lang="less" module>
.partyBtn {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 34px;
  margin-left: 6px;
  padding: 0 13px 0 11px;
  border: none;
  border-radius: 17px;
  color: var(--color-font);
  background-color: transparent;
  box-shadow: inset 0 0 0 1px var(--color-line-strong);
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;

  :global(.svg-icon) {
    width: 18px;
    height: 18px;
  }

  &:hover {
    background-color: var(--color-fill);
  }
  &:active {
    background-color: var(--color-fill-strong);
  }
  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }
}

.active {
  color: var(--color-accent-font);
  box-shadow: inset 0 0 0 1px currentColor;
}

// Without its label the button is a plain icon like its neighbours.
@container player-region (max-width: 72rem) {
  .partyBtn {
    width: 34px;
    margin-left: 0;
    padding: 0;
    justify-content: center;
    border-radius: 8px;
    box-shadow: none;
  }
  .label {
    display: none;
  }
}
</style>
