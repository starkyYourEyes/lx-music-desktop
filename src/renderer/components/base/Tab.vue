<template>
  <ul ref="dom_list" :class="[$style.list, $style[align], { [$style.segmented]: segmented }]" role="tablist" @keydown="handleKeydown">
    <li v-for="(item, index) in list" :key="item[itemKey]" role="presentation">
      <button
        type="button"
        role="tab"
        :class="$style.tab"
        :tabindex="index == focusIndex ? 0 : -1"
        :aria-selected="modelValue == item[itemKey]"
        @click="handleToggle(item[itemKey])"
      >
        {{ item[itemLabel] }}
      </button>
    </li>
  </ul>
</template>

<script>
import { computed, nextTick, ref } from '@common/utils/vueTools'

export default {
  props: {
    list: {
      type: Array,
      default() {
        return []
      },
    },
    align: {
      type: String,
      default: 'left',
    },
    itemKey: {
      type: String,
      default: 'id',
    },
    itemLabel: {
      type: String,
      default: 'label',
    },
    modelValue: {
      type: [String, Number],
      default: '',
    },
    /** Two or three choices in one frame, for a switch beside the tabs of a page. */
    segmented: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['update:modelValue', 'change'],
  setup(props, { emit }) {
    const dom_list = ref(null)

    const handleToggle = id => {
      if (id == props.modelValue) return
      emit('update:modelValue', id)
      emit('change', id)
    }

    // One stop for the Tab key, the arrow keys go through the tabs.
    const focusIndex = computed(() => Math.max(props.list.findIndex(item => item[props.itemKey] == props.modelValue), 0))
    const handleKeydown = event => {
      const last = props.list.length - 1
      let index = focusIndex.value
      switch (event.key) {
        case 'ArrowLeft': index = index ? index - 1 : last; break
        case 'ArrowRight': index = index == last ? 0 : index + 1; break
        case 'Home': index = 0; break
        case 'End': index = last; break
        default: return
      }
      if (index < 0 || !props.list[index]) return
      event.preventDefault()
      handleToggle(props.list[index][props.itemKey])
      void nextTick(() => {
        dom_list.value?.children[index]?.firstElementChild?.focus()
      })
    }

    return {
      dom_list,
      focusIndex,
      handleToggle,
      handleKeydown,
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.list {
  display: flex;
  flex-flow: row nowrap;
  min-width: 0;
  gap: 22px;

  &.left {
    justify-content: flex-start;
  }
  &.center {
    justify-content: center;
  }
  &.right {
    justify-content: flex-end;
  }
}

.tab {
  position: relative;
  height: 36px;
  padding: 0;
  border: none;
  color: var(--color-font-label);
  background-color: transparent;
  font-size: 13.5px;
  white-space: nowrap;
  cursor: pointer;

  &::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: 2px;
    height: 2px;
    border-radius: 1px;
    background-color: var(--color-accent);
    transform: scaleX(0);
    transition: transform @transition-fast;
  }

  &:hover {
    color: var(--color-font);
  }

  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
    border-radius: 4px;
  }

  &[aria-selected="true"] {
    color: var(--color-accent-font);
    cursor: default;

    &::after {
      transform: scaleX(1);
    }
  }
}

.list.segmented {
  flex: none;
  gap: 2px;
  padding: 3px;
  border-radius: @radius-control;
  background-color: var(--color-fill);

  .tab {
    height: 28px;
    padding: 0 12px;
    border-radius: 6px;

    &::after {
      content: none;
    }

    &:focus-visible {
      outline-offset: 0;
    }

    &[aria-selected="true"] {
      font-weight: 550;
      color: var(--color-font);
      background-color: var(--color-raised-background);
      box-shadow: 0 0 0 1px var(--color-line), 0 1px 2px rgba(0, 0, 0, .08);
    }
  }
}
</style>
