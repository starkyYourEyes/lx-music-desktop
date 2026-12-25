<template>
  <div :class="$style.container">
    <div :class="[$style.search, { [$style.active]: focus, [$style.open]: isShow && list.length }]">
      <div :class="$style.form">
        <button type="button" :class="$style.submitBtn" :aria-label="$t('search')" @click="handleSearch">
          <svg-icon name="ui-search" />
        </button>
        <input
          ref="dom_input"
          v-model.trim="text"
          :placeholder="placeholder"
          @focus="handleFocus"
          @blur="handleBlur"
          @input="handleInput"
          @change="sendEvent('change')"
          @keydown="handleKey"
          @contextmenu="handleContextMenu"
        >
        <button v-if="text" type="button" :class="$style.clearBtn" :aria-label="$t('search__clear')" @mousedown.prevent @click="handleClearList">
          <svg-icon name="ui-close" />
        </button>
        <kbd v-else-if="focusKeyName && !focus" :class="$style.hint">{{ focusKeyName }}</kbd>
      </div>
      <div :class="$style.list" :style="listStyle">
        <ul ref="dom_list" @mouseleave="selectIndex = -1">
          <li
            v-for="(item, index) in list"
            :key="item"
            :class="{[$style.select]: selectIndex === index }"
            @mousemove="selectIndex = index"
            @click="handleTemplistClick(index)"
          >
            <span>{{ item }}</span>
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>

<script>
import { clipboardReadText } from '@common/utils/electron'
import { HOTKEY_COMMON } from '@common/hotKey'
import { appSetting } from '@renderer/store/setting'
import useHotKeyName from '@renderer/utils/compositions/useHotKeyName'

export default {
  props: {
    placeholder: {
      type: String,
      default: '',
    },
    list: {
      type: Array,
      default() {
        return []
      },
    },
    visibleList: {
      type: Boolean,
      default: false,
    },
    modelValue: {
      type: String,
      default: '',
    },
  },
  emits: ['update:modelValue', 'event'],
  setup() {
    return {
      focusKeyName: useHotKeyName(HOTKEY_COMMON.focusSearchInput.action),
    }
  },
  data() {
    return {
      isShow: false,
      text: '',
      selectIndex: -1,
      focus: false,
      listStyle: {
        height: 0,
      },
    }
  },
  watch: {
    list(n) {
      if (!this.visibleList) return
      if (this.selectIndex > -1) this.selectIndex = -1
      this.$nextTick(this.fitList)
    },
    modelValue(n) {
      this.text = n
    },
    visibleList(n) {
      n ? this.showList() : this.hideList()
    },
  },
  mounted() {
    if (appSetting['search.isFocusSearchBox']) this.handleFocusInput()
    this.handleRegisterEvent('on')
  },
  beforeUnmount() {
    this.handleRegisterEvent('off')
  },
  methods: {
    handleRegisterEvent(action) {
      let eventHub = window.key_event
      let name = action == 'on' ? 'on' : 'off'
      // eslint-disable-next-line @typescript-eslint/unbound-method
      eventHub[name](HOTKEY_COMMON.focusSearchInput.action, this.handleFocusInput)
    },
    handleFocusInput() {
      this.$refs.dom_input.focus()
    },
    handleInput() {
      this.selectIndex = -1
      this.$emit('update:modelValue', this.text)
    },
    handleTemplistClick(index) {
      this.sendEvent('listClick', index)
    },
    handleFocus() {
      this.focus = true
      this.sendEvent('focus')
    },
    handleBlur() {
      setTimeout(() => {
        this.focus = false
        this.sendEvent('blur')
      }, 80)
    },
    handleSearch() {
      this.hideList()
      if (this.selectIndex < 0) {
        this.sendEvent('submit')
        return
      }
      this.sendEvent('listClick', this.selectIndex)
    },
    showList() {
      this.isShow = true
      this.fitList()
    },
    fitList() {
      this.listStyle.height = this.list.length ? this.$refs.dom_list.scrollHeight + 'px' : 0
    },
    hideList() {
      this.isShow = false
      this.listStyle.height = 0
      this.$nextTick(() => {
        this.selectIndex = -1
      })
    },
    sendEvent(action, data) {
      this.$emit('event', {
        action,
        data,
      })
    },
    handleKey(event) {
      // An input method uses these keys as well, for the word that is being typed.
      if (event.isComposing || !['Enter', 'ArrowDown', 'ArrowUp'].includes(event.key)) return
      event.preventDefault()
      if (event.key == 'ArrowDown') this.handleKeyDown()
      else if (event.key == 'ArrowUp') this.handleKeyUp()
      else if (!event.repeat) this.handleSearch()
    },
    handleKeyDown() {
      if (this.list.length) {
        this.selectIndex = this.selectIndex + 1 < this.list.length ? this.selectIndex + 1 : 0
      } else if (this.selectIndex > -1) {
        this.selectIndex = -1
      }
    },
    handleKeyUp() {
      if (this.list.length) {
        this.selectIndex = this.selectIndex - 1 < -1 ? this.list.length - 1 : this.selectIndex - 1
      } else if (this.selectIndex > -1) {
        this.selectIndex = -1
      }
    },
    handleContextMenu() {
      let str = clipboardReadText()
      str = str.trim()
      str = str.replace(/\t|\r\n|\n|\r/g, ' ')
      str = str.replace(/\s+/g, ' ')
      let dom_input = this.$refs.dom_input
      this.text = this.text.substring(0, dom_input.selectionStart) + str + this.text.substring(dom_input.selectionEnd, this.text.length)
      this.$emit('update:modelValue', this.text)
    },
    handleClearList() {
      this.text = ''
      this.$emit('update:modelValue', this.text)
      this.sendEvent('submit')
    },
  },
}
</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.container {
  position: relative;
  flex: 0 1 400px;
  min-width: 0;
  height: 36px;
  -webkit-app-region: no-drag;
}

// Lies over the page as it grows with the suggestions.
.search {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  overflow: hidden;
  border: 1px solid var(--color-line);
  border-radius: @radius-control;
  background-color: var(--color-surface-background);

  &.active {
    border-color: var(--color-accent);
    background-color: var(--color-raised-background);
  }
  &.open {
    box-shadow: var(--shadow-pop);
  }
}

.form {
  display: flex;
  align-items: center;
  height: 34px;

  input {
    flex: auto;
    min-width: 0;
    height: 100%;
    padding: 0;
    border: none;
    outline: none;
    background-color: transparent;
    font-size: 14px;

    &::placeholder {
      color: var(--color-font-label);
    }
  }

  button {
    flex: none;
    display: grid;
    place-items: center;
    width: 38px;
    height: 100%;
    padding: 0;
    border: none;
    outline: none;
    color: var(--color-font-label);
    background-color: transparent;
    cursor: pointer;

    &:hover,
    &:focus-visible {
      color: var(--color-font);
    }

    :global(.svg-icon) {
      width: 18px;
      height: 18px;
    }
  }
}

.hint {
  flex: none;
  padding: 0 12px;
  color: var(--color-font-label);
  font-family: inherit;
  font-size: 12px;
  pointer-events: none;
}

.list {
  height: 0;
  overflow: hidden;
  font-size: 13.5px;
  transition: height .2s ease;

  ul {
    padding: 4px 6px 6px;
  }
  li {
    padding: 7px 10px 7px 32px;
    border-radius: 6px;
    line-height: 1.4;
    cursor: pointer;

    span {
      .mixin-ellipsis-2();
    }
    &.select {
      background-color: var(--color-fill-strong);
    }
  }
}

</style>
