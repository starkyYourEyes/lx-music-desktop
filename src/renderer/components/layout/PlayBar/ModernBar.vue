<template>
  <div :class="[$style.player, { [$style.detail]: detail }]" :style="playBarStyle">
    <seek-line v-if="progressStyle == 'full' && (detail || !isShowPlayerDetail)" />

    <div :class="$style.trackSection">
      <button v-if="!detail" type="button" :class="$style.picContent" :aria-label="$t('player__pic_tip')" @contextmenu="locatePlaying" @click="showPlayerDetail">
        <img v-if="musicInfo.pic" :src="musicInfo.pic" decoding="async" @error="imgError">
        <span v-else :class="$style.emptyPic"><svg-icon name="ui-disc" /></span>
        <span :class="$style.picHint"><svg-icon name="ui-chevron-down" /></span>
      </button>
      <div :class="$style.infoContent">
        <div :class="$style.titleRow">
          <div
            :class="$style.title"
            :aria-label="musicInfo.name + $t('copy_tip')"
            @click="handleCopy(musicInfo.name)"
          >
            {{ musicInfo.name || 'Nyatune' }}
          </div>
          <control-btns v-if="!detail" :class="$style.favoriteControls" show-favorite :show-add-to="false" :show-lyric="false" :show-volume="false" :show-play-mode="false" />
        </div>
        <div :class="$style.singerRow">
          <span v-if="currentPlaybackQuality" class="badge badge-theme-primary" :class="$style.quality" :title="currentPlaybackQuality == 'unverified' ? $t('quality__unverified') : currentPlaybackQuality.detail || currentPlaybackQuality">
            {{ currentPlaybackQuality == 'unverified' ? '?' : currentPlaybackQuality.label || currentPlaybackQuality }}
          </span>
          <div :class="$style.singer" aria-live="polite" :aria-label="status || (musicInfo.singer + $t('copy_tip'))" @click="!status && handleCopy(musicInfo.singer)">
            {{ status || musicInfo.singer }}
          </div>
        </div>
      </div>
      <div v-if="detail" :class="$style.trackActions">
        <control-btns show-favorite :show-add-to="false" :show-lyric="false" :show-volume="false" :show-play-mode="false" />
        <slot name="track" />
      </div>
    </div>

    <transport-controls>
      <template #before>
        <control-btns :show-favorite="false" :show-add-to="false" :show-lyric="false" :show-volume="false" show-play-mode />
      </template>
      <template #after>
        <button
          v-if="isPrivateFmMode"
          type="button"
          class="icon-btn"
          :aria-label="$t('player__private_fm_trash')"
          :disabled="isTrashingPrivateFm || !playMusicInfo.musicInfo"
          @click="handleTrashPrivateFmMusic"
        >
          <svg-icon name="ui-trash" />
        </button>
        <play-progress v-if="progressStyle == 'mini'" />
        <span v-else :class="[$style.time, { [$style.timeNarrow]: progressStyle == 'middle' }]"><common-play-time with-total /></span>
      </template>
    </transport-controls>

    <div :class="$style.rightSection">
      <div v-if="progressStyle == 'middle'" :class="$style.middleProgress">
        <common-play-time />
        <seek-line v-if="!isShowPlayerDetail" inline />
        <span>{{ maxPlayTimeStr }}</span>
      </div>
      <slot name="tools" />
      <control-btns :show-favorite="false" :show-play-mode="false" />
      <button v-if="!isPrivateFmMode" type="button" class="icon-btn" :aria-label="$t('player__play_queue')" :aria-expanded="isQueueShown" @click="toggleQueue(!isQueueShown)">
        <svg-icon name="ui-queue" />
      </button>
      <party-btn />
    </div>

    <div :class="$style.noticeArea" aria-live="polite">
      <div v-if="playbackNotice" :class="$style.notice">
        <svg-icon name="ui-warning" />
        <span>{{ playbackNotice }}</span>
        <button type="button" class="icon-btn" :aria-label="$t('close')" @click="hidePlaybackNotice">
          <svg-icon name="ui-close" />
        </button>
      </div>
    </div>
  </div>
</template>

<script>
import { computed, ref, watch } from '@common/utils/vueTools'
import { clipboardWriteText } from '@common/utils/electron'
import ControlBtns from './ControlBtns.vue'
import PartyBtn from './PartyBtn.vue'
import PlayProgress from './PlayProgress.vue'
import SeekLine from './SeekLine.vue'
import TransportControls from './TransportControls.vue'
import usePlayProgress from '@renderer/utils/compositions/usePlayProgress'
import useLocatePlaying from '@renderer/utils/compositions/useLocatePlaying'
import {
  status,
  playbackNotice,
  musicInfo,
  isShowPlayerDetail,
  isShowPlayQueue,
  playMusicInfo,
  currentPlaybackQuality,
} from '@renderer/store/player/state'
import {
  setMusicInfo,
  setShowPlayerDetail,
  setShowPlayQueue,
} from '@renderer/store/player/action'
import { playNext } from '@renderer/core/player'
import { isPrivateFmMode } from '@renderer/store/privateFm/state'
import { trashNeteasePrivateFmMusic } from '@renderer/utils/ipc'
import { appSetting } from '@renderer/store/setting'
import { getPlayBarLayout } from '@common/utils/playBarLayout'

export default {
  name: 'ModernPlayBar',
  components: {
    ControlBtns,
    PartyBtn,
    PlayProgress,
    SeekLine,
    TransportControls,
  },
  props: {
    progressStyle: {
      type: String,
      default: 'mini',
    },
    /** The bar of the now playing page, which has the cover itself and a queue of its own. */
    detail: {
      type: Boolean,
      default: false,
    },
    showQueue: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['update:showQueue'],
  setup(props, { emit }) {
    const { locatePlaying } = useLocatePlaying()
    const isTrashingPrivateFm = ref(false)
    const playBarStyle = computed(() => {
      const { height, artworkSize, paddingY } = getPlayBarLayout(appSetting['common.playBarHeight'])
      return {
        '--play-bar-height': `${height}px`,
        '--play-bar-artwork-size': `${artworkSize}px`,
        '--play-bar-padding-y': `${paddingY}px`,
      }
    })
    const { maxPlayTimeStr } = usePlayProgress()

    const showPlayerDetail = () => {
      if (!playMusicInfo.musicInfo) return
      setShowPlayerDetail(true)
    }

    const handleCopy = (text) => {
      if (!text) return
      clipboardWriteText(text)
    }

    const imgError = () => {
      setMusicInfo({ pic: null })
    }

    const hidePlaybackNotice = () => {
      playbackNotice.value = ''
    }

    const getCurrentMusicInfo = () => {
      const currentMusicInfo = playMusicInfo.musicInfo
      if (!currentMusicInfo) return null
      return 'progress' in currentMusicInfo ? currentMusicInfo.metadata.musicInfo : currentMusicInfo
    }

    const handleTrashPrivateFmMusic = async() => {
      if (isTrashingPrivateFm.value) return
      const currentMusicInfo = getCurrentMusicInfo()
      if (!currentMusicInfo) return

      isTrashingPrivateFm.value = true
      try {
        await trashNeteasePrivateFmMusic(currentMusicInfo)
        await playNext({ automatic: true, reason: 'dislike', startReason: 'auto' })
      } catch (err) {
        console.warn('Trash private FM music failed:', err)
      } finally {
        isTrashingPrivateFm.value = false
      }
    }

    const isQueueShown = computed(() => props.detail ? props.showQueue : isShowPlayQueue.value)
    const toggleQueue = isShow => {
      if (props.detail) emit('update:showQueue', isShow)
      else setShowPlayQueue(isShow)
    }
    watch(isPrivateFmMode, isFmMode => {
      if (isFmMode) toggleQueue(false)
    })

    return {
      musicInfo,
      currentPlaybackQuality,
      playMusicInfo,
      maxPlayTimeStr,
      handleCopy,
      imgError,
      status,
      playbackNotice,
      hidePlaybackNotice,
      showPlayerDetail,
      locatePlaying,
      isShowPlayerDetail,
      isQueueShown,
      toggleQueue,
      isPrivateFmMode,
      isTrashingPrivateFm,
      handleTrashPrivateFmMusic,
      playBarStyle,
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.player {
  position: relative;
  height: var(--play-bar-height);
  box-sizing: border-box;
  display: grid;
  // The play button is in the middle of the window as long as the buttons on the right have room; if not, it moves to the left.
  grid-template: minmax(0, 1fr) / minmax(0, 1fr) auto minmax(min-content, 1fr);
  align-items: center;
  gap: 14px;
  padding: var(--play-bar-padding-y) 14px var(--play-bar-padding-y) 12px;
  border-top: 1px solid var(--color-line);
  background-color: var(--color-sheet-background);
  // The seek thumb and the notice stand out of the bar.
  contain: layout style;
}
// A layer of its own: with each song, and with each button under the pointer, the background picture would be
// decoded and drawn again together with the bar. Not in a window that is not transparent: there text is smoothed
// with colours, which works on the background only.
:global(.transparent) .player {
  will-change: transform;
}

.trackSection {
  container: track-section / inline-size;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12px;
}
.detail .trackSection {
  padding-left: 12px;
}

.trackActions {
  flex: none;
  display: flex;
  align-items: center;
  gap: 2px;
}

.picContent {
  flex: none;
  position: relative;
  width: var(--play-bar-artwork-size);
  height: var(--play-bar-artwork-size);
  padding: 0;
  border: none;
  border-radius: 50%;
  overflow: hidden;
  background-color: var(--color-fill-strong);
  cursor: pointer;

  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }
}

.emptyPic,
.picHint {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;

  :global(.svg-icon) {
    width: 24px;
    height: 24px;
  }
}
.emptyPic {
  color: var(--color-font-label);
}
.picHint {
  position: absolute;
  top: 0;
  left: 0;
  color: #fff;
  background-color: rgba(0, 0, 0, .42);
  opacity: 0;
  transition: opacity @transition-fast;

  :global(.svg-icon) {
    transform: rotate(180deg);
  }
  .picContent:hover &,
  .picContent:focus-visible & {
    opacity: 1;
  }
}

.infoContent {
  min-width: 0;
}

.titleRow {
  display: flex;
  align-items: center;
  gap: 2px;
  width: 100%;
  min-width: 0;
}

.title {
  flex: 0 1 auto;
  min-width: 0;
  font-size: 14.5px;
  font-weight: 600;
  line-height: 1.35;
  .mixin-ellipsis-1();
  cursor: default;
}

.quality {
  flex: none;
  font-size: .8em;
  opacity: .75;
}

.favoriteControls {
  align-self: center;
  gap: 0;
  // The hit area must not push the two lines of text apart.
  margin: -4px 0;
}

// The quality label sits before the singer name, on the line under the title.
.singerRow {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-width: 0;
  margin-top: 2px;
}

.singer {
  flex: 0 1 auto;
  min-width: 0;
  font-size: 12.5px;
  line-height: 1.35;
  color: var(--color-font-label);
  .mixin-ellipsis-1();
  cursor: default;
}

.time,
.middleProgress {
  color: var(--color-font-label);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.time {
  padding-left: 6px;
}
.timeNarrow {
  display: none;
}

.rightSection {
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 3px;
}

.middleProgress {
  flex: 0 1 340px;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  padding-right: 8px;
}

.noticeArea {
  position: absolute;
  left: 12px;
  bottom: 100%;
  max-width: calc(100% - 24px);
}
.notice {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  padding: 4px 4px 4px 12px;
  border-radius: @radius-control;
  color: var(--color-font);
  background-color: var(--color-raised-background);
  box-shadow: var(--shadow-pop);
  font-size: 13px;
  line-height: 1.4;

  > :global(.svg-icon) {
    flex: none;
    width: 18px;
    height: 18px;
    color: var(--color-accent-font);
  }
  > span {
    min-width: 0;
    .mixin-ellipsis-1();
  }
}

// In a narrow window the line moves to the edge of the bar, and the time next to the buttons.
@container player-region (max-width: 84rem) {
  .timeNarrow {
    display: inline;
  }
  .middleProgress {
    flex: none;
    gap: 0;
    padding: 0;

    > span {
      display: none;
    }
  }
}

@container player-region (max-width: 59rem) {
  .player {
    gap: 8px;
  }
  .rightSection {
    gap: 0;

    :global(.icon-btn) {
      width: 30px;
    }
  }
}

// Too narrow for the play button to stay in the middle of the window
@container player-region (max-width: 51rem) {
  .player {
    grid-template-columns: minmax(0, 1fr) auto auto;
  }
  .detail .trackSection {
    padding-left: 0;
  }
  .trackActions {
    gap: 0;

    > :global(.icon-btn) {
      width: 30px;
    }
  }
}

// Room for the buttons only. The page itself shows the title as well.
@container track-section (max-width: 8.5rem) {
  .detail .infoContent {
    display: none;
  }
}

</style>
