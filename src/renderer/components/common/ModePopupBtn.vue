<template>
  <material-popup-btn ref="dom_popup" :class="$style.content">
    <button type="button" class="icon-btn" :aria-label="current?.name" ignore-tip>
      <svg-icon :name="current?.icon" />
    </button>
    <template #content>
      <div :class="$style.modes">
        <button
          v-for="mode in modes"
          :key="mode.id"
          type="button"
          :class="$style.mode"
          :aria-pressed="mode.id == value"
          @click="handleSelect(mode.id)"
        >
          <svg-icon :name="mode.icon" />
          <span>{{ mode.name }}</span>
          <svg-icon v-if="mode.id == value" name="ui-check" :class="$style.check" />
        </button>
      </div>
    </template>
  </material-popup-btn>
</template>

<script setup lang="ts">
import { computed, ref } from '@common/utils/vueTools'

interface PlayMode {
  id: string
  name: string
  icon: string
}

const props = defineProps<{
  modes: PlayMode[]
  value: string
}>()
const emit = defineEmits<{ change: [id: string] }>()

const dom_popup = ref<{ hide: () => void } | null>(null)
const current = computed(() => props.modes.find((mode: PlayMode) => mode.id == props.value) ?? props.modes[0])

const handleSelect = (id: string) => {
  dom_popup.value?.hide()
  emit('change', id)
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.content {
  flex: none;
  display: inline-flex;
}

.modes {
  display: flex;
  flex-direction: column;
  min-width: 168px;
  margin: -4px;
}

.mode {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 34px;
  padding: 0 10px;
  border: none;
  border-radius: 6px;
  color: var(--color-font);
  background-color: transparent;
  font-size: 13px;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;

  :global(.svg-icon) {
    flex: none;
    width: 18px;
    height: 18px;
  }
  span {
    flex: auto;
  }

  &:hover,
  &:focus-visible {
    background-color: var(--color-fill);
    outline: none;
  }
  &:active {
    background-color: var(--color-fill-strong);
  }
  &[aria-pressed="true"] {
    color: var(--color-accent-font);
    font-weight: 600;
  }
}

.check {
  margin-left: 6px;
}
</style>
