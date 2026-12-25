<template>
  <teleport to="#root">
    <ul
      v-show="entries.length"
      ref="dom_menu"
      class="scroll"
      :class="$style.menu"
      :style="menuStyles"
      role="menu"
      tabindex="-1"
      :aria-hidden="!modelValue"
      @keydown="handleKeydown"
    >
      <template v-for="{ item, icon, isGroupStart } in entries" :key="item.action">
        <li v-if="isGroupStart" role="separator" :class="$style.line" />
        <li
          role="menuitem"
          tabindex="-1"
          :class="$style.item"
          :aria-label="item[itemName]"
          :aria-disabled="item.disabled ? true : null"
          @click="handleClick($event, item)"
        >
          <span :class="$style.icon"><svg-icon v-if="icon" :name="icon" /></span>
          <span :class="$style.name">{{ item[itemName] }}</span>
        </li>
      </template>
    </ul>
  </teleport>
</template>

<script>
import { computed, watch } from '@common/utils/vueTools'
import useMenuLocation from '@renderer/utils/compositions/useMenuLocation'
import { appSetting } from '@renderer/store/setting'
import { arrangeMenu } from './menuPresentation'

export default {
  name: 'MenuToolBar',
  props: {
    modelValue: {
      type: Boolean,
      required: true,
    },
    xy: {
      type: Object,
      required: true,
    },
    menus: {
      type: Array,
      default() {
        return []
      },
    },
    itemName: {
      type: String,
      default: 'name',
    },
  },
  emits: ['update:modelValue', 'menu-click'],
  setup(props, { emit }) {
    const visible = computed(() => props.modelValue)
    const location = computed(() => props.xy)
    const entries = computed(() => arrangeMenu(props.menus
      .filter(item => !item.hide && (item.action != 'download' || appSetting['download.enable']))))

    // While it is open the menu has the focus, for its keys. Then it goes back to where it was,
    // unless a click has moved it already.
    let focusedBefore = null
    const returnFocus = () => {
      const target = focusedBefore
      focusedBefore = null
      if (dom_menu.value?.contains(document.activeElement)) target?.focus?.({ preventScroll: true })
    }

    const onHide = () => {
      returnFocus()
      emit('update:modelValue', false)
      emit('menu-click', null)
    }

    const { dom_menu, menuStyles } = useMenuLocation({
      visible,
      location,
      onHide,
    })

    const getItems = () => [...dom_menu.value.querySelectorAll('[role="menuitem"]:not([aria-disabled="true"])')]

    watch(visible, visible => {
      if (!visible) {
        returnFocus()
        return
      }
      focusedBefore = document.activeElement
      // Opened with the keyboard: go on with the first entry.
      const target = focusedBefore?.matches?.(':focus-visible') ? getItems()[0] : null
      ;(target ?? dom_menu.value).focus({ preventScroll: true })
    }, { flush: 'post' })

    const choose = (item) => {
      if (item.disabled) return
      returnFocus()
      emit('menu-click', item)
    }

    const handleClick = (event, item) => {
      // The second click of a double click on what opened the menu, which now lies under the pointer.
      if (event.detail > 1) return
      choose(item)
    }

    const handleKeydown = (event) => {
      const items = getItems()
      const index = items.indexOf(document.activeElement)
      switch (event.key) {
        case 'ArrowDown':
          items[(index + 1) % items.length]?.focus()
          break
        case 'ArrowUp':
          items[(index > 0 ? index : items.length) - 1]?.focus()
          break
        case 'Home':
          items[0]?.focus()
          break
        case 'End':
          items.at(-1)?.focus()
          break
        case 'Enter':
        case ' ':
          items[index]?.click()
          break
        case 'Escape':
        case 'Tab':
          onHide()
          break
        default:
          return
      }
      // Not for the page behind it, nor for the hotkeys of the player.
      event.preventDefault()
      event.stopPropagation()
    }

    return {
      dom_menu,
      menuStyles,
      entries,
      handleClick,
      handleKeydown,
    }
  },
}
</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.menu {
  position: absolute;
  z-index: 100; // above a modal, which can contain the button that opens the menu
  min-width: 200px;
  max-width: 320px;
  max-height: calc(100% - 10px);
  padding: 6px;
  border-radius: 10px;
  font-size: 13.5px;
  background-color: var(--color-raised-background);
  box-shadow: var(--shadow-pop);
  outline: none;
  transform-origin: 0 0;
  transition: .14s ease; // the properties are set in useMenuLocation
}

.item {
  display: flex;
  align-items: center;
  gap: 11px;
  height: 34px;
  padding: 0 10px;
  border-radius: 6px;
  outline: none;
  cursor: pointer;

  &:hover,
  &:focus-visible {
    background-color: var(--color-fill);
  }

  &:active {
    background-color: var(--color-fill-strong);
  }

  &[aria-disabled] {
    opacity: .4;
    cursor: default;
    background: none;
  }
}

.icon {
  flex: none;
  width: 18px;
  height: 18px;
  color: var(--color-font-label);

  > :global(.svg-icon) {
    display: block;
    width: 100%;
    height: 100%;
  }
}

.name {
  min-width: 0;
  .mixin-ellipsis-1();
}

.line {
  height: 1px;
  margin: 6px 10px;
  background-color: var(--color-line);
}

// The longest menu has to fit into the lowest window.
@media (max-height: 640px) {
  .item {
    height: 30px;
  }

  .line {
    margin: 4px 10px;
  }
}
</style>
