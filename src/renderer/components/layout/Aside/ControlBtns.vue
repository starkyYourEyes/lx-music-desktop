<template>
  <div v-show="!isFullscreen" ref="dom_btns" :class="$style.controlBtn">
    <button type="button" :class="[$style.btn, $style.close]" :aria-label="$t('close')" ignore-tip :title="$t('close')" @click="closeWindow">
      <svg :class="$style.icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6.91 17.09 4 12 9.09 6.91 4 4 6.91 9.09 12 4 17.09 6.91 20 12 14.91 17.09 20 20 17.09 14.91 12z" /></svg>
    </button>
    <button type="button" :class="[$style.btn, $style.min]" :aria-label="$t('min')" ignore-tip :title="$t('min')" @click="minWindow">
      <svg :class="$style.icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14H4v-4h16z" /></svg>
    </button>
  </div>
</template>

<script setup>
import { minWindow, closeWindow } from '@renderer/utils/ipc'
import { onMounted, onBeforeUnmount, ref, useCssModule } from '@common/utils/vueTools'
// import { getRandom } from '../../utils'
import { isFullscreen } from '@renderer/store'

const dom_btns = ref()

const cssModule = useCssModule()

const handle_focus = () => {
  if (!dom_btns.value) return
  dom_btns.value.classList.remove(cssModule.hover)
}
const handle_mouseenter = () => {
  dom_btns.value.classList.add(cssModule.hover)
}
const handle_mouseleave = () => {
  dom_btns.value.classList.remove(cssModule.hover)
}


onMounted(() => {
  window.app_event.on('focus', handle_focus)
  dom_btns.value.addEventListener('mouseenter', handle_mouseenter)
  dom_btns.value.addEventListener('mouseleave', handle_mouseleave)
})
onBeforeUnmount(() => {
  window.app_event.off('focus', handle_focus)
  dom_btns.value.removeEventListener('mouseenter', handle_mouseenter)
  dom_btns.value.removeEventListener('mouseleave', handle_mouseleave)
})

</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

@control-btn-width: 13px;
.controlBtn {
  flex: none;
  box-sizing: border-box;
  padding: 0 calc(8px * var(--sidebar-scale));
  display: flex;
  align-items: center;
  gap: 8px;
  height: 28px;
  -webkit-app-region: no-drag;
  opacity: .8;
  transition: opacity @transition-fast;
  &.hover {
    opacity: 1;
    .icon {
      opacity: 1;
    }
  }

}
@container sidebar (max-width: 6rem) {
  .controlBtn {
    justify-content: center;
    padding: 0;
  }
}
.btn {
  position: relative;
  width: @control-btn-width;
  height: @control-btn-width;
  background: none;
  border: none;
  display: flex;
  // justify-content: center;
  // align-items: center;
  outline: none;
  padding: 1px;
  cursor: pointer;
  border-radius: 50%;
  color: var(--color-font);

  &.min {
    background-color: var(--color-btn-min);
  }
  // &.max {
  //   background-color: var(--color-btn-max);
  // }
  &.close {
    background-color: var(--color-btn-close);
  }
}

.icon {
  width: 100%;
  fill: currentColor;
  opacity: 0;
  transition: opacity 0.2s ease-in-out;
}

</style>
