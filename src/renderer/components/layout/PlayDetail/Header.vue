<template>
  <div :class="[$style.header, { [$style.left]: isLeft, [$style.fullscreen]: isFullscreen }]">
    <aside-control-btns v-if="isLeft" />
    <button type="button" class="icon-btn" :class="[$style.btn, $style.hide]" :aria-label="$t('player__hide_detail_tip')" ignore-tip :title="$t('player__hide_detail_tip')" @mouseenter="emit('about-to-hide', true)" @mouseleave="emit('about-to-hide', false)" @click="setShowPlayerDetail(false)">
      <svg-icon name="ui-chevron-down" />
    </button>
    <button v-if="isFullscreen" type="button" class="icon-btn" :class="[$style.btn, $style.end]" :aria-label="$t('fullscreen_exit')" ignore-tip :title="$t('fullscreen_exit')" @click="exitFullscreen">
      <svg-icon name="ui-fullscreen-exit" />
    </button>
    <toolbar-control-btns v-if="!isLeft" />
  </div>
</template>

<script setup lang="ts">
import { computed } from '@common/utils/vueTools'
import { isFullscreen } from '@renderer/store'
import { setShowPlayerDetail } from '@renderer/store/player/action'
import { appSetting } from '@renderer/store/setting'
import { setFullScreen } from '@renderer/utils/ipc'
import AsideControlBtns from '../Aside/ControlBtns.vue'
import ToolbarControlBtns from '../Toolbar/ControlBtns.vue'

const emit = defineEmits<{
  /** The pointer came to the button that hides the page, or left it. */
  'about-to-hide': [isOn: boolean]
}>()

const isLeft = computed(() => appSetting['common.controlBtnPosition'] == 'left')

const exitFullscreen = async() => {
  isFullscreen.value = await setFullScreen(false)
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

// The buttons lie where those of the toolbar are, which this page covers.
.header {
  --sidebar-scale: 1;
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  height: @height-toolbar;
  padding: 0 10px 0 14px;
  -webkit-app-region: drag;

  &.fullscreen {
    -webkit-app-region: no-drag;
  }
}

.btn {
  -webkit-app-region: no-drag;
}

// Next to the coloured window buttons it has a colour of the theme as well.
.left .hide {
  --color-on-hide: oklch(from var(--color-btn-hide) clamp(0.2, (0.62 - l) * 1000, 1) 0 0);

  &:hover {
    color: var(--color-on-hide);
    background-color: var(--color-btn-hide);
  }
}

.end {
  margin-left: auto;
}
</style>
