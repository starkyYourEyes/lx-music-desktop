<template lang="pug">
transition(enter-active-class="animated slideInRight" leave-active-class="animated slideOutDown" @after-enter="handleAfterEnter" @after-leave="handleAfterLeave")
  div(v-if="isShowPlayerDetail" :class="[$style.container, { fullscreen: isFullscreen, [$style.hasPalette]: !!paletteStyle }]" :style="paletteStyle" @contextmenu="handleContextMenu")
    div(v-if="!appSetting['performance.simplifyVisuals']" :class="$style.bg")
    //- cover-tinted ambience: two static gradients, no blur filter, no running animation
    div(v-if="!appSetting['performance.simplifyVisuals']" :class="$style.ambient" aria-hidden="true")
    //- div(:class="$style.bg" :style="bgStyle")
    //- div(:class="$style.bg2")
    ControlBtnsLeftHeader(v-if="appSetting['common.controlBtnPosition'] == 'left'")
    ControlBtnsRightHeader(v-else)
    div(:class="[$style.main, {[$style.showComment]: isShowPlayComment}]")
      Turntable(v-if="!appSetting['performance.simplifyVisuals']" :class="$style.turntable")
      section(:class="$style.lyricPanel")
        header(:class="$style.trackHeader")
          div(v-if="sourceLabel || currentPlaybackQuality" :class="$style.trackTags")
            span(v-if="isPlay" :class="[$style.trackTag, $style.trackTagState, $style.trackTagPlaying]")
              i(:class="$style.eq" aria-hidden="true")
                b
                b
                b
            span(v-if="sourceLabel" :class="$style.trackTag") {{ sourceLabel }}
            span(v-if="currentPlaybackQuality" :class="[$style.trackTag, $style.trackTagAccent]" :title="currentPlaybackQuality.detail") {{ currentPlaybackQuality == 'unverified' ? $t('quality__unverified') : currentPlaybackQuality.label || currentPlaybackQuality }}
          h1(:title="musicInfo.name") {{ musicInfo.name || 'LX Music' }}
          div(:class="$style.trackMeta")
            span(v-if="musicInfo.singer" :title="musicInfo.singer") {{ musicInfo.singer }}
            span(v-if="musicInfo.album" :title="musicInfo.album") {{ musicInfo.album }}
        transition(enter-active-class="animated fadeIn" leave-active-class="animated fadeOut")
          LyricPlayer(v-if="visibled" :class="$style.lyricPlayer")
      music-comment(v-if="visibled" :class="$style.comment" :show="isShowPlayComment" :music-info="playMusicInfo.musicInfo" @close="hideComment")
    transition(enter-active-class="animated fadeIn" leave-active-class="animated fadeOut")
      play-bar(v-if="visibled")
    PartyModal
    transition(enter-active-class="animated-slow fadeIn" leave-active-class="animated-slow fadeOut")
      common-audio-visualizer(v-if="appSetting['player.audioVisualization'] && visualizationEnabled && visibled")
</template>


<script>
import { computed, ref, watch } from '@common/utils/vueTools'
import { isFeatureEnabled } from '@common/performance/featurePolicy'
import { isFullscreen, sourceNames } from '@renderer/store'
import {
  currentPlaybackQuality,
  isPlay,
  isShowPlayerDetail,
  isShowPlayComment,
  musicInfo,
  playMusicInfo,
} from '@renderer/store/player/state'
import { getCoverPalette } from '@renderer/utils/coverColor'
import {
  setShowPlayerDetail,
  setShowPlayComment,
  setShowPlayLrcSelectContentLrc,
} from '@renderer/store/player/action'
import LyricPlayer from './LyricPlayer.vue'
import PlayBar from './PlayBar.vue'
import Turntable from './Turntable.vue'
import PartyModal from './PartyModal.vue'
import MusicComment from './components/MusicComment/index.vue'
import ControlBtnsLeftHeader from './ControlBtnsLeftHeader.vue'
import ControlBtnsRightHeader from './ControlBtnsRightHeader.vue'
import { registerAutoHideMounse, unregisterAutoHideMounse } from './autoHideMounse'
import { appSetting } from '@renderer/store/setting'
import { closeWindow, maxWindow, minWindow, setFullScreen } from '@renderer/utils/ipc'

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
    ControlBtnsLeftHeader,
    ControlBtnsRightHeader,
    LyricPlayer,
    PlayBar,
    Turntable,
    PartyModal,
    MusicComment,
  },
  setup() {
    const visibled = ref(false)
    const visualizationEnabled = computed(() => isFeatureEnabled(appSetting, 'audioVisualization'))

    const sourceLabel = computed(() => {
      const source = playMusicInfo.musicInfo?.source
      if (!source || source == 'local') return ''
      return sourceNames.value[source] ?? ''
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

    let clickTime = 0

    const hide = () => {
      setShowPlayerDetail(false)
    }
    const handleContextMenu = () => {
      if (window.performance.now() - clickTime > 400) {
        clickTime = window.performance.now()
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
    }

    const handleAfterLeave = () => {
      setShowPlayLrcSelectContentLrc(false)
      hideComment(false)
      visibled.value = false

      unregisterAutoHideMounse()
    }

    watch(isFullscreen, isFullscreen => {
      (isFullscreen ? registerAutoHideMounse : unregisterAutoHideMounse)()
    })


    return {
      visualizationEnabled,
      sourceLabel,
      paletteStyle,
      currentPlaybackQuality,
      isPlay,
      appSetting,
      playMusicInfo,
      isShowPlayerDetail,
      isShowPlayComment,
      musicInfo,
      hide,
      handleContextMenu,
      hideComment,
      handleAfterEnter,
      handleAfterLeave,
      visibled,
      isFullscreen,
      fullscreenExit() {
        void setFullScreen(false).then((fullscreen) => {
          isFullscreen.value = fullscreen
        })
      },
      min() {
        minWindow()
      },
      max() {
        maxWindow()
      },
      close() {
        closeWindow()
      },
    }
  },
}
</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

@control-btn-width: @height-toolbar * .26;

:global(.auto-hide-cursor),
:global(.auto-hide-cursor *) {
  cursor: none !important;
}

.container {
  // ---- play detail tokens (light theme defaults) ----
  --pd-accent: var(--color-primary);
  --pd-glow: color-mix(in srgb, var(--pd-accent) 32%, transparent);
  --pd-ambient-a: color-mix(in srgb, var(--pd-accent) 22%, transparent);
  --pd-ambient-b: color-mix(in srgb, var(--pd-accent) 13%, transparent);
  --pd-ring-track: rgba(0, 0, 0, .08);
  --pd-text: var(--color-font);
  --pd-text-sub: var(--color-font-label);
  --pd-tag-bg: rgba(255, 255, 255, .56);
  --pd-tag-border: rgba(0, 0, 0, .06);
  --pd-lrc-color: var(--color-450);
  --pd-lrc-active: var(--color-primary-dark-200);
  transition: --pd-accent 800ms ease;

  :global(.theme-dark) & {
    --pd-glow: color-mix(in srgb, var(--pd-accent) 40%, transparent);
    --pd-ambient-a: color-mix(in srgb, var(--pd-accent) 28%, transparent);
    --pd-ambient-b: color-mix(in srgb, var(--pd-accent) 16%, transparent);
    --pd-ring-track: rgba(255, 255, 255, .1);
    --pd-tag-bg: rgba(255, 255, 255, .06);
    --pd-tag-border: rgba(255, 255, 255, .08);
    --pd-lrc-color: var(--color-500);
    --pd-lrc-active: var(--color-primary);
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
  // -webkit-app-region: drag;
  overflow: hidden;
  border-radius: @radius-border;
  color: var(--color-font);
  // border-left: 12px solid var(--color-primary-alpha-900);
  -webkit-app-region: no-drag;
  contain: strict;

  box-sizing: border-box;

  * {
    box-sizing: border-box;
  }
}
.bg {
  position: absolute;
  width: 100%;
  height: 100%;
  top: 0;
  left: 0;
  background: var(--background-image) var(--background-image-position) no-repeat;
  background-size: var(--background-image-size);
  // Keep global theme wallpaper very subtle so it never clashes with the
  // current track's album cover and cover-tinted ambience.
  opacity: .24;
  filter: saturate(.35);
  z-index: -1;
  &:before {
    content: '';
    display: block;
    width: 100%;
    height: 100%;
    background-color: var(--color-app-background);
  }
  &:after {
    position: absolute;
    left: 0;
    top: 0;
    content: '';
    display: block;
    width: 100%;
    height: 100%;
    background-color: var(--color-main-background);
  }
}
.hasPalette {
  --pd-lrc-active: var(--pd-accent-text-light);

  :global(.theme-dark) & {
    --pd-lrc-active: var(--pd-accent-text-dark);
  }
}

.ambient {
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  background:
    radial-gradient(55% 70% at 20% 52%, var(--pd-ambient-a), transparent 72%),
    radial-gradient(45% 55% at 92% 8%, var(--pd-ambient-b), transparent 70%),
    radial-gradient(40% 40% at 70% 100%, var(--pd-ambient-b), transparent 70%);
}

// .bg2 {
//   position: absolute;
//   width: 100%;
//   height: 100%;
//   top: 0;
//   left: 0;
//   z-index: -1;
//   background-color: rgba(255, 255, 255, .8);
// }

.main {
  flex: auto;
  min-height: 0;
  overflow: hidden;
  display: flex;
  width: 100%;
  max-width: 1320px;
  align-self: center;
  gap: clamp(20px, 3.2vw, 56px);
  padding: 0 clamp(20px, 4vw, 68px);
  position: relative;

  &.showComment {
    max-width: 100%;
    gap: 16px;

    .turntable {
      flex-basis: 18%;
    }

    .lyricPanel {
      flex: 0 0 30%;
    }

    .trackHeader {
      h1 {
        font-size: clamp(16px, 2vw, 22px);
      }
    }

    .comment {
      opacity: 1;
      pointer-events: auto;
      transform: scaleX(1);
    }

    :global(.lyricSelectContent) {
      font-size: 14px;
    }
  }
}

.turntable {
  flex: 0 1 40%;
  min-width: 0;
  transition: flex-basis @transition-normal;
}

.lyricPanel {
  flex: 1 1 60%;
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
  gap: 9px;
  padding: clamp(8px, 2vh, 20px) 20px clamp(12px, 2vh, 22px);

  h1 {
    margin: 0;
    width: 100%;
    overflow: hidden;
    color: var(--pd-text);
    letter-spacing: .01em;
    font-size: clamp(22px, 3vw, 34px);
    font-weight: 650;
    line-height: 1.2;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

.trackTags {
  display: flex;
  max-width: 100%;
  align-items: center;
  justify-content: center;
  gap: 6px;
  overflow: hidden;
}

.trackTag {
  flex: none;
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 9px;
  border: 1px solid var(--pd-tag-border);
  border-radius: 999px;
  color: var(--pd-text-sub);
  background: var(--pd-tag-bg);
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
}

.trackTagAccent {
  color: var(--pd-lrc-active);
  border-color: color-mix(in srgb, var(--pd-accent) 38%, transparent);
  background: color-mix(in srgb, var(--pd-accent) 12%, transparent);
  font-weight: 600;
  letter-spacing: .02em;
}

.trackTagState {
  padding: 0 7px;
}

// tiny equalizer: transform-only animation, compositor friendly, paused when idle
.eq {
  display: inline-flex;
  align-items: flex-end;
  gap: 2px;
  height: 10px;

  b {
    width: 2px;
    height: 100%;
    border-radius: 1px;
    background: var(--pd-accent);
    transform: scaleY(.3);
    transform-origin: bottom;
  }
}

.trackTagPlaying .eq b {
  animation: eqBounce 1.1s ease-in-out infinite;

  &:nth-child(2) {
    animation-delay: -.4s;
  }

  &:nth-child(3) {
    animation-delay: -.75s;
  }
}

@keyframes eqBounce {
  0%, 100% {
    transform: scaleY(.3);
  }

  50% {
    transform: scaleY(1);
  }
}

.trackMeta {
  display: flex;
  min-width: 0;
  width: 100%;
  justify-content: center;
  gap: 18px;
  color: var(--pd-text-sub);

  span {
    min-width: 0;
    overflow: hidden;
    font-size: 13px;
    line-height: 1.4;
    text-overflow: ellipsis;
    white-space: nowrap;

    + span::before {
      content: '·';
      margin-right: 18px;
      opacity: .6;
    }
  }
}

.lyricPlayer {
  flex: auto;
  min-height: 0;
}

.comment {
  position: absolute;
  right: clamp(20px, 4vw, 68px);
  top: 0;
  width: calc(50% - 12px - clamp(20px, 4vw, 68px));
  height: 100%;
  opacity: 0;
  pointer-events: none;
  transform: scaleX(0);
}

@media (max-width: 900px) {
  .main {
    gap: 16px;
    padding: 0 18px;
  }

  .comment {
    right: 18px;
    width: calc(50% - 30px);
  }

  .turntable {
    flex-basis: 36%;
  }

  .lyricPanel {
    flex-basis: 64%;
  }

  .trackMeta {
    gap: 8px;

    span + span::before {
      margin-right: 8px;
    }
  }
}

@media (prefers-reduced-motion: reduce) {
  .container {
    transition: none;
  }

  .trackTagPlaying .eq b {
    animation: none;
    transform: scaleY(.7);
  }
}

@media (max-height: 650px) {
  .trackTags {
    display: none;
  }

  .trackHeader {
    gap: 5px;
    padding-top: 0;
    padding-bottom: 8px;
  }
}

:global(.fullscreen) {
  .main {
    max-width: 1480px;
    padding: 0 clamp(28px, 6vw, 110px);
  }
}

</style>
