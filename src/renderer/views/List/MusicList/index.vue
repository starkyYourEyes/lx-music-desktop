<template>
  <div :class="$style.list">
    <div ref="dom_listContent" class="song-list" :class="[$style.content, { 'with-actions': actionButtonsVisible }]" :style="{ '--song-actions': rowActions.length }">
      <base-virtualized-list
        ref="listRef" :list="displayList" key-name="id"
        :item-height="listItemHeight" container-class="scroll" body-class="song-sheet" content-class="list"
        @scroll="handleListScroll" @contextmenu.capture="handleListRightClick"
      >
        <template #header>
          <playlist-profile-header
            v-if="listInfo"
            ref="profileHeaderRef"
            :title="listTitle"
            :cover-url="listCover"
            :song-count="list.length"
            :matched-count="displayList.length"
            :duration="totalDuration"
            :created-time="createdTime"
            :description="listProfile.description || ''"
            :can-edit-profile="canEditProfile"
            :play-state="playState"
            :filter-text="filterText"
            :platform-provider-label="platformProviderLabel"
            :platform-failure="platformPlaylistFailure"
            @edit="isShowProfileEditModal = true"
            @play-all="handlePlayAll"
            @shuffle-play="handleShufflePlay"
            @menu="handleShowListMenu"
            @retry-platform="handleRetryPlatformPlaylist"
            @update:filter-text="handleFilterTextChange"
          />
        </template>
        <template #columns>
          <material-song-list-head />
        </template>
        <template #default="{ item, index }">
          <material-song-row
            :music-info="item"
            :number="getOriginalIndex(index) + 1"
            :artwork-size="artworkSize"
            :show-source="isShowSource"
            :playing="playerInfo.isPlayList && playerInfo.playIndex === getOriginalIndex(index)"
            :playable="canStartPlayback(item.source)"
            :downloadable="canOpenPrimaryDownload(item.source)"
            :selected="isItemSelected(item)"
            :menu-open="rightClickSelectedIndex == getOriginalIndex(index)"
            :highlighted="selectedIndex == getOriginalIndex(index)"
            :located="locatingCurrentIndex === getOriginalIndex(index)"
            :actions="rowActions"
            :actions-visible="actionButtonsVisible"
            @click="handleListItemClick($event, getOriginalIndex(index), index)"
            @contextmenu="handleListItemRightClick($event, getOriginalIndex(index))"
            @play="handlePlayMusic(getOriginalIndex(index), true)"
            @action="(action, position) => handleRowAction(action, position, getOriginalIndex(index))"
          />
        </template>
        <template #footer>
          <template v-if="!list.length">
            <common-empty-state
              v-if="platformPlaylistFailure"
              icon="ui-warning"
              :message="$t('platform_playlist__songs_unavailable')"
              :detail="$t('platform_playlist__failure_detail', { name: platformPlaylistFailure.name, message: platformPlaylistFailure.message, id: platformPlaylistFailure.sourceListId })"
            />
            <common-empty-state v-else :message="$t('no_item')" />
          </template>
          <common-empty-state v-else-if="!displayList.length" icon="ui-search" :message="$t('list_profile__filter_empty')">
            <button type="button" class="pill-btn" @click="handleFilterTextChange('')">{{ $t('list_profile__clear_filter') }}</button>
          </common-empty-state>
        </template>
      </base-virtualized-list>
    </div>
    <transition name="play-active">
      <div v-if="selectedList.length > 1" :class="$style.batchBar" role="toolbar">
        <span :class="$style.batchCount">{{ $t('list_profile__selected_count', { count: selectedList.length }) }}</span>
        <button type="button" :class="$style.batchBtn" @click="handleBatchPlayLater"><svg-icon name="ui-play-next" />{{ $t('list__play_later') }}</button>
        <button type="button" :class="$style.batchBtn" @click="handleBatchAddTo"><svg-icon name="ui-add" />{{ $t('list__add_to') }}</button>
        <button v-if="!isReadOnlyList" type="button" :class="$style.batchBtn" @click="handleBatchMoveTo"><svg-icon name="ui-move" />{{ $t('list__move_to') }}</button>
        <button v-if="isDownloadEnabled && !isWebDAVList" type="button" :class="$style.batchBtn" @click="handleBatchDownload"><svg-icon name="ui-download" />{{ $t('list__download') }}</button>
        <button v-if="canRemoveTracks" type="button" :class="$style.batchBtn" @click="handleBatchRemove"><svg-icon name="ui-trash" />{{ $t('list__remove') }}</button>
        <button type="button" class="icon-btn" :aria-label="$t('list_profile__clear_selection')" @click="removeAllSelect"><svg-icon name="ui-close" /></button>
      </div>
    </transition>
    <transition name="play-active">
      <button v-if="showLocateCurrentBtn" type="button" class="locate-btn" :aria-label="$t('list__locate_current')" @click="handleLocateCurrent">
        <svg-icon name="ui-locate" />
      </button>
    </transition>
    <common-list-add-modal
      v-model:show="isShowListAdd" :is-move="isMove" :from-list-id="listId"
      :music-info="selectedAddMusicInfo" :exclude-list-id="excludeListIds" teleport="#view"
    />
    <common-list-add-multiple-modal
      v-model:show="isShowListAddMultiple" :from-list-id="listId"
      :is-move="isMoveMultiple" :music-list="selectedList" :exclude-list-id="excludeListIds" teleport="#view" @confirm="removeAllSelect"
    />
    <common-download-modal v-model:show="isShowDownload" :music-info="selectedDownloadMusicInfo" teleport="#view" :list-id="listId" />
    <common-download-multiple-modal v-model:show="isShowDownloadMultiple" :list="selectedList" teleport="#view" :list-id="listId" @confirm="removeAllSelect" />
    <search-list :list="list" :visible="isShowSearchBar" @action="handleMusicSearchAction" />
    <music-sort-modal v-model:show="isShowMusicSortModal" :music-info="selectedSortMusicInfo" :selected-num="selectedNum" @confirm="sortMusic" />
    <music-toggle-modal v-model:show="isShowMusicToggleModal" :music-info="selectedToggleMusicInfo" @toggle="toggleSource" />
    <list-profile-edit-modal
      v-model:visible="isShowProfileEditModal"
      :list-info="listInfo"
      :profile="listProfile"
      :cover="listCover"
      @submit="handleProfileSubmit"
    />
    <base-menu v-model="isShowItemMenu" :menus="menus" :xy="menuLocation" item-name="name" @menu-click="handleMenuClick" />
  </div>
</template>

<script>
import { clipboardWriteText } from '@common/utils/electron'
import { computed, nextTick, onBeforeUnmount, ref, watch } from '@common/utils/vueTools'
import { canOpenPrimaryDownload, canStartPlayback } from '@renderer/store/utils'
import { artworkSession } from '@renderer/components/common/TrackArtwork/artworkSession'
import PlaylistProfileHeader from './components/PlaylistProfileHeader.vue'
import SearchList from './components/SearchList.vue'
import MusicSortModal from './components/MusicSortModal.vue'
import MusicToggleModal from './components/MusicToggleModal.vue'
import ListProfileEditModal from './components/ListProfileEditModal.vue'
import useListInfo from './useListInfo'
import useList from './useList'
import useMenu from './useMenu'
import usePlay from './usePlay'
import useMusicDownload from './useMusicDownload'
import useMusicAdd from './useMusicAdd'
import useSort from './useSort'
import useMusicActions from './useMusicActions'
import useSearch from './useSearch'
import useListScroll from './useListScroll'
import useMusicToggle from './useMusicToggle'
import {
  buildCoverUrl,
  filterPlaylistTracks,
  parsePlatformPlaylistIdentity,
  sumDuration,
} from './utils'
import { appSetting, setTogglePlayMode } from '@renderer/store/setting'
import { userLists, loveList } from '@renderer/store/list/state'
import { updateUserList } from '@renderer/store/list/action'
import { requestUserListMenu } from '@renderer/store/list/group'
import { isPlay, playInfo, playMusicInfo } from '@renderer/store/player/state'
import { getListUpdateInfo, setUserListProfile } from '@renderer/utils/data'
import { playList, togglePlay } from '@renderer/core/player'
import { LIST_IDS } from '@common/constants'
import {
  getEditableLikedCopyProvider,
  getPlatformPlaylistFailure,
  removeFromPlatformLikedCopy,
  retryPlatformUserPlaylistGroup,
} from '@renderer/store/platformPlaylists/action'

export default {
  name: 'MusicList',
  components: {
    PlaylistProfileHeader,
    SearchList,
    MusicSortModal,
    MusicToggleModal,
    ListProfileEditModal,
  },
  props: {
    listId: {
      type: String,
      required: true,
    },
  },
  emits: ['show-menu'],
  setup(props, { emit }) {
    const actionButtonsVisible = computed(() => appSetting['list.actionButtonsVisible'])
    const isDownloadEnabled = computed(() => !!appSetting['download.enable'])
    const isWebDAVList = computed(() => props.listId == LIST_IDS.WEBDAV)
    const isReadOnlyList = computed(() => isWebDAVList.value || props.listId.startsWith('platform:'))
    const isShowProfileEditModal = ref(false)
    const userListProfiles = ref({})
    // 当前账号的平台"我喜欢"复制可以删歌（平台和本地"我喜欢"一起删），其他写操作仍然禁用
    const likedCopyProvider = computed(() => getEditableLikedCopyProvider?.(props.listId, userListProfiles.value[props.listId]) ?? null)
    const canRemoveTracks = computed(() => !isReadOnlyList.value || !!likedCopyProvider.value)
    const profileHeaderRef = ref(null)
    const filterText = ref('')
    const resolvedFirstCover = ref('')
    const showLocateCurrentBtn = ref(false)
    const locatingCurrentIndex = ref(-1)
    let isLocatingCurrent = false
    let locateCurrentTimer = null
    let hideLocateCurrentTimer = null
    let coverRequestToken = 0
    let isUnmounted = false

    let scrollIndex = null
    let isAnimation = false
    const handleRestoreScroll = (_scrollIndex, _isAnimation) => {
      scrollIndex = _scrollIndex
      isAnimation = _isAnimation
      if (isAnimation) void restoreScroll(scrollIndex, isAnimation)
    }
    const onLoadedList = () => {
      void restoreScroll(scrollIndex, isAnimation)
    }

    const {
      rightClickSelectedIndex,
      selectedIndex,
      dom_listContent,
      listRef,
      list,
      playerInfo,
      setSelectedIndex,
      isShowSource,
      excludeListIds,
    } = useListInfo({ props, onLoadedList })

    const isFiltering = computed(() => filterText.value.trim().length > 0)
    const filteredEntries = computed(() => isFiltering.value ? filterPlaylistTracks(list.value, filterText.value) : [])
    const displayList = computed(() => isFiltering.value ? filteredEntries.value.map(entry => entry.item) : list.value)

    const getOriginalIndex = (displayIndex) => {
      if (!isFiltering.value) return displayIndex
      return filteredEntries.value[displayIndex]?.originalIndex ?? -1
    }

    const handleFilterTextChange = (value) => {
      filterText.value = value
    }

    watch(() => props.listId, () => {
      filterText.value = ''
    })

    const refreshUserListProfiles = () => {
      void getListUpdateInfo().then(info => {
        userListProfiles.value = Object.fromEntries(Object.entries(info).map(([id, item]) => [id, item.profile ?? {}]))
      })
    }
    refreshUserListProfiles()
    window.app_event.on('listProfilesUpdated', refreshUserListProfiles)
    onBeforeUnmount(() => {
      isUnmounted = true
      coverRequestToken++
      window.app_event.off('listProfilesUpdated', refreshUserListProfiles)
    })

    const {
      selectedList,
      selectedIdSet,
      listItemHeight,
      artworkSize,
      handleSelectData,
      removeAllSelect,
    } = useList({ listRef, list: displayList })

    const isItemSelected = (item) => {
      if (selectedIdSet?.value) return selectedIdSet.value.has(item.id)
      return selectedList.value.includes(item)
    }

    const {
      handlePlayMusic,
      handlePlayMusicLater,
      handlePlayMusicNext,
      handleAddToPartyQueue,
      doubleClickPlay,
    } = usePlay({ props, selectedList, list, removeAllSelect })

    const {
      isShowListAdd,
      isMove,
      isShowListAddMultiple,
      isMoveMultiple,
      selectedAddMusicInfo,
      handleShowMusicAddModal,
      handleShowMusicMoveModal,
    } = useMusicAdd({ selectedList, list })

    const {
      isShowDownload,
      isShowDownloadMultiple,
      selectedDownloadMusicInfo,
      handleShowDownloadModal,
    } = useMusicDownload({ selectedList, list })

    const {
      isShowMusicSortModal,
      selectedNum,
      selectedSortMusicInfo,
      handleShowSortModal,
      sortMusic,
    } = useSort({ props, list, selectedList, removeAllSelect })

    const {
      handleShowMusicToggleModal,
      isShowMusicToggleModal,
      selectedToggleMusicInfo,
      toggleSource,
    } = useMusicToggle(props, list)

    const {
      handleSearch,
      handleOpenMusicDetail,
      handleCopyName,
      handleDislikeMusic,
      handleRemoveMusic,
    } = useMusicActions({ props, list, removeAllSelect, selectedList, likedCopyProvider, removeFromPlatformLikedCopy })

    const {
      menus,
      menuLocation,
      isShowItemMenu,
      showMenu,
      menuClick,
    } = useMenu({
      props,
      likedCopyProvider,
      canStartPlayback,
      canOpenPrimaryDownload,
      emit,

      handleShowDownloadModal,
      handlePlayMusic,
      handlePlayMusicLater,
      handlePlayMusicNext,
      handleAddToPartyQueue,
      handleShowMusicToggleModal,
      handleSearch,
      handleShowMusicAddModal,
      handleShowMusicMoveModal,
      handleShowSortModal,
      handleOpenMusicDetail,
      handleCopyName,
      handleDislikeMusic,
      handleRemoveMusic,
    })

    const {
      isShowSearchBar,
      searchList,
      handleMusicSearchAction,
    } = useSearch({
      setSelectedIndex,
      handlePlayMusic,
      listRef,
      listItemHeight,
      onFocusFilter: () => {
        if (!profileHeaderRef.value) return false
        profileHeaderRef.value.focusFilter()
        return true
      },
    })

    const {
      saveListPosition,
      scheduleSaveListPosition,
      restoreScroll,
      scrollToListIndex,
    } = useListScroll({ props, listRef, list, listItemHeight, handleRestoreScroll })

    const listInfo = computed(() => {
      if (props.listId == LIST_IDS.LOVE) return loveList
      return userLists.find(l => l.id == props.listId) ?? null
    })
    const canEditProfile = computed(() => !!listInfo.value && props.listId != LIST_IDS.LOVE && !props.listId.startsWith('platform:'))
    const listProfile = computed(() => userListProfiles.value[props.listId] ?? {})
    const listTitle = computed(() => {
      if (!listInfo.value) return ''
      return listInfo.value.id == LIST_IDS.LOVE ? window.i18n.t('sidebar_favorites') : listInfo.value.name
    })
    const platformIdentity = computed(() => parsePlatformPlaylistIdentity(props.listId))
    const platformProviderLabel = computed(() => {
      if (!platformIdentity.value) return ''
      return window.i18n.t(`platform_playlist__provider_${platformIdentity.value.provider}`)
    })

    watch([() => listProfile.value.coverUrl, () => list.value[0]], ([customCover, firstMusic]) => {
      const token = ++coverRequestToken
      resolvedFirstCover.value = ''
      if (customCover || !firstMusic) return
      const peeked = artworkSession?.peek?.(firstMusic)
      if (typeof peeked == 'string') {
        resolvedFirstCover.value = buildCoverUrl(peeked)
        return
      }
      if (peeked === null) return
      void artworkSession?.resolve?.(firstMusic)?.then(url => {
        if (isUnmounted || token !== coverRequestToken) return
        resolvedFirstCover.value = buildCoverUrl(url)
      })
    }, { immediate: true })

    const listCover = computed(() => {
      const customCover = buildCoverUrl(listProfile.value.coverUrl)
      if (customCover) return customCover
      if (resolvedFirstCover.value) return resolvedFirstCover.value
      const firstMusic = list.value[0]
      return buildCoverUrl(firstMusic?.meta?.picUrl)
    })

    const totalDuration = computed(() => sumDuration(list.value))

    const createdTime = computed(() => {
      const time = listProfile.value.createdAt ?? Number(String(props.listId).replace(/^userlist_/, ''))
      if (!Number.isFinite(time) || time <= 0) return ''
      return new Date(time).toLocaleDateString()
    })

    const clearLocateCurrentTimer = () => {
      if (!locateCurrentTimer) return
      clearTimeout(locateCurrentTimer)
      locateCurrentTimer = null
    }
    const clearHideLocateCurrentTimer = () => {
      if (!hideLocateCurrentTimer) return
      clearTimeout(hideLocateCurrentTimer)
      hideLocateCurrentTimer = null
    }
    const restartHideLocateCurrentTimer = () => {
      clearHideLocateCurrentTimer()
      hideLocateCurrentTimer = setTimeout(() => {
        showLocateCurrentBtn.value = false
        hideLocateCurrentTimer = null
      }, 5000)
    }
    const markCurrentMusicLocated = (index = playerInfo.value.playIndex) => {
      locatingCurrentIndex.value = index
      clearLocateCurrentTimer()
      locateCurrentTimer = setTimeout(() => {
        locatingCurrentIndex.value = -1
        locateCurrentTimer = null
      }, 1600)
    }
    const handleListScroll = () => {
      if (scheduleSaveListPosition) scheduleSaveListPosition()
      else saveListPosition()
      if (isLocatingCurrent) return
      if (!playerInfo.value.isPlayList || playerInfo.value.playIndex < 0) return
      showLocateCurrentBtn.value = true
      restartHideLocateCurrentTimer()
    }
    const handleLocateCurrent = async() => {
      if (!playerInfo.value.isPlayList || playerInfo.value.playIndex < 0) return
      const playIndex = playerInfo.value.playIndex
      let targetScrollIndex = playIndex
      if (isFiltering.value) {
        const matchedDisplayIndex = filteredEntries.value.findIndex(entry => entry.originalIndex === playIndex)
        if (matchedDisplayIndex > -1) {
          targetScrollIndex = matchedDisplayIndex
        } else {
          filterText.value = ''
          await nextTick()
        }
      }
      isLocatingCurrent = true
      clearHideLocateCurrentTimer()
      showLocateCurrentBtn.value = false
      scrollToListIndex(targetScrollIndex, true, () => {
        markCurrentMusicLocated(playIndex)
      }).finally(() => {
        isLocatingCurrent = false
        showLocateCurrentBtn.value = false
      })
    }
    watch(playerInfo, info => {
      if (info.isPlayList && info.playIndex > -1) return
      showLocateCurrentBtn.value = false
      locatingCurrentIndex.value = -1
      clearLocateCurrentTimer()
      clearHideLocateCurrentTimer()
    })
    onBeforeUnmount(() => {
      clearLocateCurrentTimer()
      clearHideLocateCurrentTimer()
    })

    const handleListItemClick = (event, index, displayIndex) => {
      if (index < 0 || rightClickSelectedIndex.value > -1) return
      handleSelectData(displayIndex)
      doubleClickPlay(index)
    }
    const handleListItemRightClick = (event, index) => {
      if (index < 0) return
      rightClickSelectedIndex.value = index
      showMenu(event, list.value[index], index)
    }
    const handleMenuClick = (action) => {
      let index = rightClickSelectedIndex.value
      rightClickSelectedIndex.value = -1
      menuClick(action, index)
    }
    const handleListRightClick = (event) => {
      // Copies selected text. Without a selection the row's menu opens as it does beside the text.
      if (!event.target.classList.contains('select') || !window.getSelection().toString()) return
      event.stopImmediatePropagation()
      let classList = dom_listContent.value.classList
      classList.add('copying')
      window.requestAnimationFrame(() => {
        let str = window.getSelection().toString()
        classList.remove('copying')
        str = str.split(/\n\n/).map(s => s.replace(/\n/g, '  ')).join('\n').trim()
        if (!str.length) return
        clipboardWriteText(str)
      })
    }
    const rowActions = computed(() => [
      'favorite',
      'playNext',
      'listAdd',
      ...(isDownloadEnabled.value && !isWebDAVList.value ? ['download'] : []),
      'more',
    ])
    const handleRowAction = (action, position, index) => {
      if (index < 0) return
      switch (action) {
        case 'playNext':
          handlePlayMusicNext(index, true)
          break
        case 'listAdd':
          handleShowMusicAddModal(index, true)
          break
        case 'download':
          handleShowDownloadModal(index, true)
          break
        case 'more':
          handleListItemRightClick(position, index)
          break
      }
    }
    const handleBatchPlayLater = () => {
      if (!selectedList.value.length) return
      handlePlayMusicLater(0, false)
    }
    const handleBatchAddTo = () => {
      if (!selectedList.value.length) return
      handleShowMusicAddModal(0, false)
    }
    const handleBatchMoveTo = () => {
      if (!selectedList.value.length || isReadOnlyList.value) return
      handleShowMusicMoveModal(0, false)
    }
    const handleBatchDownload = () => {
      if (!selectedList.value.length || isWebDAVList.value) return
      handleShowDownloadModal(0, false)
    }
    const handleBatchRemove = () => {
      if (!selectedList.value.length || !canRemoveTracks.value) return
      void handleRemoveMusic(0, false)
    }
    const scrollToTop = () => {
      listRef.value.scrollTo(0, true)
    }
    const playState = computed(() => {
      if (playInfo.playerListId != props.listId || !playMusicInfo.musicInfo) return 'none'
      return isPlay.value ? 'playing' : 'paused'
    })
    const handlePlayAll = () => {
      if (playState.value != 'none') togglePlay()
      else if (list.value.length) playList(props.listId, 0)
    }
    const handleShowListMenu = position => {
      requestUserListMenu(props.listId, position)
    }
    const handleShufflePlay = () => {
      const length = list.value.length
      if (!length) return
      let targetIndex = Math.floor(Math.random() * length)
      if (length > 1 && playerInfo.value.isPlayList && targetIndex === playerInfo.value.playIndex) {
        targetIndex = (targetIndex + 1) % length
      }
      setTogglePlayMode?.('random')
      playList(props.listId, targetIndex)
    }
    const handleRetryPlatformPlaylist = () => {
      if (!platformIdentity.value) return
      void retryPlatformUserPlaylistGroup?.(platformIdentity.value.provider, platformIdentity.value.kind)
    }
    const handleProfileSubmit = async({ name, profile, resolve, reject }) => {
      try {
        if (!listInfo.value || !canEditProfile.value) {
          resolve?.()
          return
        }
        await updateUserList([{ ...listInfo.value, name }])
        await setUserListProfile(props.listId, {
          ...profile,
          createdAt: (listProfile.value.createdAt ?? Number(String(props.listId).replace(/^userlist_/, ''))) || Date.now(),
        })
        refreshUserListProfiles()
        window.app_event.myListUpdate([props.listId])
        resolve?.()
      } catch (err) {
        reject?.(err)
        throw err
      }
    }

    return {
      listItemHeight,
      artworkSize,
      handleListItemClick,
      selectedList,
      isItemSelected,
      handleListItemRightClick,
      removeAllSelect,
      handlePlayMusic,
      rowActions,
      handleRowAction,
      rightClickSelectedIndex,
      selectedIndex,
      dom_listContent,
      listRef,
      profileHeaderRef,
      excludeListIds,

      menus,
      isShowItemMenu,
      menuLocation,
      handleMenuClick,

      handleListRightClick,
      canStartPlayback,
      canOpenPrimaryDownload,
      isDownloadEnabled,
      isWebDAVList,
      isReadOnlyList,
      canRemoveTracks,

      isShowListAdd,
      isMove,
      isShowListAddMultiple,
      isMoveMultiple,
      selectedAddMusicInfo,

      isShowMusicSortModal,
      selectedNum,
      selectedSortMusicInfo,
      sortMusic,

      isShowDownload,
      isShowDownloadMultiple,
      selectedDownloadMusicInfo,

      scrollToTop,

      isShowSearchBar,
      searchList,
      handleMusicSearchAction,

      list,
      displayList,
      filterText,
      getOriginalIndex,
      handleFilterTextChange,
      playerInfo,
      platformPlaylistFailure: computed(() => getPlatformPlaylistFailure(props.listId)),
      platformProviderLabel,
      handleRetryPlatformPlaylist,

      saveListPosition,
      handleListScroll,
      showLocateCurrentBtn,
      locatingCurrentIndex,
      handleLocateCurrent,
      isShowSource,
      handleRestoreScroll,

      actionButtonsVisible,

      isShowMusicToggleModal,
      selectedToggleMusicInfo,
      toggleSource,

      listInfo,
      listTitle,
      listProfile,
      listCover,
      totalDuration,
      createdTime,
      canEditProfile,
      isShowProfileEditModal,
      playState,
      handlePlayAll,
      handleShufflePlay,
      handleShowListMenu,
      handleProfileSubmit,

      handleBatchPlayLater,
      handleBatchAddTo,
      handleBatchMoveTo,
      handleBatchDownload,
      handleBatchRemove,
    }
  },
}
</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.list {
  overflow: hidden;
  height: 100%;
  flex: auto;
  min-width: 0;
  display: flex;
  flex-flow: column nowrap;
  position: relative;
}

.content {
  width: 100%;
  min-height: 0;
  flex: auto;
}

.batchBar {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 16px;
  z-index: 4;
  width: fit-content;
  max-width: calc(100% - 32px);
  margin: 0 auto;
  padding: 6px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
  border-radius: @radius-panel;
  background-color: var(--color-raised-background);
  box-shadow: var(--shadow-pop);
}

.batchCount {
  padding: 0 10px;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.batchBtn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 34px;
  padding: 0 11px 0 9px;
  border: none;
  border-radius: @radius-control;
  font-size: 13px;
  white-space: nowrap;
  color: var(--color-font);
  background-color: transparent;
  cursor: pointer;

  > :global(.svg-icon) {
    width: 18px;
    height: 18px;
  }

  &:hover {
    background-color: var(--color-fill);
  }

  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: -2px;
  }
}
</style>
