<template lang="pug">
div(:class="$style.header")
  button(ref="dom_hide_btn" type="button" :class="$style.hideBtn" :aria-label="$t('player__hide_detail_tip')" ignore-tip :title="$t('player__hide_detail_tip')" @click="hide")
    svg(:class="$style.hideBtnIcon" version="1.1" xmlns="http://www.w3.org/2000/svg" xlink="http://www.w3.org/1999/xlink" viewBox="0 0 30.727 30.727" space="preserve")
      use(xlink:href="#icon-window-hide")
    span(:class="$style.hideBtnLabel") {{ $t('player__hide_detail') }}
  div(ref="dom_btns" :class="$style.controBtn")
    button(ref="dom_fullscreen_btn" type="button" :class="$style.fullscreenExit" :aria-label="$t('fullscreen_exit')" ignore-tip :title="$t('fullscreen_exit')" @click="fullscreenExit")
      svg(:class="$style.controBtnIcon" version="1.1" xmlns="http://www.w3.org/2000/svg" xlink="http://www.w3.org/1999/xlink" height="60%")
        use(xlink:href="#icon-fullscreen-exit")
    button(type="button" :class="$style.min" :aria-label="$t('min')" ignore-tip :title="$t('min')" @click="minWindow")
      svg(:class="$style.controBtnIcon" version="1.1" xmlns="http://www.w3.org/2000/svg" xlink="http://www.w3.org/1999/xlink" height="60%" viewBox="0 0 24 24" space="preserve")
        use(xlink:href="#icon-window-minimize-2")

    //- button(type="button" :class="$style.max" @click="max")
    button(type="button" :class="$style.close" :aria-label="$t('close')" ignore-tip :title="$t('close')" @click="closeWindow")
      svg(:class="$style.controBtnIcon" version="1.1" xmlns="http://www.w3.org/2000/svg" xlink="http://www.w3.org/1999/xlink" height="60%" viewBox="0 0 24 24" space="preserve")
        use(xlink:href="#icon-window-close-2")
</template>


<script setup>
import { onMounted, onBeforeUnmount, ref, useCssModule } from '@common/utils/vueTools'
import { isFullscreen } from '@renderer/store'
import { setShowPlayerDetail } from '@renderer/store/player/action'
import { closeWindow, minWindow, setFullScreen } from '@renderer/utils/ipc'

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

const dom_hide_btn = ref()
const hide = () => {
  dom_hide_btn.value?.classList.remove(cssModule.hover)
  setShowPlayerDetail(false)
}
const dom_fullscreen_btn = ref()
const fullscreenExit = () => {
  dom_fullscreen_btn.value?.classList.remove(cssModule.hover)
  void setFullScreen(false).then((fullscreen) => {
    isFullscreen.value = fullscreen
  })
}

</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

@control-btn-width: @height-toolbar * .26;

:global(.fullscreen) {
  .header {
    -webkit-app-region: no-drag;
    align-self: flex-start;
    .controBtn {
      .close, .min {
        display: none;
      }
      .fullscreenExit {
        display: flex;
      }
    }
  }
}
.header {
  position: relative;
  flex: 0 0 @height-toolbar;
  -webkit-app-region: drag;
  width: 100%;
  align-self: flex-start;

  .hideBtn {
    position: absolute;
    left: 16px;
    top: 10px;
    min-width: 32px;
    height: 32px;
    padding: 0 9px;
    border: 1px solid color-mix(in srgb, var(--color-font) 12%, transparent);
    border-radius: 999px;
    outline: none;
    display: inline-flex;
    justify-content: center;
    align-items: center;
    color: color-mix(in srgb, var(--color-font) 74%, transparent);
    background: var(--pd-tag-bg, rgba(255, 255, 255, .56));
    box-shadow: 0 2px 10px rgba(0, 0, 0, .06);
    cursor: pointer;
    -webkit-app-region: no-drag;
    transition: background-color 0.22s ease, border-color 0.22s ease, color 0.22s ease, box-shadow 0.22s ease, padding 0.24s ease, transform 0.16s ease;

    &:hover,
    &:focus-visible {
      padding: 0 13px 0 11px;
      color: var(--color-font);
      background: color-mix(in srgb, var(--pd-accent, var(--color-primary)) 12%, var(--pd-tag-bg, rgba(255, 255, 255, .78)));
      border-color: color-mix(in srgb, var(--pd-accent, var(--color-primary)) 30%, transparent);
      box-shadow: 0 4px 14px rgba(0, 0, 0, .09);

      .hideBtnIcon {
        transform: translateY(1px);
      }

      .hideBtnLabel {
        max-width: 72px;
        opacity: 1;
        margin-left: 5px;
      }
    }

    &:active {
      transform: scale(.97);
    }

    &:focus-visible {
      outline: 2px solid var(--pd-accent, var(--color-primary));
      outline-offset: 2px;
    }
  }

  .hideBtnIcon {
    flex: none;
    width: 14px;
    height: 14px;
    transition: transform 0.2s ease;
  }

  .hideBtnLabel {
    max-width: 0;
    opacity: 0;
    margin-left: 0;
    overflow: hidden;
    white-space: nowrap;
    font-size: 12.5px;
    line-height: 1;
    font-weight: 500;
    transition: max-width 0.24s ease, opacity 0.2s ease, margin-left 0.24s ease;
  }

  .controBtn {
    position: absolute;
    top: 0;
    display: flex;
    -webkit-app-region: no-drag;

    button {
      display: flex;
      position: relative;
      background: none;
      border: none;
      outline: none;
      padding: 1px;
      cursor: pointer;
      display: flex;
      justify-content: center;
      align-items: center;
    }

    .fullscreenExit {
      display: none;
    }
  }

  .controBtn {
    right: 0;
    button {
      width: 46px;
      height: 30px;
      color: var(--color-font-label);
      transition: background-color 0.2s ease-in-out;

      &.hover {
        background-color: var(--color-button-background-hover);

        &.close {
          background-color: var(--color-btn-close);
        }
      }
    }
  }
}

</style>
