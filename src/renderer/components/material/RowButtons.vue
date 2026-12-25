<template>
  <div :class="$style.buttons">
    <button
      v-for="button in buttons"
      :key="button.action"
      type="button"
      class="icon-btn"
      :class="$style.button"
      :aria-label="button.label"
      :aria-pressed="button.pressed"
      :disabled="button.disabled"
      @click="emit('action', button.action, $event.currentTarget as HTMLElement)"
    >
      <svg-icon :name="button.icon" />
    </button>
  </div>
</template>

<script setup lang="ts">
import type { RowButton } from './rowButton'

defineProps<{ buttons: RowButton[] }>()

const emit = defineEmits<{ action: [action: string, button: HTMLElement] }>()
</script>

<style lang="less" module>
.buttons {
  display: flex;
}

.buttons .button {
  width: 32px;
  height: 32px;

  > :global(.svg-icon) {
    width: 18px;
    height: 18px;
  }
}
</style>
