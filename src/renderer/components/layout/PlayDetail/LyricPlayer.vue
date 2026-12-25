<template>
  <div ref="dom_player" :class="['right', $style.right]" :style="lrcFontSize">
    <transition enter-active-class="animated fadeIn" leave-active-class="animated fadeOut">
      <div
        v-show="!isShowLrcSelectContent"
        ref="dom_lyric"
        :class="['lyric', $style.lyric, { [$style.seekable]: seekable, [$style.draging]: isMsDown }, { [$style.lrcActiveZoom]: isZoomActiveLrc }, { [$style.swapExtended]: isSwapLyricExtended }]" :style="lrcStyles"
        @wheel="handleWheel" @mousedown="handleLyricMouseDown" @touchstart="handleLyricTouchStart"
        @contextmenu.stop="handleShowLyricMenu"
      >
        <div :class="['pre', $style.lyricSpace]" />
        <div ref="dom_lyric_text" />
        <div :class="$style.lyricSpace" />
      </div>
    </transition>
    <div ref="dom_stage" :class="$style.stage" />
    <transition enter-active-class="animated fadeIn" leave-active-class="animated fadeOut">
      <div v-if="isShowLyricProgressSetting" v-show="isStopScroll && !isShowLrcSelectContent" :class="$style.skip">
        <div ref="dom_skip_line" :class="$style.line" />
        <span :class="$style.label">{{ timeStr }}</span>
        <base-btn :class="$style.skipBtn" @mouseenter="handleSkipMouseEnter" @mouseleave="handleSkipMouseLeave" @click="handleSkipPlay">
          <svg-icon name="ui-play" />
        </base-btn>
      </div>
    </transition>
    <transition enter-active-class="animated fadeIn" leave-active-class="animated fadeOut">
      <div v-if="isShowLrcSelectContent" ref="dom_lrc_select_content" tabindex="-1" :class="[$style.lyricSelectContent, 'select', 'scroll', 'lyricSelectContent']" :style="lrcStyles" @contextmenu="handleCopySelectText">
        <div v-for="(info, index) in lyric.lines" :key="index" :class="[$style.lyricSelectline, { [$style.lrcActive]: lyric.line == index }]">
          <span>{{ info.text }}</span>
          <template v-for="(lrc, i) in info.extendedLyrics" :key="i">
            <br>
            <span :class="$style.lyricSelectlineExtended">{{ lrc }}</span>
          </template>
        </div>
      </div>
    </transition>
    <LyricMenu v-model="lyricMenuVisible" :xy="lyricMenuXY" :lyric-info="lyricInfo" @update-lyric="handleUpdateLyric" />
  </div>
</template>

<script>
import { clipboardWriteText } from '@common/utils/electron'
import { lyric } from '@renderer/store/player/lyric'
import { playProgress } from '@renderer/store/player/playProgress'
import { isFullscreen } from '@renderer/store'
import {
  isPlay,
  isShowLrcSelectContent,
  isShowPlayComment,
  musicInfo as playerMusicInfo,
  playMusicInfo,
} from '@renderer/store/player/state'
import {
  setMusicInfo,
} from '@renderer/store/player/action'
import { onMounted, onBeforeUnmount, computed, reactive, ref, nextTick, watch } from '@common/utils/vueTools'
import useLyric from '@renderer/utils/compositions/useLyric'
import LyricMenu from './components/LyricMenu.vue'
import { appSetting } from '@renderer/store/setting'
import { refreshLyric, setLyricOffset, setLyricStage } from '@renderer/core/lyric'
import useSelectAllLrc from './useSelectAllLrc'

export default {
  components: {
    LyricMenu,
  },
  setup() {
    const isZoomActiveLrc = computed(() => appSetting['playDetail.isZoomActiveLrc'])
    const isShowLyricProgressSetting = computed(() => appSetting['playDetail.isShowLyricProgressSetting'])
    const isSwapLyricExtended = computed(() => appSetting['player.isSwapLyricTranslationAndRoma'])

    const {
      dom_lyric,
      dom_lyric_text,
      dom_skip_line,
      isMsDown,
      isStopScroll,
      timeStr,
      handleLyricMouseDown,
      handleLyricTouchStart,
      handleWheel,
      handleSkipPlay,
      handleSkipMouseEnter,
      handleSkipMouseLeave,
      handleScrollLrc,
    } = useLyric({ isPlay, lyric, playProgress, isShowLyricProgressSetting })

    const dom_lrc_select_content = useSelectAllLrc()

    // The copies of the line that is sung are beside the lyrics: below the mask of these each of them would need
    // pictures of the size of the page. It lets everything through between 28% and 56% of the height, see .lyric.
    const dom_stage = ref(null)
    setLyricStage(() => {
      if (!dom_stage.value || isShowLrcSelectContent.value) return null
      const { top, height } = dom_stage.value.getBoundingClientRect()
      return { element: dom_stage.value, top: top + height * 0.28, bottom: top + height * 0.56 }
    })
    onMounted(refreshLyric)
    watch(isShowLrcSelectContent, refreshLyric)

    watch([isFullscreen, isShowPlayComment], () => {
      setTimeout(handleScrollLrc, 400)
    })

    const lyricMenuVisible = ref(false)
    const lyricMenuXY = reactive({
      x: 0,
      y: 0,
    })
    const lyricInfo = reactive({
      lyric: '',
      tlyric: '',
      rlyric: '',
      lxlyric: '',
      rawlyric: '',
      musicInfo: null,
    })
    const updateMusicInfo = () => {
      lyricInfo.lyric = playerMusicInfo.lrc
      lyricInfo.tlyric = playerMusicInfo.tlrc
      lyricInfo.rlyric = playerMusicInfo.rlrc
      lyricInfo.lxlyric = playerMusicInfo.lxlrc
      lyricInfo.rawlyric = playerMusicInfo.rawlrc
      lyricInfo.musicInfo = playMusicInfo.musicInfo
    }
    const handleShowLyricMenu = event => {
      updateMusicInfo()
      lyricMenuXY.x = event.pageX
      lyricMenuXY.y = event.pageY
      if (lyricMenuVisible.value) return
      void nextTick(() => {
        lyricMenuVisible.value = true
      })
    }
    const dom_player = ref(null)
    // In the lower corner, where it leaves the current line free to be looked at.
    const showLyricSettings = () => {
      const { right, bottom } = dom_player.value.getBoundingClientRect()
      handleShowLyricMenu({ pageX: right, pageY: bottom })
    }
    const handleUpdateLyric = ({ lyric, tlyric, rlyric, lxlyric, offset }) => {
      setMusicInfo({
        lrc: lyric,
        tlrc: tlyric,
        rlrc: rlyric,
        lxlrc: lxlyric,
      })
      setLyricOffset(offset)
    }

    const lrcStyles = computed(() => {
      return {
        textAlign: appSetting['playDetail.style.align'],
      }
    })
    const lrcFontSize = computed(() => {
      let size = appSetting['playDetail.style.fontSize'] / 100
      if (isFullscreen.value) size = size *= 1.4
      return {
        '--playDetail-lrc-font-size': (isShowPlayComment.value ? size * 0.82 : size) + 'rem',
      }
    })

    onMounted(() => {
      window.app_event.on('musicToggled', updateMusicInfo)
      window.app_event.on('lyricUpdated', updateMusicInfo)
    })
    onBeforeUnmount(() => {
      window.app_event.off('musicToggled', updateMusicInfo)
      window.app_event.off('lyricUpdated', updateMusicInfo)
    })

    return {
      dom_player,
      dom_lyric,
      dom_lyric_text,
      dom_stage,
      dom_skip_line,
      dom_lrc_select_content,
      isMsDown,
      timeStr,
      handleLyricMouseDown,
      handleLyricTouchStart,
      handleWheel,
      handleSkipPlay,
      handleSkipMouseEnter,
      handleSkipMouseLeave,
      lyric,
      lrcStyles,
      lrcFontSize,
      isShowLrcSelectContent,
      seekable: computed(() => appSetting['player.clickLyricSeek']),
      isShowLyricProgressSetting,
      isZoomActiveLrc,
      isSwapLyricExtended,
      isStopScroll,
      lyricMenuVisible,
      lyricMenuXY,
      handleShowLyricMenu,
      showLyricSettings,
      handleUpdateLyric,
      lyricInfo,
    }
  },
  methods: {
    handleCopySelectText() {
      let str = window.getSelection().toString()
      str = str.trim()
      if (!str.length) return
      clipboardWriteText(str)
    },
  },
}
</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

// The strength of a line as a number of its own. An opacity in a transition gets each line a picture
// of its own in the graphics memory, for every line that is sung.
@property --pd-lrc-fade {
  syntax: '<number>';
  inherits: false;
  initial-value: 1;
}

.right {
  flex: auto;
  min-height: 0;
  position: relative;
}
.lyric {
  text-align: center;
  height: 100%;
  overflow: hidden;
  font-size: var(--playDetail-lrc-font-size, 16px);
  // The further from the current line, the fainter. It stands at 38% of the height. The stage has to know from where to
  // where it is not fainter.
  -webkit-mask-image: linear-gradient(transparent 0%, rgba(0, 0, 0, .45) 12%, #000 28%, #000 56%, rgba(0, 0, 0, .45) 86%, transparent 100%);
  cursor: grab;
  &.seekable:not(.draging) :global(.font-lrc) {
    cursor: pointer;
  }
  &.draging {
    cursor: grabbing;
  }
  :global {
    .font-lrc {
      color: var(--pd-lrc-color);
    }
    .line-content {
      line-height: 1.28;
      padding: calc(var(--playDetail-lrc-font-size, 16px) * .56) 1px;
      overflow-wrap: break-word;
      color: var(--pd-lrc-color);
      opacity: var(--pd-lrc-fade);
      transition: @transition-normal;
      transition-property: padding, --pd-lrc-fade;

      .extended {
        font-size: 0.78em;
        line-height: 1.35;
        margin-top: 4px;
        opacity: .78;

        // When both romaji and translation exist (default order: romaji first,
        // translation second), keep romaji lighter and tighter than translation.
        &:not(:last-of-type) {
          font-size: 0.68em;
          margin-top: 3px;
          opacity: .56;
          letter-spacing: .02em;
        }
      }
      &.line-mode {
        .font-lrc {
          transition: @transition-fast;
          transition-property: font-size, color;
        }
      }
      &.active > .line > .font-lrc {
        font-weight: 700;
      }
      &.line-mode.active .font-lrc,
      &.font-mode.active .extended .font-lrc {
        color: var(--pd-lrc-active);
      }
      &.active .extended {
        opacity: .88;

        &:not(:last-of-type) {
          opacity: .66;
        }
      }
      &.font-mode .extended .font-lrc {
        transition: @transition-normal;
        transition-property: font-size, color, opacity;
      }

      &.font-mode > .line > .font-lrc {
        // A kind of property that is new here has to be added to those that sweep.js copies.
        > span {
          transition: @transition-normal;
          transition-property: font-size;
          font-size: 1em;
          background-repeat: no-repeat;
          background-color: var(--pd-lrc-color);
          background-image: -webkit-linear-gradient(top, var(--pd-lrc-active), var(--pd-lrc-active));
          -webkit-text-fill-color: transparent;
          -webkit-background-clip: text;
          background-size: 0 100%;
        }
      }

      // Already-played lines in karaoke mode recede softly instead of staying
      // lit in the active colour and competing with the current line.
      &.font-mode.played:not(.active) {
        --pd-lrc-fade: .72;

        > .line > .font-lrc > span {
          background-image: none;
          background-color: transparent;
          -webkit-text-fill-color: var(--pd-lrc-color);
        }
      }
    }
  }
}
.swapExtended {
  :global {
    .line-content {
      .extended {
        &:not(:last-of-type) {
          font-size: 0.78em;
          margin-top: 4px;
          opacity: .78;
          letter-spacing: normal;
        }
        & + br + .extended {
          font-size: 0.68em;
          margin-top: 3px;
          opacity: .56;
          letter-spacing: .02em;
        }
      }
      &.active .extended {
        &:not(:last-of-type) {
          opacity: .88;
        }
        & + br + .extended {
          opacity: .66;
        }
      }
    }
  }
}
.lrcActiveZoom {
  :global {
    .line-content {
      &.active {
        .extended {
          font-size: .84em;

          &:not(:last-of-type) {
            font-size: .72em;
          }
        }
        .line {
          font-size: 1.3em;
        }
      }
    }
  }
  &.swapExtended {
    :global {
      .line-content.active .extended {
        &:not(:last-of-type) {
          font-size: .84em;
        }
        & + br + .extended {
          font-size: .72em;
        }
      }
    }
  }
}

.stage {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.skip {
  position: absolute;
  top: calc(38% + var(--playDetail-lrc-font-size, 16px) + 4px);
  left: 0;
  // height: 6px;
  width: 100%;
  pointer-events: none;
  // opacity: .5;
  .line {
    border-top: 2px dotted var(--pd-lrc-active);
    opacity: .15;
    margin-right: 30px;
    -webkit-mask-image: linear-gradient(90deg, transparent 0%, transparent 15%, #fff 100%);
  }
  .label {
    position: absolute;
    right: 30px;
    top: -14px;
    line-height: 1.2;
    font-size: 12px;
    color: var(--pd-lrc-active);
    opacity: .7;
  }
  .skipBtn {
    position: absolute;
    right: 0;
    top: 0;
    transform: translateY(-50%);
    width: 30px;
    height: 30px;
    padding: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: none !important;
    pointer-events: initial;
    transition: @transition-normal;
    transition-property: opacity;
    opacity: .8;
    &:hover {
      opacity: .6;
    }
  }
}
.lyricSelectContent {
  position: absolute;
  left: 0;
  top: 0;
  height: 100%;
  width: 100%;
  font-size: var(--playDetail-lrc-font-size, 16px);
  color: var(--pd-lrc-color);

  .lyricSelectline {
    padding: calc(var(--playDetail-lrc-font-size, 16px) / 2) 1px;
    overflow-wrap: break-word;
    transition: @transition-normal !important;
    transition-property: color, font-size;
    line-height: 1.3;
  }
  .lyricSelectlineExtended {
    font-size: 14px;
  }
  .lrcActive {
    color: var(--pd-lrc-active);
  }
}

.lyricSpace {
  height: 62%;
}

</style>
