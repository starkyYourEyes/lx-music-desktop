<template>
  <div
    id="container"
    class="view-container"
    :style="layoutBackgroundStyle"
  >
    <layout-aside id="left" />
    <div id="right">
      <layout-toolbar id="toolbar" />
      <layout-view id="view" />
      <layout-play-bar id="player" />
    </div>
    <layout-icons />
    <layout-pact-modal />
    <layout-sync-mode-modal />
    <layout-sync-auth-code-modal />
    <layout-play-detail />
    <PerformanceNotices />
  </div>
</template>

<script setup>
import { computed, onMounted } from '@common/utils/vueTools'
// import BubbleCursor from '@common/utils/effects/cursor-effects/bubbleCursor'
// import '@common/utils/effects/snow.min'
import useApp from '@renderer/core/useApp'
import { appSetting } from '@renderer/store/setting'
import PerformanceNotices from '@renderer/components/common/PerformanceNotices.vue'
import { getLayoutBackgroundOpacity, normalizeBackgroundTransparency } from '@common/utils/backgroundTransparency'

useApp()

const backgroundTransparency = computed(() => normalizeBackgroundTransparency(appSetting['common.backgroundTransparency']))
const layoutBackgroundStyle = computed(() => ({
  '--layout-background-opacity': String(getLayoutBackgroundOpacity(backgroundTransparency.value)),
}))

onMounted(() => {
  document.getElementById('root').style.display = 'block'

  // const styles = getComputedStyle(document.documentElement)
  // window.lxData.bubbleCursor = new BubbleCursor({
  //   fillStyle: styles.getPropertyValue('--color-primary-alpha-900'),
  //   strokeStyle: styles.getPropertyValue('--color-primary-alpha-700'),
  // })
})

// onBeforeUnmount(() => {
//   window.lxData.bubbleCursor?.destroy()
// })

</script>


<style lang="less">
@import './assets/styles/index.less';
@import './assets/styles/layout.less';

html {
  height: 100vh;
}
html, body {
  // overflow: hidden;
  box-sizing: border-box;
}

body {
  user-select: none;
  height: 100%;
}
#root {
  height: 100%;
  position: relative;
  overflow: hidden;
  color: var(--color-font);
  background: var(--background-image) var(--background-image-position) no-repeat;
  background-size: var(--background-image-size);
  transition: background-color @transition-normal;
  background-color: var(--color-content-background);
  box-sizing: border-box;
}

.disableAnimation * {
  transition: none !important;
  animation: none !important;
}

.simplifyVisuals {
  --background-image: none !important;
  *, *::before, *::after {
    backdrop-filter: none !important;
    animation: none !important;
    transition: none !important;
  }
  #container::before { background-image: none !important; }
}

.transparent {
  background: transparent;
  padding: @shadow-app;
  // #waiting-mask {
  //   border-radius: @radius-border;
  //   left: @shadow-app;
  //   right: @shadow-app;
  //   top: @shadow-app;
  //   bottom: @shadow-app;
  // }
  #body {
    border-radius: @radius-border;
  }
  #root {
    box-shadow: 0 0 @shadow-app rgba(0, 0, 0, 0.5);
    border-radius: @radius-border;
  }
  // #container {
    // border-radius: @radius-border;
    // background-color: transparent;
  // }
}
.disableTransparent {
  background-color: var(--color-content-background);

  #body {
    border: 1Px solid var(--color-primary-light-500);
  }

  #right {
    border-top-left-radius: 0;
    border-bottom-left-radius: 0;
  }

  // #view { // 偏移5px距离解决非透明模式下右侧滚动条无法拖动的问题
  //   margin-right: 5Px;
  // }
}
.fullscreen {
  background-color: var(--color-content-background);

  #right {
    border-top-left-radius: 0;
    border-bottom-left-radius: 0;
  }
}

#container {
  position: relative;
  isolation: isolate;
  display: flex;
  height: 100%;

  &::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    pointer-events: none;
    opacity: var(--layout-background-opacity);
    background-image:
      linear-gradient(135deg, rgba(77, 175, 124, 0.16), rgba(75, 174, 213, 0.1) 46%, rgba(250, 180, 160, 0.12));
    backdrop-filter: saturate(180%) blur(22px);
    transition: opacity @transition-normal;
  }
}

// The backdrop above only ever blurs #root's theme background image (utils/blurredBackground.ts).
// Without an image it would blur a flat colour, so drop it.
.background-image-none #container::before {
  backdrop-filter: none;
}
// With an image, a pre-blurred small bitmap stretched like the original replaces the live,
// window-sized backdrop surfaces.
.background-blur-baked #container::before {
  backdrop-filter: none;
  background-image:
    linear-gradient(135deg, rgba(77, 175, 124, 0.16), rgba(75, 174, 213, 0.1) 46%, rgba(250, 180, 160, 0.12)),
    var(--background-image-blurred);
  background-position: 0 0, var(--background-image-position);
  background-size: 100% 100%, var(--background-image-size);
  background-repeat: no-repeat;
}

#left,
#right {
  position: relative;
  isolation: isolate;
}

#left::before,
#right::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  background-color: var(--color-main-background);
  opacity: var(--layout-background-opacity);
  transition: opacity @transition-normal;
}

#left {
  flex: none;
  width: calc(@width-app-left * var(--sidebar-scale, 1));
  z-index: 2;
}
#right {
  flex: auto;
  min-width: 0;
  container: player-region / inline-size;
  display: flex;
  flex-flow: column nowrap;
  border-left: 1px solid var(--color-glass-border);

  border-top-left-radius: @radius-border;
  border-bottom-left-radius: @radius-border;
  overflow: hidden;
  box-shadow: var(--shadow-surface);
}
#toolbar, #player {
  flex: none;
}
#view {
  position: relative;
  flex: auto;
  // display: flex;
  min-height: 0;
}

.view-container {
  transition: opacity @transition-normal;
}
#root.show-modal > .view-container {
  opacity: .9;
}
#view.show-modal > .view-container {
  opacity: .2;
}

</style>

