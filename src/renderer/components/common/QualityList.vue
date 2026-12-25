<template>
  <ul class="scroll" :class="$style.list">
    <li v-for="{ id, name, detail } in items" :key="id">
      <button type="button" :class="$style.item" @click="emit('select', id)">
        <span>{{ name }}</span>
        <span v-if="detail" :class="$style.detail">{{ detail }}</span>
      </button>
    </li>
  </ul>
</template>

<script setup lang="ts">
/** The qualities to choose from in a dialog. */
defineProps<{
  items: Array<{
    id: LX.Quality
    name: string
    /** Stands at the right edge, such as the size of the file. */
    detail?: string
  }>
}>()

const emit = defineEmits<{
  select: [id: LX.Quality]
}>()
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.list {
  min-height: 0;
  margin: 8px -12px 0; // so that the names stand below the title of the dialog
}

.item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  box-sizing: border-box;
  width: 100%;
  min-height: 44px;
  padding: 6px 12px;
  border: none;
  border-radius: @radius-control;
  font-size: 14.5px;
  text-align: left;
  color: var(--color-font);
  background-color: transparent;
  cursor: pointer;

  &:hover {
    background-color: var(--color-fill);
  }
  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: -2px;
  }
}

.detail {
  flex: none;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--color-font-label);
}
</style>
