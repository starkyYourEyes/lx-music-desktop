<template>
  <div :class="$style.list" :style="playlistProfileStyle">
    <div ref="dom_listContent" :class="$style.content">
      <base-virtualized-list
        ref="listRef" :list="displayList" key-name="id"
        :item-height="listItemHeight" container-class="scroll" content-class="list"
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
            :created-time="createdTime"
            :description="listProfile.description || ''"
            :can-edit-profile="canEditProfile"
            :filter-text="filterText"
            :platform-provider-label="platformProviderLabel"
            :platform-failure="platformPlaylistFailure"
            @edit="isShowProfileEditModal = true"
            @play-all="handlePlayAll"
            @shuffle-play="handleShufflePlay"
            @retry-platform="handleRetryPlatformPlaylist"
            @update:filter-text="handleFilterTextChange"
          />
          <div class="thead">
            <table>
              <thead>
                <tr>
                  <th class="num" style="width: 5%;">#</th>
                  <th class="nobreak"><span :style="{ marginLeft: `${artworkSize + 10}px` }">{{ $t('music_title') }}</span></th>
                  <th class="nobreak" :style="{ width: actionButtonsVisible ? '22%' : '28%' }">{{ $t('music_album') }}</th>
                  <th class="nobreak" :style="{ width: actionButtonsVisible ? '9%' : '10%' }">{{ $t('music_time') }}</th>
                  <th v-if="actionButtonsVisible" class="nobreak" style="width: 16%;">{{ $t('action') }}</th>
                </tr>
              </thead>
            </table>
          </div>
        </template>
        <template #default="{ item, index }">
          <div
            class="list-item"
            :class="[
              $style.trackRow,
              { [$style.active]: playerInfo.isPlayList && playerInfo.playIndex === getOriginalIndex(index) },
              { [$style.locatingCurrent]: locatingCurrentIndex === getOriginalIndex(index) },
              { selected: selectedIndex == getOriginalIndex(index) || rightClickSelectedIndex == getOriginalIndex(index) },
              { active: isItemSelected(item) },
              { disabled: !canStartPlayback(item.source) },
            ]"
            @click="handleListItemClick($event, getOriginalIndex(index))"
            @contextmenu="handleListItemRightClick($event, getOriginalIndex(index))"
          >
            <div class="list-item-cell no-select" :class="$style.num" style="flex: 0 0 5%;">
              <transition name="play-active">
                <div v-if="playerInfo.isPlayList && playerInfo.playIndex === getOriginalIndex(index)" :class="$style.playIcon">
                  <svg-icon name="headphones" :class="$style.headphoneIcon" />
                </div>
                <div v-else class="num">{{ getOriginalIndex(index) + 1 }}</div>
              </transition>
            </div>
            <div class="list-item-cell auto name">
              <material-music-title-cell :music-info="item" :title="item.name" :artist="item.singer" :artwork-size="artworkSize">
                <span v-if="isShowSource" class="no-select badge badge-theme-tertiary">{{ item.source }}</span>
                <span
                  v-if="getMusicQualityBadge(item)"
                  class="no-select badge"
                  :class="`badge-theme-${getMusicQualityBadge(item).variant}`"
                >{{ $t(getMusicQualityBadge(item).key) }}</span>
              </material-music-title-cell>
            </div>
            <div class="list-item-cell" :style="{ flex: `0 0 ${actionButtonsVisible ? 22 : 28}%` }"><span class="select" :aria-label="item.meta.albumName">{{ item.meta.albumName }}</span></div>
            <div class="list-item-cell" :style="{ flex: `0 0 ${actionButtonsVisible ? 9 : 10}%` }"><span class="no-select" :class="$style.durationText">{{ item.interval || '--/--' }}</span></div>
            <div v-if="actionButtonsVisible" class="list-item-cell" style="flex: 0 0 16%; padding-left: 0; padding-right: 0;">
              <material-list-buttons :index="getOriginalIndex(index)" :download-btn="canOpenPrimaryDownload(item.source)" @btn-click="handleListBtnClick" />
            </div>
            <div v-else :class="$style.hoverActions" @click.stop @contextmenu.capture.stop>
              <button
                type="button"
                :class="$style.hoverActionBtn"
                :disabled="!canStartPlayback(item.source)"
                :aria-label="$t('list__play')"
                :title="$t('list__play')"
                @click="handleListBtnClick({ action: 'play', index: getOriginalIndex(index) })"
              >
                <svg viewBox="0 0 287.386 287.386" aria-hidden="true">
                  <use xlink:href="#icon-testPlay" />
                </svg>
              </button>
              <button
                type="button"
                :class="$style.hoverActionBtn"
                :aria-label="$t('list__add_to')"
                :title="$t('list__add_to')"
                @click="handleListBtnClick({ action: 'listAdd', index: getOriginalIndex(index) })"
              >
                <svg viewBox="0 0 42 42" aria-hidden="true">
                  <use xlink:href="#icon-addTo" />
                </svg>
              </button>
              <button
                v-if="canOpenPrimaryDownload(item.source) && isDownloadEnabled"
                type="button"
                :class="$style.hoverActionBtn"
                :aria-label="$t('list__download')"
                :title="$t('list__download')"
                @click="handleListBtnClick({ action: 'download', index: getOriginalIndex(index) })"
              >
                <svg viewBox="0 0 475.078 475.077" aria-hidden="true">
                  <use xlink:href="#icon-download" />
                </svg>
              </button>
            </div>
          </div>
        </template>
        <template #footer>
          <div v-if="!list.length" :class="$style.noItem">
            <template v-if="platformPlaylistFailure">
              <p>{{ $t('platform_playlist__songs_unavailable') }}</p>
              <p :class="$style.platformFailureDetail">{{ $t('platform_playlist__failure_detail', { name: platformPlaylistFailure.name, message: platformPlaylistFailure.message, id: platformPlaylistFailure.sourceListId }) }}</p>
            </template>
            <p v-else v-text="$t('no_item')" />
          </div>
          <div v-else-if="!displayList.length" :class="$style.noItem">
            <p>{{ $t('list_profile__filter_empty') }}</p>
            <button type="button" :class="$style.clearFilterBtn" @click="handleFilterTextChange('')">
              {{ $t('list_profile__clear_filter') }}
            </button>
          </div>
        </template>
      </base-virtualized-list>
    </div>
    <transition name="play-active">
      <div v-if="selectedList.length > 1" :class="$style.batchBar" role="toolbar">
        <span :class="$style.batchCount">{{ $t('list_profile__selected_count', { count: selectedList.length }) }}</span>
        <div :class="$style.batchActions">
          <button type="button" :class="$style.batchBtn" @click="handleBatchPlayLater">{{ $t('list__play_later') }}</button>
          <button type="button" :class="$style.batchBtn" @click="handleBatchAddTo">{{ $t('list__add_to') }}</button>
          <button v-if="!isReadOnlyList" type="button" :class="$style.batchBtn" @click="handleBatchMoveTo">{{ $t('list__move_to') }}</button>
          <button v-if="isDownloadEnabled && !isWebDAVList" type="button" :class="$style.batchBtn" @click="handleBatchDownload">{{ $t('list__download') }}</button>
          <button v-if="canRemoveTracks" type="button" :class="[$style.batchBtn, $style.batchDangerBtn]" @click="handleBatchRemove">{{ $t('list__remove') }}</button>
          <button type="button" :class="$style.batchClearBtn" @click="removeAllSelect">{{ $t('list_profile__clear_selection') }}</button>
        </div>
      </div>
    </transition>
    <transition name="play-active">
      <button
        v-if="showLocateCurrentBtn"
        type="button"
        :class="$style.locateCurrentBtn"
        :aria-label="$t('list__locate_current')"
        :title="$t('list__locate_current')"
        @click="handleLocateCurrent"
      >
        <svg version="1.1" xmlns="http://www.w3.org/2000/svg" xlink="http://www.w3.org/1999/xlink" viewBox="0 0 24 24" space="preserve">
          <use xlink:href="#icon-fm-focus" />
        </svg>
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
      @submit="handleProfileSubmit"
    />
    <base-menu v-model="isShowItemMenu" :menus="menus" :xy="menuLocation" item-name="name" @menu-click="handleMenuClick" />
  </div>
</template>

<script>
import { getMusicQualityBadge } from '@renderer/components/material/musicQualityBadge'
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
} from './utils'
import { appSetting, setTogglePlayMode } from '@renderer/store/setting'
import { userLists, loveList } from '@renderer/store/list/state'
import { updateUserList } from '@renderer/store/list/action'
import { getListUpdateInfo, setUserListProfile } from '@renderer/utils/data'
import { playList } from '@renderer/core/player'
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

    const playlistProfileStyle = computed(() => {
      const scale = Math.min(140, Math.max(60, Number(appSetting['list.playlistProfileScale']) || 85)) / 100
      return {
        '--playlist-profile-cover-size': `${Math.round(178 * scale)}px`,
        '--playlist-profile-gap': `${Math.round(38 * scale)}px`,
        '--playlist-profile-padding-y': `${Math.round(22 * scale)}px`,
        '--playlist-profile-padding-x': `${Math.round(28 * scale)}px`,
        '--playlist-profile-title-size': `${Number((24 * scale).toFixed(2))}px`,
        '--playlist-profile-meta-size': `${Number((13 * scale).toFixed(2))}px`,
        '--playlist-profile-desc-size': `${Number((14 * scale).toFixed(2))}px`,
        '--playlist-profile-edit-size': `${Math.round(34 * scale)}px`,
        '--playlist-profile-edit-icon-size': `${Math.round(21 * scale)}px`,
        '--playlist-profile-title-gap': `${Math.round(12 * scale)}px`,
        '--playlist-profile-meta-margin': `${Math.round(18 * scale)}px`,
        '--playlist-profile-desc-margin': `${Math.round(12 * scale)}px`,
        '--playlist-profile-button-gap': `${Math.round(7 * scale)}px`,
        '--playlist-profile-button-padding-y': `${Math.round(9 * scale)}px`,
        '--playlist-profile-button-padding-x': `${Math.round(16 * scale)}px`,
      }
    })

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
    } = useList({ listRef, list })

    const isItemSelected = (item) => {
      if (selectedIdSet?.value) return selectedIdSet.value.has(item.id)
      return selectedList.value.includes(item)
    }

    const {
      handlePlayMusic,
      handlePlayMusicLater,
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

    const handleListItemClick = (event, index) => {
      if (index < 0 || rightClickSelectedIndex.value > -1) return
      handleSelectData(index)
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
      if (!event.target.classList.contains('select')) return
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
    const handleListBtnClick = ({ action, index }) => {
      if (index < 0) return
      switch (action) {
        case 'download':
          handleShowDownloadModal(index, true)
          break
        case 'play':
          handlePlayMusic(index, true)
          break
        case 'search':
          handleSearch(index)
          break
        case 'listAdd':
          handleShowMusicAddModal(index, true)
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
    const handlePlayAll = () => {
      if (!list.value.length) return
      playList(props.listId, 0)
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
      handleListBtnClick,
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
      getMusicQualityBadge,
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
      playlistProfileStyle,

      isShowMusicToggleModal,
      selectedToggleMusicInfo,
      toggleSource,

      listInfo,
      listTitle,
      listProfile,
      listCover,
      createdTime,
      canEditProfile,
      isShowProfileEditModal,
      handlePlayAll,
      handleShufflePlay,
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
  display: flex;
  flex-flow: column nowrap;
  position: relative;

  :global(.list-item) {
    &.active {
      color: var(--color-button-font);
    }

    :global(.badge) {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex: none;
      height: 1.55em;
      line-height: 1;
      padding: .1em .35em 0;
      box-sizing: border-box;
      vertical-align: middle;
      opacity: .95;
      font-weight: 500;
      background-color: var(--color-surface-background, rgba(255, 255, 255, .65));
    }
  }
}

.trackRow {
  position: relative;

  &:hover,
  &:focus-within {
    .hoverActions {
      opacity: 1;
      pointer-events: auto;
    }

    .durationText {
      opacity: 0;
    }
  }
}

.durationText {
  transition: opacity .16s ease;
}

.hoverActions {
  position: absolute;
  right: 10px;
  top: 50%;
  transform: translateY(-50%);
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px 4px;
  border-radius: 8px;
  background-color: var(--color-surface-background-hover, var(--color-button-background));
  box-shadow: var(--shadow-soft, 0 4px 12px rgba(0, 0, 0, .08));
  opacity: 0;
  pointer-events: none;
  transition: opacity .16s ease;
  z-index: 1;
}

.hoverActionBtn {
  width: 28px;
  height: 28px;
  padding: 6px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--color-button-font);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color .16s ease, color .16s ease;

  svg {
    width: 100%;
    height: 100%;
    display: block;
  }

  &:not([disabled]):hover {
    background-color: var(--color-button-background-hover);
    color: var(--color-primary);
  }

  &:not([disabled]):active {
    background-color: var(--color-button-background-active);
  }

  &[disabled] {
    opacity: .38;
    cursor: default;
  }
}

.num {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
}

.playIcon {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;

  color: var(--color-button-font);
  opacity: .7;
}

.headphoneIcon {
  width: 1.25em;
  height: 1.25em;
  vertical-align: 0;
}

.content {
  width: 100%;
  min-height: 0;
  font-size: 14px;
  display: flex;
  flex-flow: column nowrap;
  flex: auto;
}

.batchBar {
  position: absolute;
  left: 50%;
  bottom: 20px;
  transform: translateX(-50%);
  z-index: 4;
  max-width: calc(100% - 40px);
  padding: 8px 14px;
  border-radius: 999px;
  display: flex;
  align-items: center;
  gap: 12px;
  background-color: var(--color-surface-background-hover, rgba(255, 255, 255, .94));
  backdrop-filter: blur(14px);
  box-shadow: 0 12px 32px rgba(0, 0, 0, .18), inset 0 0 0 1px var(--color-glass-border, rgba(128, 128, 128, .18));
}

.batchCount {
  flex: none;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--color-primary-font);
  white-space: nowrap;
}

.batchActions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.batchBtn,
.batchClearBtn {
  border: none;
  border-radius: 999px;
  padding: 5px 11px;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color .16s ease, color .16s ease;
}

.batchBtn {
  color: var(--color-button-font);
  background-color: var(--color-button-background);

  &:hover {
    background-color: var(--color-button-background-hover);
  }
}

.batchDangerBtn {
  color: #d9534f;

  &:hover {
    background-color: rgba(217, 83, 79, .14);
  }
}

.batchClearBtn {
  color: var(--color-font-label);
  background: transparent;

  &:hover {
    color: var(--color-font);
    background-color: rgba(128, 128, 128, .14);
  }
}

.locatingCurrent {
  background-color: var(--color-secondary-bg-for-transparent, var(--color-primary-background-hover)) !important;
  animation: locate-current-pulse 1.6s ease both;
}

.locateCurrentBtn {
  position: absolute;
  right: 26px;
  bottom: 24px;
  z-index: 2;
  width: 42px;
  height: 42px;
  border: none;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--color-button-font);
  background-color: var(--color-button-background);
  box-shadow: 0 10px 26px rgba(0, 0, 0, .18), inset 0 0 0 1px rgba(255, 255, 255, .12);
  cursor: pointer;
  transition: transform .2s ease, background-color .2s ease, box-shadow .2s ease;

  svg {
    width: 22px;
    height: 22px;
    opacity: .9;
  }

  &:hover {
    transform: translateY(-1px);
    background-color: var(--color-button-background-hover);
    box-shadow: 0 12px 30px rgba(0, 0, 0, .22), inset 0 0 0 1px rgba(255, 255, 255, .16);
  }

  &:active {
    transform: translateY(0);
    background-color: var(--color-button-background-active);
  }
}

.noItem .platformFailureDetail {
  max-width: 100%;
  box-sizing: border-box;
  padding: 0 20px;
  white-space: pre-line;
  overflow-wrap: anywhere;
  font-size: 14px;
  line-height: 1.5;
}

.noItem {
  position: relative;
  min-height: 220px;
  display: flex;
  flex-flow: column nowrap;
  justify-content: center;
  align-items: center;
  gap: 12px;

  p {
    font-size: 20px;
    color: var(--color-font-label);
  }
}

.clearFilterBtn {
  border: none;
  border-radius: 999px;
  padding: 7px 16px;
  font-size: 13px;
  cursor: pointer;
  color: var(--color-button-font);
  background-color: var(--color-button-background);
  transition: background-color .2s ease;

  &:hover {
    background-color: var(--color-button-background-hover);
  }
}

@keyframes locate-current-pulse {
  0%, 100% {
    box-shadow: inset 0 0 0 1px transparent;
  }
  28% {
    box-shadow: inset 0 0 0 1px var(--color-primary-light-100-alpha-700), 0 0 18px var(--color-primary-alpha-600);
  }
}
</style>
