<template>
  <teleport to="#view">
    <div v-show="isShow" :class="$style.container">
      <transition enter-active-class="animated-fast zoomIn" leave-active-class="animated zoomOut" @after-leave="handleAnimated">
        <div v-show="visible" :class="$style.search">
          <div :class="$style.form">
            <svg-icon name="ui-search" />
            <input
              ref="dom_input" v-model.trim="text" class="ignore-esc" :placeholder="placeholder || $t('list_profile__filter_placeholder')"
              @input="handleDelaySearch" @keydown="handleKey" @contextmenu="handleContextMenu"
            >
            <button type="button" class="icon-btn" :aria-label="$t('close')" @click="handleHide">
              <svg-icon name="ui-close" />
            </button>
          </div>
          <div v-if="resultList?.length" :class="$style.results" :style="{ height: `${resultList.length * songItemHeight}px` }">
            <base-virtualized-list
              ref="dom_list" v-slot="{ item, index }" :list="resultList" key-name="id" :class="$style.list"
              :item-height="songItemHeight" container-class="scroll" content-class="list"
            >
              <div :class="[$style.row, { [$style.select]: selectIndex === index }]" @mousemove="handleMouseMove(index, $event)" @click="handleTemplistClick(index, $event)">
                <song-item :music-info="item" show-source />
              </div>
            </base-virtualized-list>
          </div>
          <common-empty-state v-else-if="resultList" :class="$style.empty" compact icon="ui-search" :message="$t('list_profile__filter_empty')" />
        </div>
      </transition>
    </div>
  </teleport>
</template>

<script>
import { debounce } from '@common/utils'
import { clipboardReadText } from '@common/utils/electron'
import { markRawList, toRaw } from '@common/utils/vueTools'
import SongItem from '../../components/SongItem.vue'
import { songItemHeight } from '../../components/songItemMetrics'

export default {
  components: {
    SongItem,
  },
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
    visible: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['action'],
  setup() {
    return { songItemHeight }
  },
  data() {
    return {
      text: '',
      selectIndex: -1,
      /** The best match first. `null` as long as there is nothing to look for. */
      resultList: null,
      /** What these were found with. */
      resultText: '',
      isShow: false,
    }
  },
  watch: {
    list(n) {
      if (!this.visible) return
      this.handleDelaySearch()
    },
    visible(n) {
      if (!n) return
      this.isShow = true
      this.init()
    },
  },
  created() {
    this.handleDelaySearch = debounce(() => {
      this.handleSearch()
    })
    if (this.visible) this.isShow = true
  },
  mounted() {
    this.init()
    window.key_event.on('key_mod+f_down', this.handle_key_mod_f_down)
  },
  beforeUnmount() {
    window.key_event.off('key_mod+f_down', this.handle_key_mod_f_down)
  },
  methods: {
    init() {
      if (!this.visible) return
      void this.handleSearch()
      this.$nextTick(() => {
        this.$refs.dom_input.focus()
      })
    },
    handleKey(event) {
      // An input method uses these keys as well, for the word that is being typed.
      if (event.isComposing || !['Enter', 'ArrowDown', 'ArrowUp', 'Escape'].includes(event.key)) return
      event.preventDefault()
      if (event.key == 'Enter') {
        if (!event.repeat) void this.handleEnter(event)
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
      if (event.key == 'ArrowDown') this.handleKeyDown()
      else if (event.key == 'ArrowUp') this.handleKeyUp()
      else if (!event.repeat) this.handleKeyEsc()
    },
    handleKeyEsc() {
      if (this.text.length > 0) {
        this.text = ''
        this.setResult(null)
      } else {
        this.handleHide()
      }
    },
    handle_key_mod_f_down() {
      if (this.visible) this.$refs.dom_input.focus()
    },
    handleAnimated() {
      if (this.visible) return
      this.isShow = false
      this.setResult(null)
    },
    // The search waits for a pause in the typing, Enter does not.
    async handleEnter(event) {
      if (this.text != this.resultText) await this.handleSearch()
      if (this.text == this.resultText) this.handleTemplistClick(this.selectIndex, event)
    },
    // With Ctrl or Command held down the song is played as well.
    handleTemplistClick(index, event) {
      if (index < 0) return
      const id = this.resultList[index].id
      this.sendEvent('listClick', {
        index: this.list.findIndex(m => m.id == id),
        isPlay: event.ctrlKey || event.metaKey,
      })
    },
    handleHide() {
      this.sendEvent('hide')
    },
    sendEvent(action, data) {
      this.$emit('action', {
        action,
        data,
      })
    },
    // A list that appears or scrolls below a resting mouse must not change the selection.
    handleMouseMove(index, event) {
      if (event.movementX || event.movementY) this.selectIndex = index
    },
    handleKeyDown() {
      if (!this.resultList?.length) return
      this.selectIndex = this.selectIndex + 1 < this.resultList.length ? this.selectIndex + 1 : 0
      this.handleScrollList()
    },
    handleKeyUp() {
      if (!this.resultList?.length) return
      this.selectIndex = this.selectIndex > 0 ? this.selectIndex - 1 : this.resultList.length - 1
      this.handleScrollList()
    },
    handleScrollList() {
      const list = this.$refs.dom_list
      const top = this.selectIndex * this.songItemHeight
      const bottom = top + this.songItemHeight - list.getClientHeight()
      if (top < list.getScrollTop()) list.scrollTo(top)
      else if (bottom > list.getScrollTop()) list.scrollTo(bottom)
    },
    handleContextMenu() {
      let str = clipboardReadText()
      str = str.trim()
      str = str.replace(/\t|\r\n|\n|\r/g, ' ')
      str = str.replace(/\s+/g, ' ')
      const dom_input = this.$refs.dom_input
      const text = dom_input.value
      this.text = text.substring(0, dom_input.selectionStart) + str + text.substring(dom_input.selectionEnd, text.length)
      this.handleDelaySearch()
    },
    async handleSearch() {
      const text = this.text
      if (!text.length) {
        this.setResult(null)
        return
      }
      const list = await window.lx.worker.main.searchListMusic(toRaw(this.list), text)
      if (text == this.text) this.setResult(markRawList(list), text)
    },
    setResult(list, text = '') {
      this.resultList = list
      this.resultText = text
      // Enter goes to the best match right away.
      this.selectIndex = list?.length ? 0 : -1
    },
  },
}
</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.container {
  position: absolute;
  top: 14px;
  left: 50%;
  z-index: 99;
  transform: translateX(-50%);
  width: 34rem;
  max-width: calc(100% - 2rem);
}

// Lies over the page as it grows with the songs that were found.
.search {
  position: absolute;
  width: 100%;
  border-radius: @radius-panel;
  background-color: var(--color-raised-background);
  box-shadow: var(--shadow-pop);
}

.form {
  display: flex;
  align-items: center;
  height: 48px;
  padding: 0 8px 0 16px;

  > :global(.svg-icon) {
    flex: none;
    width: 18px;
    height: 18px;
    color: var(--color-font-label);
  }

  input {
    flex: auto;
    min-width: 0;
    height: 100%;
    padding: 0 10px;
    border: none;
    outline: none;
    font-size: 14px;
    background-color: transparent;
  }
}

.results {
  box-sizing: content-box;
  max-height: min(60vh, 26rem);
  padding-bottom: 8px;
}

.list {
  padding: 0 2px 0 8px;
  scrollbar-gutter: stable;
}

.row {
  display: flex;
  height: 100%;
  padding: 0 12px 0 10px;
  border-radius: @radius-control;
  cursor: pointer;

  &.select {
    background-color: var(--color-fill-strong);
  }
}

.search .empty {
  padding: 0 18px 4px;
}
</style>
