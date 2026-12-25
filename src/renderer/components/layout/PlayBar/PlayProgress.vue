<template>
  <div :class="$style.content" @click="handleShowPopup" @mouseenter="handlMsEnter" @mouseleave="handlMsLeave">
    <div ref="dom_btn" :class="$style.timeContent">
      <common-play-time with-total />
      <div :class="$style.progress">
        <div :class="[$style.progressBar, {[$style.barTransition]: isActiveTransition}]" :style="{ transform: `scaleX(${progress || 0})` }" @transitionend="handleTransitionEnd" />
      </div>
      <base-popup v-model:visible="visible" :btn-el="dom_btn" @mouseenter="handlMsEnter" @mouseleave="handlMsLeave" @transitionend="handleTranEnd">
        <div :class="$style.popupProgress">
          <common-progress-bar v-if="visibleProgress" :progress="progress" :handle-transition-end="handleTransitionEnd" :is-active-transition="isActiveTransition" />
        </div>
      </base-popup>
    </div>
  </div>
</template>

<script>
import { ref } from '@common/utils/vueTools'
import usePlayProgress from '@renderer/utils/compositions/usePlayProgress'
import { isShowPlayerDetail } from '@renderer/store/player/state'

export default {
  setup() {
    const visible = ref(false)
    const visibleProgress = ref(false)
    const dom_btn = ref(null)

    const handleShowPopup = (evt) => {
      if (visible.value) {
        evt.stopPropagation()
        handlMsLeave()
      } else handlMsEnter()
    }
    const {
      progress,
      isActiveTransition,
      handleTransitionEnd,
    } = usePlayProgress()

    let timeout = null
    const handlMsEnter = () => {
      if (timeout) {
        clearTimeout(timeout)
        timeout = null
      }
      if (visible.value) return
      timeout = setTimeout(() => {
        visible.value = true
        visibleProgress.value = true
      }, 100)
    }
    const handlMsLeave = () => {
      if (timeout) {
        clearTimeout(timeout)
        timeout = null
      }
      if (!visible.value) return
      timeout = setTimeout(() => {
        timeout = null
        visible.value = false
      }, 100)
    }
    const handleTranEnd = () => {
      if (visible.value) return
      visibleProgress.value = false
    }

    return {
      visible,
      visibleProgress,
      dom_btn,
      handleShowPopup,
      progress,
      isActiveTransition,
      handleTransitionEnd,
      handlMsLeave,
      handlMsEnter,
      handleTranEnd,
      isShowPlayerDetail,
    }
  },
}

</script>

<style lang="less" module>
.content {
  flex: none;
  position: relative;
  margin-left: 6px;
  padding: 15px 0;
}

.timeContent {
  position: relative;
  color: var(--color-font-label);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

// The line under the time shows the progress; the pointer opens one to seek with.
.progress {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  width: 100%;
  height: 3px;
  border-radius: 2px;
  overflow: hidden;
  background-color: var(--color-fill-strong);
}
.progressBar {
  // A layer of its own (as in SeekLine.vue) is at whole pixels, and could leave one of the line empty.
  position: relative;
  top: -1px;
  width: 100%;
  height: calc(100% + 2px);
  background-color: var(--color-accent);
  transform-origin: 0;
  will-change: transform;
}
.barTransition {
  transition: transform .2s ease-out;
}

.popupProgress {
  position: relative;
  width: 300px;
  height: 15px;
  box-sizing: border-box;
  padding: 5px 0;
  margin: 0 5px;
}
</style>
