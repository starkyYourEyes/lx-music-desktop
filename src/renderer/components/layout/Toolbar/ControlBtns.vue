<template>
  <div v-show="!isFullscreen" ref="dom_btns" :class="$style.control">
    <button type="button" class="icon-btn" :class="$style.btn" :aria-label="$t('min')" ignore-tip :title="$t('min')" @click="minWindow">
      <svg-icon name="ui-minimize" />
    </button>
    <button type="button" class="icon-btn" :class="[$style.btn, $style.close]" :aria-label="$t('close')" ignore-tip :title="$t('close')" @click="closeWindow">
      <svg-icon name="ui-close" />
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
  for (const node of dom_btns.value.childNodes) {
    if (node.tagName != 'BUTTON') continue
    node.classList.remove(cssModule.hover)
  }
}
const getBtnEl = (el) => el.tagName == 'BUTTON' || !el ? el : getBtnEl(el.parentNode)
const handle_mouseover = (event) => {
  const btn = getBtnEl(event.target)
  if (!btn) return
  btn.classList.add(cssModule.hover)
}
const handle_mouseout = (event) => {
  const btn = getBtnEl(event.target)
  if (!btn) return
  btn.classList.remove(cssModule.hover)
}


onMounted(() => {
  window.app_event.on('focus', handle_focus)
  dom_btns.value.addEventListener('mouseover', handle_mouseover)
  dom_btns.value.addEventListener('mouseout', handle_mouseout)
})
onBeforeUnmount(() => {
  window.app_event.off('focus', handle_focus)
  dom_btns.value.removeEventListener('mouseover', handle_mouseover)
  dom_btns.value.removeEventListener('mouseout', handle_mouseout)
})

</script>


<style lang="less" module>
.control {
  display: flex;
  margin-left: auto;
  -webkit-app-region: no-drag;

  .btn {
    --color-on-close: oklch(from var(--color-btn-close) clamp(0.2, (0.62 - l) * 1000, 1) 0 0);
    color: var(--color-font-label);

    // The pointer never "leaves" a window that it minimises, so the hover state is a class
    // that goes away when the window comes back.
    &:hover:not(.hover) {
      background-color: transparent;
    }

    &.close.hover {
      color: var(--color-on-close);
      background-color: var(--color-btn-close);
    }
  }
}

</style>
