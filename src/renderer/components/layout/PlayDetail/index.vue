<template lang="pug">
transition(enter-active-class="animated slideInRight" leave-active-class="animated slideOutDown" @after-enter="handleAfterEnter" @before-leave="handleBeforeLeave" @after-leave="handleAfterLeave")
  div(v-if="isShowPlayerDetail" :class="[$style.container, { fullscreen: isFullscreen, [$style.hasPalette]: !!paletteStyle }]" :style="paletteStyle" @contextmenu="handleContextMenu")
    div(v-if="!appSetting['performance.simplifyVisuals']" :class="$style.bg")
    //- cover-tinted ambience: two static gradients, no blur filter, no running animation
    div(v-if="!appSetting['performance.simplifyVisuals']" :class="$style.ambient" aria-hidden="true")
    DetailHeader(@about-to-hide="isAboutToHide = $event")
    div(:class="$style.stage")
      div(:class="[$style.main, {[$style.showComment]: isShowPlayComment}]")
        Turntable(v-if="!appSetting['performance.simplifyVisuals']" :class="$style.turntable")
        section(:class="$style.lyricPanel")
          header(:class="$style.trackHeader")
            h1(:title="musicInfo.name") {{ musicInfo.name || 'Nyatune' }}
            div(:class="$style.trackMeta")
              span.badge(v-if="source" :class="[$style.tag, $style.source]" :aria-label="sourceNames[source]") {{ source }}
              span.badge(v-if="currentPlaybackQuality" :class="$style.tag" :title="currentPlaybackQuality.detail") {{ currentPlaybackQuality == 'unverified' ? $t('quality__unverified') : currentPlaybackQuality.label || currentPlaybackQuality }}
              span(v-if="musicInfo.singer" :title="musicInfo.singer") {{ musicInfo.singer }}
              span(v-if="musicInfo.album" :title="musicInfo.album") {{ musicInfo.album }}
          transition(enter-active-class="animated fadeIn" leave-active-class="animated fadeOut")
            LyricPlayer(v-if="visibled" ref="lyricPlayer" :class="$style.lyricPlayer")
        music-comment(v-if="visibled" :class="$style.comment" :show="isShowPlayComment" :music-info="playMusicInfo.musicInfo" @close="hideComment")
      PlayQueue(v-if="isShowPlayQueue" overlay @close="isShowPlayQueue = false")
    transition(enter-active-class="animated fadeIn" leave-active-class="animated fadeOut")
      play-bar(v-if="visibled" v-model:show-queue="isShowPlayQueue" @lyric-settings="lyricPlayer?.showLyricSettings()")
    transition(enter-active-class="animated-slow fadeIn" leave-active-class="animated-slow fadeOut")
      common-audio-visualizer(v-if="appSetting['player.audioVisualization'] && visualizationEnabled && visibled")
</template>


<script>
import { computed, onBeforeUnmount, ref, watch } from '@common/utils/vueTools'
import { isFeatureEnabled } from '@common/performance/featurePolicy'
import { isFullscreen, sourceNames } from '@renderer/store'
import {
  currentPlaybackQuality,
  isShowPlayerDetail,
  isShowPlayComment,
  musicInfo,
  playMusicInfo,
} from '@renderer/store/player/state'
import { getCoverPalette } from '@renderer/utils/coverColor'
import {
  setPlayerDetailCovering,
  setShowPlayerDetail,
  setShowPlayComment,
  setShowPlayLrcSelectContentLrc,
} from '@renderer/store/player/action'
import LyricPlayer from './LyricPlayer.vue'
import PlayBar from './PlayBar.vue'
import PlayQueue from '../PlayQueue.vue'
import Turntable from './Turntable.vue'
import MusicComment from './components/MusicComment/index.vue'
import DetailHeader from './Header.vue'
import { registerAutoHideMounse, unregisterAutoHideMounse } from './autoHideMounse'
import { appSetting } from '@renderer/store/setting'

// Register the accent as a typed colour once so a track change cross-fades the
// tint (a single short repaint) instead of snapping.
let isAccentPropertyRegistered = false
const registerAccentProperty = () => {
  if (isAccentPropertyRegistered) return
  isAccentPropertyRegistered = true
  try {
    window.CSS?.registerProperty?.({ name: '--pd-accent', syntax: '<color>', inherits: true, initialValue: 'transparent' })
  } catch {}
}

export default {
  name: 'CorePlayDetail',
  components: {
    DetailHeader,
    LyricPlayer,
    PlayBar,
    PlayQueue,
    Turntable,
    MusicComment,
  },
  setup() {
    const visibled = ref(false)
    const isShowPlayQueue = ref(false)
    const lyricPlayer = ref(null)
    const visualizationEnabled = computed(() => isFeatureEnabled(appSetting, 'audioVisualization'))

    // The short code that the song also has in the lists.
    const source = computed(() => {
      const source = playMusicInfo.musicInfo?.source
      return source == 'local' ? '' : source
    })

    const palette = ref(null)
    let paletteRequestId = 0
    const updatePalette = () => {
      const requestId = ++paletteRequestId
      if (!isShowPlayerDetail.value || appSetting['performance.simplifyVisuals'] || !musicInfo.pic) {
        palette.value = null
        return
      }
      registerAccentProperty()
      void getCoverPalette(musicInfo.pic).then(result => {
        if (requestId != paletteRequestId) return
        palette.value = result
      })
    }
    watch([() => musicInfo.pic, isShowPlayerDetail, () => appSetting['performance.simplifyVisuals']], updatePalette, { immediate: true })
    const paletteStyle = computed(() => {
      if (!palette.value) return null
      return {
        '--pd-accent': `rgb(${palette.value.accent})`,
        '--pd-accent-text-light': `rgb(${palette.value.textLight})`,
        '--pd-accent-text-dark': `rgb(${palette.value.textDark})`,
      }
    })

    // The pages below are only drawn while they can be seen. To draw them takes a moment, in which the
    // way out would stand still, so it is done as soon as the pointer is about to hide this page.
    const isInPlace = ref(false)
    const isAboutToHide = ref(false)
    watch(() => isInPlace.value && !isAboutToHide.value, setPlayerDetailCovering, { flush: 'sync' })

    let clickTime = 0

    const hide = () => {
      setShowPlayerDetail(false)
    }
    const handleContextMenu = () => {
      if (window.performance.now() - clickTime > 400) {
        clickTime = window.performance.now()
        isAboutToHide.value = true
        setTimeout(() => { isAboutToHide.value = false }, 400)
        return
      }
      clickTime = 0
      hide()
    }

    const hideComment = () => {
      setShowPlayComment(false)
    }

    const handleAfterEnter = () => {
      if (isFullscreen.value) registerAutoHideMounse()

      visibled.value = true
      isInPlace.value = true
    }

    const handleBeforeLeave = () => {
      isInPlace.value = false
      isAboutToHide.value = false
    }
    onBeforeUnmount(handleBeforeLeave)

    const handleAfterLeave = () => {
      setShowPlayLrcSelectContentLrc(false)
      hideComment(false)
      visibled.value = false
      isShowPlayQueue.value = false

      unregisterAutoHideMounse()
    }

    watch(isFullscreen, isFullscreen => {
      (isFullscreen ? registerAutoHideMounse : unregisterAutoHideMounse)()
    })


    return {
      visualizationEnabled,
      source,
      sourceNames,
      paletteStyle,
      currentPlaybackQuality,
      appSetting,
      playMusicInfo,
      isShowPlayerDetail,
      isShowPlayComment,
      musicInfo,
      hide,
      isAboutToHide,
      handleContextMenu,
      hideComment,
      handleAfterEnter,
      handleBeforeLeave,
      handleAfterLeave,
      visibled,
      isShowPlayQueue,
      isFullscreen,
      lyricPlayer,
    }
  },
}
</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

:global(.auto-hide-cursor),
:global(.auto-hide-cursor *) {
  cursor: none !important;
}

.container {
  // ---- play detail tokens (light theme defaults) ----
  --pd-accent: var(--color-accent);
  --pd-ambient-a: color-mix(in srgb, var(--pd-accent) 20%, transparent);
  --pd-ambient-b: color-mix(in srgb, var(--pd-accent) 13%, transparent);
  --pd-text: var(--color-font);
  --pd-text-sub: var(--color-font-label);
  --pd-lrc-color: var(--color-650);
  --pd-lrc-active: var(--color-accent-font);
  transition: --pd-accent 800ms ease;

  :global(.theme-dark) & {
    --pd-ambient-a: color-mix(in srgb, var(--pd-accent) 28%, transparent);
    --pd-ambient-b: color-mix(in srgb, var(--pd-accent) 16%, transparent);
  }

  position: absolute;
  display: flex;
  flex-flow: column nowrap;
  width: 100%;
  height: 100%;
  top: 0;
  left: 0;
  background-color: var(--color-content-background);
  z-index: 10;
  overflow: hidden;
  border-radius: @radius-border;
  color: var(--color-font);
  -webkit-app-region: no-drag;
  contain: strict;

  box-sizing: border-box;

  * {
    box-sizing: border-box;
  }
}

// At its place the window rounds the corners. Doing it here as well takes a picture of the whole page.
:global(#container.covered) .container {
  border-radius: 0;
}

// The controls of the page take on the colour of the cover, in the tone that can be read on it.
.hasPalette {
  --pd-lrc-active: var(--pd-accent-text-light);
  --color-accent: var(--pd-accent-text-light);
  --color-accent-font: var(--pd-accent-text-light);
  --color-on-accent: oklch(from var(--color-accent) clamp(0.2, (0.62 - l) * 1000, 1) 0 0);

  :global(.theme-dark) & {
    --pd-lrc-active: var(--pd-accent-text-dark);
    --color-accent: var(--pd-accent-text-dark);
    --color-accent-font: var(--pd-accent-text-dark);
  }
}

// The wallpaper, very faint: it must not clash with the cover. The paper over it is part of the same
// picture, so it takes neither an opacity nor a filter to draw.
.bg {
  position: absolute;
  width: 100%;
  height: 100%;
  top: 0;
  left: 0;
  z-index: -1;
  --paper: color-mix(in srgb, var(--color-content-background) 92%, transparent);
  // The colour a theme has for this page, faint as well
  --tint: color-mix(in srgb, var(--color-app-background) 24%, transparent);
  background:
    linear-gradient(var(--tint), var(--tint)),
    linear-gradient(var(--paper), var(--paper)),
    var(--background-image) var(--background-image-position) / var(--background-image-size) no-repeat;
}

.ambient {
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  background:
    radial-gradient(46% 62% at 23% 52%, var(--pd-ambient-a), transparent 100%),
    radial-gradient(40% 46% at 96% 4%, var(--pd-ambient-b), transparent 100%);
}

// Between the window buttons and the play bar. The queue lies over it.
.stage {
  position: relative;
  flex: auto;
  min-height: 0;
  display: flex;
  justify-content: center;
}

.main {
  flex: auto;
  min-width: 0;
  max-width: 1720px;
  overflow: hidden;
  display: flex;
  --left: clamp(10px, 1.5vw, 24px);
  --right: clamp(16px, 3vw, 48px);
  padding: 0 var(--right) 0 var(--left);
  position: relative;

  &.showComment {
    gap: 16px;

    .turntable {
      flex-basis: 18%;
    }

    .lyricPanel {
      flex: 0 0 30%;
    }

    // On one line with the heading of the comments
    .trackHeader {
      padding-top: 5px;

      h1 {
        font-size: 20px;
      }
    }

    .comment {
      opacity: 1;
      visibility: visible;
      transform: none;
    }

    :global(.lyricSelectContent) {
      font-size: 14px;
    }
  }
}

.turntable {
  flex: 0 0 46%;
  transition: flex-basis @transition-normal;
}

.lyricPanel {
  flex: 1 1 0;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  transition: flex-basis @transition-normal;
}

.trackHeader {
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 8px;
  padding: 30px 16px 22px;

  h1 {
    margin: 0;
    width: 100%;
    overflow: hidden;
    color: var(--pd-text);
    font-size: 32px;
    font-weight: 700;
    line-height: 1.25;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

.trackMeta {
  display: flex;
  align-items: center;
  min-width: 0;
  width: 100%;
  justify-content: center;
  gap: 8px;
  color: var(--pd-text-sub);

  span {
    min-width: 0;
    overflow: hidden;
    font-size: 14.5px;
    line-height: 1.4;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  // A line between singer and album
  span:not(.tag) + span:not(.tag) {
    padding-left: 11px;
    margin-left: 3px;
    background: linear-gradient(var(--color-line-strong), var(--color-line-strong)) 0 50% / 1px 12px no-repeat;
  }

  .tag {
    flex: none;
    font-size: 10.5px;
    line-height: 1.05;
    color: var(--pd-lrc-active);
  }

  .source {
    text-transform: uppercase;
  }
}

.lyricPlayer {
  flex: auto;
  min-height: 0;
}

.comment {
  position: absolute;
  top: 0;
  right: var(--right);
  // What the record and the lyrics leave free in the comment mode
  width: calc((100% - var(--left) - var(--right)) * .48);
  height: 100%;
  opacity: 0;
  visibility: hidden;
  transform: translateX(24px);
  transition: @transition-fast;
  transition-property: opacity, visibility, transform;
}

@media (max-width: 1100px), (max-height: 700px) {
  .trackHeader {
    gap: 5px;
    padding: 10px 12px 14px;

    h1 {
      font-size: 26px;
    }
  }
}

@media (max-width: 900px), (max-height: 600px) {
  .trackHeader {
    gap: 2px;
    padding: 0 12px 8px;

    h1 {
      font-size: 22px;
    }
  }

  .trackMeta span {
    font-size: 13px;
  }
}

// No room for the record next to lyrics and comments
@media (max-width: 900px) {
  .main.showComment {
    .turntable {
      flex-basis: 0;
      visibility: hidden;
    }
    .lyricPanel {
      flex-basis: 40%;
    }
    .comment {
      width: calc((100% - var(--left) - var(--right)) * .54);
    }
  }
}

@media (prefers-reduced-motion: reduce) {
  .container {
    transition: none;
  }
}
</style>
