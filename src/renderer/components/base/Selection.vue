<template>
  <div :class="$style.select">
    <button type="button" class="tool-btn" :class="$style.button" :popovertarget="id" aria-haspopup="listbox" :aria-expanded="isOpen">
      <span :class="$style.label">{{ label }}</span>
      <svg-icon name="ui-chevron-down" />
    </button>
    <!-- The browser puts it above everything else, next to the button and inside the window, and closes it. -->
    <div :id="id" ref="dom_list" popover="auto" role="listbox" class="scroll" :class="$style.list" @toggle="handleToggle" @keydown="handleKeydown">
      <template v-if="isOpen">
        <button
          v-for="(item, index) in list" :key="index" type="button" role="option" tabindex="-1"
          :class="$style.item" :aria-selected="index == activeIndex" @click="handleClick(item)"
        >
          <span :class="$style.label">{{ getName(item) }}</span>
          <svg-icon v-if="index == activeIndex" name="ui-check" />
        </button>
      </template>
    </div>
  </div>
</template>

<script>
import { computed, nextTick, ref } from '@common/utils/vueTools'

let count = 0

export default {
  props: {
    list: {
      type: Array,
      default() {
        return []
      },
    },
    modelValue: {
      type: [String, Number],
      required: true,
    },
    itemName: {
      type: String,
      default: '',
    },
    itemKey: {
      type: String,
      default: '',
    },
  },
  emits: ['update:modelValue', 'change'],
  setup(props, { emit }) {
    const dom_list = ref(null)
    const isOpen = ref(false)

    const getName = item => props.itemName ? item[props.itemName] : item
    const getKey = item => props.itemKey ? item[props.itemKey] : item
    const activeIndex = computed(() => props.list.findIndex(item => getKey(item) == props.modelValue))
    const label = computed(() => activeIndex.value < 0 ? '' : getName(props.list[activeIndex.value]))

    const focusItem = index => {
      dom_list.value?.querySelectorAll('[role="option"]')[index]?.focus()
    }
    const handleToggle = event => {
      isOpen.value = event.newState == 'open'
      if (isOpen.value) void nextTick(() => { focusItem(Math.max(activeIndex.value, 0)) })
    }
    const handleKeydown = event => {
      const options = [...dom_list.value.querySelectorAll('[role="option"]')]
      const index = options.indexOf(document.activeElement)
      const last = options.length - 1
      switch (event.key) {
        case 'ArrowDown': focusItem(Math.min(index + 1, last)); break
        case 'ArrowUp': focusItem(Math.max(index - 1, 0)); break
        case 'Home': focusItem(0); break
        case 'End': focusItem(last); break
        case 'Tab': dom_list.value.hidePopover(); return
        default: return
      }
      event.preventDefault()
    }
    const handleClick = item => {
      dom_list.value.hidePopover()
      if (getKey(item) === props.modelValue) return
      emit('update:modelValue', getKey(item))
      emit('change', item)
    }

    return {
      id: `selection-${++count}`,
      dom_list,
      isOpen,
      activeIndex,
      label,
      getName,
      handleToggle,
      handleKeydown,
      handleClick,
    }
  },
}
</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.select {
  display: inline-block;
  min-width: 0;
  anchor-scope: --selection;
}

.select .button {
  anchor-name: --selection;
  width: 100%;
  padding-right: 8px;
}

.label {
  flex: auto;
  min-width: 0;
  text-align: left;
  .mixin-ellipsis-1();
}

.list {
  position: fixed;
  position-anchor: --selection;
  position-area: bottom span-right;
  position-try-fallbacks: flip-block, flip-inline, flip-block flip-inline;
  min-width: anchor-size(width);
  max-width: 300px;
  max-height: 60vh;
  margin: 4px 0;
  padding: 5px;
  border: none;
  border-radius: 10px;
  color: var(--color-font);
  background-color: var(--color-raised-background);
  box-shadow: var(--shadow-pop);
}

.item {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  height: 34px;
  padding: 0 10px;
  border: none;
  border-radius: 6px;
  font-size: 13.5px;
  color: var(--color-font);
  background-color: transparent;
  cursor: pointer;

  > :global(.svg-icon) {
    flex: none;
    width: 16px;
    height: 16px;
  }

  &:hover,
  &:focus {
    outline: none;
    background-color: var(--color-fill);
  }

  &[aria-selected="true"] {
    color: var(--color-accent-font);
    font-weight: 550;
  }
}
</style>
