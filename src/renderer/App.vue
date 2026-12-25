<template>
  <div
    id="container"
    class="view-container"
    :class="{ covered: isPlayerDetailCovering }"
    :style="layoutBackgroundStyle"
  >
    <layout-aside id="left" />
    <div id="right">
      <layout-toolbar id="toolbar" />
      <div id="page">
        <layout-view id="view" />
        <layout-play-queue v-if="isShowPlayQueue" @close="setShowPlayQueue(false)" />
      </div>
    </div>
    <layout-play-bar id="player" />
    <layout-pact-modal />
    <layout-sync-mode-modal />
    <layout-sync-auth-code-modal />
    <layout-play-detail />
    <layout-party-modal />
    <PerformanceNotices />
  </div>
</template>

<script setup>
import { computed, onMounted } from '@common/utils/vueTools'
// import BubbleCursor from '@common/utils/effects/cursor-effects/bubbleCursor'
// import '@common/utils/effects/snow.min'
import useApp from '@renderer/core/useApp'
import { appSetting } from '@renderer/store/setting'
import { isPlayerDetailCovering, isShowPlayQueue } from '@renderer/store/player/state'
import { setShowPlayQueue } from '@renderer/store/player/action'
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
    border: 1Px solid var(--color-line-strong);
  }

  // #view { // 偏移5px距离解决非透明模式下右侧滚动条无法拖动的问题
  //   margin-right: 5Px;
  // }
}
.fullscreen {
  background-color: var(--color-content-background);
}

// Sidebar and page side by side, the play bar below both of them.
#container {
  position: relative;
  isolation: isolate;
  container: player-region / inline-size;
  display: grid;
  grid-template: minmax(0, 1fr) auto / auto minmax(0, 1fr);
  height: 100%;

  // Two layers over the wallpaper, both as strong as the transparency setting says:
  // a blurred copy of it, and above that the paper of the theme.
  &::before,
  &::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    pointer-events: none;
    opacity: var(--layout-background-opacity);
    transition: opacity @transition-normal;
  }
  &::before {
    backdrop-filter: saturate(180%) blur(22px);
  }
  &::after {
    background-color: var(--color-main-background);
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
  background: var(--background-image-blurred) var(--background-image-position) no-repeat;
  background-size: var(--background-image-size);
}

#left,
#right,
#player {
  position: relative;
  isolation: isolate;
}

#left {
  container: sidebar / inline-size;
  width: calc(@width-app-left * var(--sidebar-scale, 1));
  min-height: 0;
  z-index: 2;
}
// In small windows the sidebar is a bar of icons that opens over the page. Its parts look at the width
// of #left, so the open one looks like that of large windows. In rem, like @width-app-left (14.5rem).
@container player-region (max-width: 56rem) {
  #left:not([data-expanded]) {
    width: calc(4rem * var(--sidebar-scale, 1));
  }
  #left[data-expanded] {
    margin-right: calc((4rem - 14.5rem) * var(--sidebar-scale, 1));
  }
}
#right {
  min-width: 0;
  min-height: 0;
  container: page-region / inline-size;
  display: flex;
  flex-flow: column nowrap;
  border-left: 1px solid var(--color-line);
  overflow: hidden;
}
#player {
  grid-column: 1 / -1;
  z-index: 3;
}
#toolbar {
  flex: none;
}
#page {
  position: relative;
  flex: auto;
  display: flex;
  min-height: 0;
}
#view {
  position: relative;
  flex: auto;
  // display: flex;
  min-width: 0;
}

// Below the now playing page nobody sees them, so they are not kept drawn. Their size and the place in a list stay.
#container.covered {
  > #left,
  > #right,
  > #player {
    visibility: hidden;
  }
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

