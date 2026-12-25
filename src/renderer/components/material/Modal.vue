<template>
  <teleport :to="teleport">
    <div v-if="showModal" ref="dom_container" :class="$style.container">
      <transition enter-active-class="animated fadeIn" leave-active-class="animated fadeOut">
        <div v-show="showContent" :class="[$style.modal, {[$style.filter]: filter}]" @click="bgClose && close()">
          <transition :enter-active-class="inClass" :leave-active-class="outClass" @after-enter="$emit('after-enter', $event)" @after-leave="handleAfterLeave">
            <div
              v-show="showContent" ref="dom_content" :class="$style.content" :style="contentStyle" tabindex="-1"
              :role="title ? 'dialog' : undefined" :aria-modal="title ? 'true' : undefined" :aria-labelledby="title ? titleId : undefined"
              @click.stop
            >
              <header :class="[$style.header, title && $style.titled]">
                <h2 v-if="title" :id="titleId" :class="$style.title">{{ title }}</h2>
                <button v-if="closeBtn" type="button" class="icon-btn" :aria-label="$t('close')" ignore-tip @click="close">
                  <svg-icon name="ui-close" />
                </button>
              </header>
              <slot />
              <footer v-if="$slots.footer" :class="$style.footer">
                <slot name="footer" />
              </footer>
            </div>
          </transition>
        </div>
      </transition>
    </div>
  </teleport>
</template>

<script>
import { getRandom } from '@common/utils/common'
import { nextTick } from '@common/utils/vueTools'
import { appSetting } from '@renderer/store/setting'
import { pushModal, removeModal } from '@renderer/utils/escapeKey'

let modalCount = 0
let titleCount = 0
export default {
  props: {
    show: {
      type: Boolean,
      default: false,
    },
    /** What the dialog is about, shown at its top and read out as its name. */
    title: {
      type: String,
      default: '',
    },
    closeBtn: {
      type: Boolean,
      default: true,
    },
    bgClose: {
      type: Boolean,
      default: false,
    },
    /** Whether Escape closes it. By default it does when the mouse can close it as well. */
    escClose: {
      type: Boolean,
      default: undefined,
    },
    teleport: {
      type: String,
      default: '#root',
    },
    maxWidth: {
      type: String,
      default: '76%',
    },
    minWidth: {
      type: String,
      default: '280px',
    },
    maxHeight: {
      type: String,
      default: '76%',
    },
    width: {
      type: String,
      default: 'auto',
    },
    height: {
      type: String,
      default: 'auto',
    },
  },
  emits: ['after-enter', 'after-leave', 'close'],
  data() {
    return {
      animates: [
        [['jackInTheBox', 'flipInX', 'flipInY', 'lightSpeedIn'], ['flipOutX', 'flipOutY', 'lightSpeedOut']],
        // [['jackInTheBox', 'lightSpeedIn'], ['lightSpeedOut']],
        [['rotateInDownLeft', 'rotateInDownRight', 'rotateInUpLeft', 'rotateInUpRight'], ['rotateOutDownLeft', 'rotateOutDownRight', 'rotateOutUpLeft', 'rotateOutUpRight']],
        [['jackInTheBox', 'zoomInDown', 'zoomInUp'], ['zoomOutDown', 'zoomOutUp']],
        [['slideInDown', 'slideInLeft', 'slideInRight', 'slideInUp'], ['slideOutDown', 'slideOutLeft', 'slideOutRight', 'slideOutUp']],

        // ['flipInX', 'flipOutX'],
        // ['flipInY', 'flipOutY'],
        // ['lightSpeedIn', 'lightSpeedOut'],
        // ['rotateInDownLeft', 'rotateOutDownLeft'],
        // ['rotateInDownRight', 'rotateOutDownRight'],
        // ['rotateInUpLeft', 'rotateOutUpLeft'],
        // ['rotateInUpRight', 'rotateOutUpRight'],
        // // ['rollIn', 'rollOut'],
        // // ['zoomIn', 'zoomOut'],
        // ['zoomInDown', 'zoomOutDown'],
        // // ['zoomInLeft', 'zoomOutLeft'],
        // // ['zoomInRight', 'zoomOutRight'],
        // ['zoomInUp', 'zoomOutUp'],
        // ['slideInDown', 'slideOutDown'],
        // ['slideInLeft', 'slideOutLeft'],
        // ['slideInRight', 'slideOutRight'],
        // ['slideInUp', 'slideOutUp'],
        // // ['jackInTheBox', 'hinge'],
      ],
      // animateIn: [
      //   'flipInX',
      //   'flipInY',
      //   // 'fadeIn',
      //   // 'bounceIn',
      //   'lightSpeedIn',
      //   'rotateInDownLeft',
      //   'rotateInDownRight',
      //   'rotateInUpLeft',
      //   'rotateInUpRight',
      //   'rollIn',
      //   'zoomIn',
      //   'zoomInDown',
      //   'zoomInLeft',
      //   'zoomInRight',
      //   'zoomInUp',
      //   'slideInDown',
      //   'slideInLeft',
      //   'slideInRight',
      //   'slideInUp',
      //   'jackInTheBox',
      // ],
      // animateOut: [
      //   'flipOutX',
      //   'flipOutY',
      //   // 'fadeOut',
      //   // 'bounceOut',
      //   'lightSpeedOut',
      //   'rotateOutDownLeft',
      //   'rotateOutDownRight',
      //   'rotateOutUpLeft',
      //   'rotateOutUpRight',
      //   'rollOut',
      //   'zoomOut',
      //   'zoomOutDown',
      //   'zoomOutLeft',
      //   'zoomOutRight',
      //   'zoomOutUp',
      //   'slideOutDown',
      //   'slideOutLeft',
      //   'slideOutRight',
      //   'slideOutUp',
      //   'hinge',
      // ],
      inClass: 'animated jackInTheBox',
      outClass: 'animated slideOutRight',
      showModal: false,
      showContent: false,
      modalCount: false,
      isAddedClass: false,
      titleId: `modal_title_${++titleCount}`,
      focusedBefore: null,
      // ai: 0,
    }
  },
  computed: {
    contentStyle() {
      return {
        maxWidth: this.maxWidth,
        minWidth: this.minWidth,
        width: this.width,
        height: this.height,
        maxHeight: this.maxHeight,
      }
    },
    filter() {
      return this.teleport == '#root' || this.modalCount > 1
    },
  },
  watch: {
    show(val) {
      this.handleShowChange(val)
    },
  },
  mounted() {
    if (this.show) this.handleShowChange(true)
    this.setRandomAnimation()
  },
  beforeUnmount() {
    this.removeClass()
    removeModal(this)
  },
  methods: {
    handleShowChange(val) {
      if (val) {
        // const dom = document.getElementById(this.teleport)
        // if (dom) {
        //   // dom.t
        // }
        this.setRandomAnimation()
        this.modalCount = ++modalCount
        this.showModal = true
        void nextTick(() => {
          const node = this.$refs.dom_container.parentNode
          if (!node.classList.contains('show-modal')) {
            node.classList.add('show-modal')
            this.isAddedClass = true
          }
          this.showContent = true
          void nextTick(() => { this.takeFocus() })
        })
        pushModal(this)
      } else {
        if (modalCount > 0) this.modalCount = --modalCount
        this.removeClass()
        removeModal(this)
        this.returnFocus()
        this.showContent = false
      }
    },
    // The keyboard goes on inside the dialog and afterwards where it was before.
    takeFocus() {
      const content = this.$refs.dom_content
      if (!content || content.contains(document.activeElement)) return
      this.focusedBefore = document.activeElement
      content.focus({ preventScroll: true })
    },
    returnFocus() {
      if (this.$refs.dom_content?.contains(document.activeElement)) this.focusedBefore?.focus({ preventScroll: true })
      this.focusedBefore = null
    },
    // Called for the dialog on top.
    handleEscape() {
      if (this.escClose ?? (this.closeBtn || this.bgClose)) this.close()
    },
    removeClass() {
      if (!this.isAddedClass) return
      this.$refs.dom_container?.parentNode.classList.remove('show-modal')
    },
    setRandomAnimation() {
      if (appSetting['common.randomAnimate']) {
        const [animIn, animOut] = this.animates[getRandom(0, this.animates.length)]
        // const [animIn, animOut] = this.animates[this.ai]
        // if (++this.ai >= this.animates.length) this.ai = 0
        // console.log(animIn, animOut)
        // this.inClass = 'animated ' + animIn
        // this.outClass = 'animated ' + animOut
        this.inClass = 'animated ' + animIn[getRandom(0, animIn.length)]
        this.outClass = 'animated ' + animOut[getRandom(0, animOut.length)]
      }
    },
    close() {
      this.$emit('close')
    },
    handleAfterLeave(event) {
      this.$emit('after-leave', event)
      this.showModal = false
    },
  },
}
</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.container {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  z-index: 99;
}

.modal {
  width: 100%;
  height: 100%;
  display: grid;
  // Sizes in % are those of the window, however high the content is.
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  align-items: center;
  justify-items: center;

  &.filter {
    background-color: rgba(0, 0, 0, .34);
  }
}

.content {
  position: relative;
  border-radius: 12px;
  box-shadow: var(--shadow-pop);
  overflow: hidden;
  // max-height: 80%;
  // max-width: 76%;
  min-width: 220px;
  position: relative;
  display: flex;
  flex-flow: column nowrap;
  z-index: 100;
  background-color: var(--color-raised-background);
  outline: none; // it only takes the focus so that the keyboard goes on in here
}

.header {
  // The button hangs over the corner of the content, whose own padding leaves room for it.
  position: relative;
  z-index: 1;
  flex: none;
  height: 14px;

  button {
    position: absolute;
    top: 8px;
    right: 8px;
    width: 30px;
    height: 30px;
    color: var(--color-font-label);

    :global(.svg-icon) {
      width: 18px;
      height: 18px;
    }

    &:hover {
      color: var(--color-font);
    }
  }

  &.titled {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    height: auto;
    padding: 18px 14px 12px @modal-padding;

    button {
      position: static;
      flex: none;
      margin-top: -2px;
    }
  }
}

.title {
  min-width: 0;
  font-size: 18px;
  font-weight: 650;
  line-height: 1.4;
  overflow-wrap: anywhere;
  .mixin-ellipsis-2();
}

.footer {
  flex: none;
  display: flex;
  flex-flow: row wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 18px @modal-padding 20px;
}

@media (max-height: 640px) {
  .header.titled {
    padding-top: 14px;
    padding-bottom: 8px;
  }
  .footer {
    padding-top: 12px;
    padding-bottom: 14px;
  }
}
</style>
