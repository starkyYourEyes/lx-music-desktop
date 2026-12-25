<template>
  <div :class="$style.controlBtn">
    <button
      v-if="showFavorite"
      type="button"
      class="icon-btn"
      :class="$style.favoriteBtn"
      :aria-label="$t(isCollected ? 'list__unfavorite' : 'list__favorite')"
      :aria-pressed="isCollected"
      :disabled="!playMusicInfo.musicInfo"
      @click="toggleCollect"
    >
      <svg-icon :name="isCollected ? 'ui-heart-fill' : 'ui-heart'" />
    </button>
    <button
      v-if="showQQDailyRecommendDislike"
      type="button"
      class="icon-btn"
      :class="$style.favoriteBtn"
      :aria-label="$t('player__private_fm_trash')"
      :disabled="isQQDailyRecommendDislikePending"
      @click="handleQQDailyRecommendDislike"
    >
      <svg-icon name="ui-heart-off" />
    </button>
    <button v-if="showAddTo" type="button" class="icon-btn" :aria-label="$t('player__add_music_to')" @click="addMusicTo">
      <svg-icon name="ui-add" />
    </button>
    <button
      v-if="showLyric && desktopLyricAllowed"
      type="button"
      class="icon-btn"
      :class="$style.lyricBtn"
      :aria-label="toggleDesktopLyricBtnTitle"
      :aria-pressed="appSetting['desktopLyric.enable']"
      @click="toggleDesktopLyric"
      @contextmenu="toggleLockDesktopLyric"
    >
      {{ $t('player__desktop_lyric') }}
    </button>
    <common-volume-control v-if="showVolume" />
    <common-private-fm-mode-btn v-if="showPlayMode && isPrivateFmMode" />
    <common-toggle-play-mode-btn v-else-if="showPlayMode" />
    <common-list-add-modal v-if="showAddTo" v-model:show="isShowAddMusicTo" :music-info="playMusicInfo.musicInfo" />
  </div>
</template>

<script>
import { isFeatureEnabled } from '@common/performance/featurePolicy'
import { computed, onBeforeUnmount, onMounted, ref, watch } from '@common/utils/vueTools'
import useToggleDesktopLyric from '@renderer/utils/compositions/useToggleDesktopLyric'
import { musicInfo, playMusicInfo } from '@renderer/store/player/state'
import { appSetting } from '@renderer/store/setting'
import { loveList } from '@renderer/store/list/state'
import { addListMusics, checkListExistMusic, removeListMusics } from '@renderer/store/list/action'
import { LIST_IDS } from '@common/constants'
import { isPrivateFmMode } from '@renderer/store/privateFm/state'
import { getQQMusicAccountKey } from '@renderer/store/qqMusic'
import {
  dislikeQQDailyRecommendMusic,
  getQQDailyRecommendFeedbackSnapshot,
} from '@renderer/store/qqDailyRecommend/action'

export default {
  props: {
    showFavorite: {
      type: Boolean,
      default: false,
    },
    showAddTo: {
      type: Boolean,
      default: true,
    },
    showLyric: {
      type: Boolean,
      default: true,
    },
    showVolume: {
      type: Boolean,
      default: true,
    },
    showPlayMode: {
      type: Boolean,
      default: true,
    },
  },
  setup(props) {
    const isShowAddMusicTo = ref(false)
    const isCollected = ref(false)
    const {
      toggleDesktopLyricBtnTitle,
      toggleDesktopLyric,
      toggleLockDesktopLyric,
    } = useToggleDesktopLyric()

    const getCurrentMusicInfo = () => {
      const currentMusicInfo = playMusicInfo.musicInfo
      if (!currentMusicInfo) return null
      return 'progress' in currentMusicInfo ? currentMusicInfo.metadata.musicInfo : currentMusicInfo
    }

    const pendingDislikeKeys = new Set()
    const pendingDislikeRevision = ref(0)

    const getQQDailyRecommendSnapshot = () => {
      const currentMusicInfo = getCurrentMusicInfo()
      if (!currentMusicInfo) return null
      return getQQDailyRecommendFeedbackSnapshot(
        currentMusicInfo,
        getQQMusicAccountKey(),
      )
    }

    const getSnapshotKey = snapshot => {
      return `${snapshot.accountKey}:${snapshot.generation}:${snapshot.musicId}`
    }

    const showQQDailyRecommendDislike = computed(() => {
      return props.showFavorite && getQQDailyRecommendSnapshot() != null
    })

    const isQQDailyRecommendDislikePending = computed(() => {
      const pendingRevision = pendingDislikeRevision.value
      const snapshot = getQQDailyRecommendSnapshot()
      return snapshot
        ? pendingRevision >= 0 && pendingDislikeKeys.has(getSnapshotKey(snapshot))
        : false
    })

    const handleQQDailyRecommendDislike = async() => {
      const currentMusicInfo = getCurrentMusicInfo()
      const snapshot = getQQDailyRecommendSnapshot()
      if (!currentMusicInfo || currentMusicInfo.source != 'tx' || !snapshot) return
      const key = getSnapshotKey(snapshot)
      if (pendingDislikeKeys.has(key)) return
      pendingDislikeKeys.add(key)
      pendingDislikeRevision.value++
      try {
        await dislikeQQDailyRecommendMusic(currentMusicInfo, snapshot)
      } catch {
        console.warn('QQ Music Daily 30 feedback failed')
      } finally {
        pendingDislikeKeys.delete(key)
        pendingDislikeRevision.value++
      }
    }

    let updateCollectToken = 0
    const updateCollectStatus = async() => {
      if (!props.showFavorite) return
      const currentMusicInfo = getCurrentMusicInfo()
      const token = ++updateCollectToken
      if (!currentMusicInfo) {
        isCollected.value = false
        return
      }
      const isExist = await checkListExistMusic(loveList.id, currentMusicInfo.id).catch(() => false)
      if (token != updateCollectToken || getCurrentMusicInfo()?.id != currentMusicInfo.id) return
      isCollected.value = isExist
    }

    const toggleCollect = async() => {
      if (!props.showFavorite) return
      const currentMusicInfo = getCurrentMusicInfo()
      if (!currentMusicInfo) return

      const previousStatus = isCollected.value
      isCollected.value = !previousStatus
      try {
        if (previousStatus) {
          if (playMusicInfo.listId == LIST_IDS.LOVE && playMusicInfo.musicInfo?.id == currentMusicInfo.id) {
            playMusicInfo.isTempPlay = true
          }
          await removeListMusics({ listId: loveList.id, ids: [currentMusicInfo.id] })
        } else {
          await addListMusics(loveList.id, [currentMusicInfo])
        }
      } catch (err) {
        isCollected.value = previousStatus
        console.warn('Toggle love music failed:', err)
      }
    }

    const addMusicTo = () => {
      if (!musicInfo.id) return
      isShowAddMusicTo.value = true
    }

    const handleListUpdate = (ids) => {
      if (!props.showFavorite) return
      if (!ids.includes(loveList.id)) return
      void updateCollectStatus()
    }

    watch(() => playMusicInfo.musicInfo, () => {
      void updateCollectStatus()
    })

    onMounted(() => {
      void updateCollectStatus()
      window.app_event.on('myListUpdate', handleListUpdate)
    })

    onBeforeUnmount(() => {
      window.app_event.off('myListUpdate', handleListUpdate)
    })

    return {
      appSetting,
      desktopLyricAllowed: computed(() => isFeatureEnabled(appSetting, 'desktopLyric')),
      isShowAddMusicTo,
      isCollected,
      toggleDesktopLyricBtnTitle,
      toggleDesktopLyric,
      toggleLockDesktopLyric,
      addMusicTo,
      toggleCollect,
      showQQDailyRecommendDislike,
      isQQDailyRecommendDislikePending,
      handleQQDailyRecommendDislike,
      playMusicInfo,
      isPrivateFmMode,
    }
  },
}
</script>

<style lang="less" module>
.controlBtn {
  flex: none;
  display: flex;
  align-items: center;
  gap: 3px;
}

// The heart matches the song title it follows, and is still easy to hit.
.favoriteBtn {
  width: 28px;
  height: 28px;
}

.lyricBtn {
  font-size: 15px;
  font-weight: 600;
  line-height: 1;
}
</style>
