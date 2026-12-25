<template>
  <div ref="dom_lists" :class="$style.lists">
    <div :class="$style.listHeader">
      <h2 :class="$style.listsTitle">{{ $t('my_list') }}</h2>
      <button type="button" class="icon-btn" :class="$style.headerBtn" :aria-label="$t('lists__new_list_btn')" @click="handleShowNewList">
        <svg-icon name="ui-plus" />
      </button>
      <button type="button" class="icon-btn" :class="[$style.headerBtn, $style.updateBtn]" :aria-label="$t('list_update_modal__title')" data-leads-away @click="isShowListUpdateModal = true">
        <svg-icon name="ui-sync" />
      </button>
    </div>
    <button
      type="button" :class="[$style.listsItem, $style.favorites, { [$style.active]: listId == loveList.id, [$style.clicked]: rightClickItemId == loveList.id }]"
      :data-list-id="loveList.id" :aria-label="$t('sidebar_favorites')" :aria-current="listId == loveList.id ? 'page' : undefined"
      @click="handleListToggle(loveList.id)" @contextmenu="handleFavoritesRightClick"
    >
      <span :class="$style.listsLabel">
        <span :class="$style.coverBox"><common-cover-image :src="getListCover(loveList)" icon="ui-heart" /></span>
        <span :class="$style.listName">{{ $t('sidebar_favorites') }}</span>
        <material-playing-bars v-if="playingListId == loveList.id" :class="$style.playing" />
      </span>
    </button>
    <div ref="dom_lists_list" class="scroll" :class="[$style.listsContent, { [$style.sortable]: isModDown, [$style.scrollbarHidden]: !appSetting['common.isShowSidebarScrollbar'] }]">
      <ul ref="dom_mine_list" class="my-list-group" :class="$style.groupRoot" data-group="mine">
        <li class="my-list-group-heading">
          <button type="button" :class="$style.groupHeading" :aria-expanded="String(!collapsed.mine)" @click="toggle('mine')">
            <svg-icon name="ui-chevron-down" :class="[$style.groupDisclosure, { [$style.groupCollapsed]: collapsed.mine }]" />
            <span :class="$style.groupName">{{ $t('lists__group_mine') }}</span>
            <span :class="$style.groupCount">{{ groups.mine.count }}</span>
          </button>
        </li>
        <template v-if="!collapsed.mine">
          <li v-for="item in groups.mine.lists" :key="item.id" class="user-list" :class="[$style.listsItem, {[$style.active]: item.id == listId}, {[$style.clicked]: rightClickItemId == item.id}, {[$style.fetching]: fetchingListStatus[item.id]}]" :data-list-id="item.id" :aria-label="item.name" :aria-selected="item.id == listId" @contextmenu="handleListsItemRigthClick($event, item)">
            <span :class="$style.listsLabel" @click="handleListToggle(item.id)">
              <span :class="$style.coverBox"><common-cover-image :src="getListCover(item)" /></span>
              <span :class="$style.listName">{{ item.name }}</span>
              <material-playing-bars v-if="playingListId == item.id" :class="$style.playing" />
            </span>
            <base-input :class="$style.listsInput" type="text" :value="item.name" :placeholder="item.name" @submit="handleSaveListName" @blur="handleSaveListName" />
          </li>
          <transition enter-active-class="animated-fast slideInLeft" leave-active-class="animated-fast fadeOut" @after-leave="isNewListLeave = false" @after-enter="$refs.dom_listsNewInput.focus()">
            <li v-if="isShowNewList" class="new-list-input" :class="[$style.listsItem, $style.listsNew, {[$style.newLeave]: isNewListLeave}]"><base-input ref="dom_listsNewInput" :class="$style.listsInput" type="text" :placeholder="$t('lists__new_list_input')" @keydown.enter="$event.isComposing || $event.repeat || handleCreateList($event)" @blur="handleCreateList" /></li>
          </transition>
        </template>
      </ul>
      <ul ref="dom_external_list" class="my-list-group" :class="$style.groupRoot" data-group="external">
        <li class="my-list-group-heading">
          <button type="button" :class="$style.groupHeading" :aria-expanded="String(!collapsed.external)" @click="toggle('external')">
            <svg-icon name="ui-chevron-down" :class="[$style.groupDisclosure, { [$style.groupCollapsed]: collapsed.external }]" />
            <span :class="$style.groupName">{{ $t('lists__group_external') }}</span>
            <span :class="$style.groupCount">{{ groups.external.count }}</span>
          </button>
        </li>
        <template v-if="!collapsed.external">
          <li v-for="item in groups.external.lists" :key="item.id" class="user-list" :class="[$style.listsItem, {[$style.active]: item.id == listId}, {[$style.clicked]: rightClickItemId == item.id}, {[$style.fetching]: fetchingListStatus[item.id]}]" :data-list-id="item.id" :aria-label="item.name" :aria-selected="item.id == listId" @contextmenu="handleListsItemRigthClick($event, item)">
            <span :class="$style.listsLabel" @click="handleListToggle(item.id)">
              <span :class="$style.coverBox"><common-cover-image :src="getListCover(item)" /></span>
              <span :class="$style.listName">{{ item.name }}</span>
              <material-playing-bars v-if="playingListId == item.id" :class="$style.playing" />
            </span>
            <base-input :class="$style.listsInput" type="text" :value="item.name" :placeholder="item.name" @submit="handleSaveListName" @blur="handleSaveListName" />
          </li>
        </template>
      </ul>
      <template v-for="provider in platformProviders" :key="provider">
      <ul v-if="platformProviderVisible(provider)" class="my-list-group" :class="$style.groupRoot" :data-group="`platform-${provider}`">
        <li class="my-list-group-heading">
          <button type="button" :class="$style.groupHeading" :aria-expanded="String(!platformCollapsed[provider])" @click="togglePlatform(provider)">
            <svg-icon name="ui-chevron-down" :class="[$style.groupDisclosure, { [$style.groupCollapsed]: platformCollapsed[provider] }]" />
            <span :class="$style.groupName" :title="$t(`platform_playlist__import_${provider}`)">{{ $t(`platform_playlist__import_${provider}`) }}</span>
            <span :class="$style.groupCount">{{ platformProviderCount(provider) }}</span>
          </button>
        </li>
        <template v-if="!platformCollapsed[provider]">
          <template v-for="kind in platformKinds" :key="`${provider}-${kind}`">
            <li v-if="platformGroup(provider, kind)?.accountKey" :class="$style.platformSection">
              <button type="button" :class="[$style.groupHeading, $style.platformKindHeading]" :data-platform-kind="`${provider}:${kind}`" :aria-expanded="String(!platformKindCollapsed[`${provider}:${kind}`])" @click="togglePlatformKind(provider, kind)">
                <svg-icon name="ui-chevron-down" :class="[$style.groupDisclosure, { [$style.groupCollapsed]: platformKindCollapsed[`${provider}:${kind}`] }]" />
                <span :class="$style.groupName" :title="$t(`platform_playlist__kind_${kind}`)">{{ $t(`platform_playlist__kind_${kind}`) }}</span>
                <span :class="$style.groupCount" aria-hidden="true">{{ platformGroup(provider, kind)?.lists.length || 0 }}</span>
              </button>
              <div v-if="!platformKindCollapsed[`${provider}:${kind}`] && (platformGroup(provider, kind)?.status != 'ready' || !platformGroup(provider, kind)?.lists.length)" :class="$style.platformStatusRow" role="status">
                <span v-if="platformGroup(provider, kind)?.status == 'loading'" :class="$style.platformStatus" :title="$t('platform_playlist__loading')">{{ $t('platform_playlist__loading') }}</span>
                <span v-else-if="platformGroup(provider, kind)?.status == 'syncing'" :class="$style.platformStatus">{{ $t('platform_playlist__syncing') }}</span>
                <span v-else-if="platformGroup(provider, kind)?.status == 'partial'" :class="$style.platformStatus" :title="platformGroup(provider, kind)?.errorMessage">{{ $t('platform_playlist__partial', { count: platformGroup(provider, kind)?.failures?.length || 0 }) }}</span>
                <span v-else-if="platformGroup(provider, kind)?.status == 'unsupported'" :class="$style.platformStatus" :title="platformGroup(provider, kind)?.errorMessage || $t('platform_playlist__unsupported')">{{ $t('platform_playlist__unsupported_short') }}</span>
                <span v-else-if="platformGroup(provider, kind)?.status == 'error'" :class="$style.platformStatus" :title="platformGroup(provider, kind)?.errorMessage || $t('platform_playlist__error')">{{ $t(platformGroup(provider, kind)?.errorStage == 'songs' ? 'platform_playlist__sync_error' : 'platform_playlist__directory_error') }}</span>
                <span v-else-if="platformGroup(provider, kind)?.status == 'ready'" :class="$style.platformStatus" :title="$t('platform_playlist__empty')">{{ $t('platform_playlist__empty') }}</span>
                <button v-if="['partial', 'error', 'unsupported'].includes(platformGroup(provider, kind)?.status)" type="button" :class="$style.platformRetry" :aria-label="$t(platformGroup(provider, kind)?.status == 'partial' ? 'platform_playlist__retry_failed' : 'platform_playlist__retry')" :title="$t(platformGroup(provider, kind)?.status == 'partial' ? 'platform_playlist__retry_failed' : 'platform_playlist__retry')" @click="retryPlatformGroup(provider, kind)">
                  <svg-icon name="ui-sync" />
                </button>
              </div>
            </li>
            <li v-for="item in platformKindCollapsed[`${provider}:${kind}`] ? [] : platformGroup(provider, kind)?.lists || []" :key="item.id" class="user-list" :class="[$style.listsItem, $style.platformPlaylistItem, {[$style.active]: item.id == listId}, {[$style.clicked]: rightClickItemId == item.id}, {[$style.fetching]: fetchingListStatus[item.id]}]" :data-list-id="item.id" :aria-label="item.name" :aria-selected="item.id == listId" @contextmenu="handleListsItemRigthClick($event, item)">
              <span :class="$style.listsLabel" @click="handleListToggle(item.id)">
                <span :class="$style.coverBox"><common-cover-image :src="getListCover(item)" /></span>
                <span :class="$style.platformListText">
                  <span :class="$style.listName">{{ item.name }}</span>
                  <span v-if="getPlatformPlaylistFailure(item.id) && !getPlatformPlaylistFailure(item.id).hasCache" :class="$style.platformUnavailable">{{ $t('platform_playlist__songs_unavailable') }}</span>
                </span>
                <span
                  v-if="getPlatformPlaylistFailure(item.id)" :class="$style.platformWarning" :data-playlist-sync-error="item.id" role="img" tabindex="0"
                  :title="$t('platform_playlist__failure_detail', { name: item.name, message: getPlatformPlaylistFailure(item.id).message, id: item.sourceListId })"
                  :aria-label="$t('platform_playlist__failure_detail', { name: item.name, message: getPlatformPlaylistFailure(item.id).message, id: item.sourceListId })"
                ><svg-icon name="ui-warning" /></span>
                <material-playing-bars v-if="playingListId == item.id" :class="$style.playing" />
              </span>
            </li>
          </template>
        </template>
      </ul>
      </template>
    </div>
    <base-menu v-model="isShowMenu" :menus="menus" :xy="menuLocation" item-name="name" @menu-click="handleMenuClick" />
    <template v-if="isMounted">
      <DuplicateMusicModal v-model:visible="isShowDuplicateMusicModal" :list-info="duplicateListInfo" />
      <ListSortModal v-model:visible="isShowListSortModal" :list-info="sortListInfo" />
      <ListUpdateModal v-model:visible="isShowListUpdateModal" />
    </template>
  </div>
</template>

<script>
import { openUrl } from '@common/utils/electron'
import { encodePath } from '@common/utils/common'

import musicSdk from '@renderer/utils/musicSdk'
import DuplicateMusicModal from './components/DuplicateMusicModal.vue'
import ListSortModal from './components/ListSortModal.vue'
import ListUpdateModal from './components/ListUpdateModal.vue'

import { loveList, userLists, fetchingListStatus } from '@renderer/store/list/state'
import { removeUserList } from '@renderer/store/list/action'
import { userListMenuRequest } from '@renderer/store/list/group'
import { appSetting } from '@renderer/store/setting'
import { playInfo } from '@renderer/store/player/state'

import { computed, onBeforeUnmount, onMounted, ref, watch } from '@common/utils/vueTools'
import { useRouter } from '@common/utils/vueRouter'
import { LIST_IDS } from '@common/constants'

import { dialog } from '@renderer/plugins/Dialog'

import { getListUpdateInfo, saveListPrevSelectId } from '@renderer/utils/data'
import { getCoverThumbnail } from '@renderer/utils/coverThumbnail'

import { useI18n } from '@renderer/plugins/i18n'


import useShare from './useShare'
import useMenu from './useMenu'
import useListUpdate from './useListUpdate'
import useSort from './useSort'
import useDarg from './useDarg'
import useEditList from './useEditList'
import useListScroll from './useListScroll'
import useDuplicate from './useDuplicate'
import useGroups from './useGroups'
import { useListCovers } from './useListCovers'
import { loadPlatformGroupCollapsed, savePlatformGroupCollapsed } from './groupState'
import { getPlatformPlaylistGroups, getPlatformPlaylistFailure, retryPlatformUserPlaylistGroup } from '@renderer/store/platformPlaylists/action'

const buildCoverUrl = coverUrl => {
  if (!coverUrl) return ''
  if (/^(https?:|file:|data:)/.test(coverUrl)) return coverUrl
  return `file:///${encodePath(coverUrl)}`
}

export default {
  name: 'MyLists',
  components: {
    DuplicateMusicModal,
    ListSortModal,
    ListUpdateModal,
  },
  props: {
    listId: {
      type: String,
      required: true,
    },
  },
  emits: ['show-menu'],
  setup(props, { emit }) {
    const router = useRouter()
    const t = useI18n()

    const dom_lists_list = ref(null)
    const dom_mine_list = ref(null)
    const dom_external_list = ref(null)
    const rightClickItemId = ref(null)
    const playingListId = computed(() => playInfo.playerListId)
    const covers = useListCovers()
    const userListProfiles = ref({})
    const platformGroups = getPlatformPlaylistGroups()
    const platformProviders = ['netease', 'qq_music', 'kugou']
    const platformKinds = ['created', 'collected']
    const savedPlatformCollapsed = loadPlatformGroupCollapsed()
    const platformCollapsed = ref(savedPlatformCollapsed.providers)
    const platformKindCollapsed = ref(savedPlatformCollapsed.kinds)
    const isMounted = ref(false)
    // Aside mounts before #view, the target of the playlist dialogs.
    onMounted(() => { isMounted.value = true })

    const { handleImportList, handleExportList } = useShare()
    const { isShowListUpdateModal, handleUpdateSourceList } = useListUpdate()
    const { isShowListSortModal, sortListInfo, handleSortList } = useSort()
    const { isShowDuplicateMusicModal, duplicateListInfo, handleDuplicateList } = useDuplicate()
    const { handleRename, handleSaveListName, isShowNewList, isNewListLeave, handleCreateList } = useEditList({ dom_lists_list })
    const { scrollToList } = useListScroll({ dom_lists_list })
    const { groups, collapsed, toggle, expand, reveal } = useGroups({
      userLists,
      activeListId: () => props.listId,
      scrollToList,
    })
    const handleShowNewList = () => {
      expand('mine')
      isShowNewList.value = true
    }

    const savePlatformCollapsed = () => {
      savePlatformGroupCollapsed(undefined, { providers: platformCollapsed.value, kinds: platformKindCollapsed.value })
    }
    const togglePlatform = provider => {
      platformCollapsed.value[provider] = !platformCollapsed.value[provider]
      savePlatformCollapsed()
    }
    const togglePlatformKind = (provider, kind) => {
      const key = `${provider}:${kind}`
      platformKindCollapsed.value[key] = !platformKindCollapsed.value[key]
      savePlatformCollapsed()
    }
    const platformGroup = (provider, kind) => platformGroups.value.find(group => group.provider == provider && group.kind == kind)
    const platformProviderCount = provider => platformGroups.value.filter(group => group.provider == provider).reduce((count, group) => count + group.lists.length, 0)
    const platformProviderVisible = provider => platformGroups.value.some(group => group.provider == provider && !!group.accountKey)
    const retryPlatformGroup = (provider, kind) => { void retryPlatformUserPlaylistGroup(provider, kind) }

    const handleOpenSourceDetailPage = async(listInfo) => {
      const { source, sourceListId } = listInfo
      if (!sourceListId) return
      let url
      if (/board__/.test(sourceListId)) {
        const id = sourceListId.replace(/board__/, '')
        url = musicSdk[source].leaderboard.getDetailPageUrl(id)
      } else if (musicSdk[source]?.songList?.getDetailPageUrl) {
        url = await musicSdk[source].songList.getDetailPageUrl(sourceListId)
      }
      if (!url) return
      void openUrl(url)
    }

    const handleRemove = (listInfo) => {
      void dialog.confirm({
        message: t('lists__remove_tip', { name: listInfo.name }),
        confirmButtonText: t('lists__remove_tip_button'),
      }).then(isRemove => {
        if (!isRemove) return
        void removeUserList([listInfo.id])
        if (props.listId == listInfo.id) {
          handleListToggle(LIST_IDS.LOVE)
        }
      })
    }

    const {
      menus,
      menuLocation,
      isShowMenu,
      showMenu,
      menuClick,
    } = useMenu({
      emit,

      handleImportList,
      handleExportList,
      handleUpdateSourceList,
      handleOpenSourceDetailPage,
      handleSortList,
      handleDuplicateList,
      // The name is edited in the sidebar, where the list may be folded away or out of view.
      handleRename: id => { void reveal(id).then(() => { handleRename(id) }) },
      handleRemove,
    })

    const handleListsItemRigthClick = (event, listInfo) => {
      rightClickItemId.value = listInfo.id
      showMenu(event, listInfo)
    }
    const handleFavoritesRightClick = event => {
      handleListsItemRigthClick(event, loveList)
    }
    watch(userListMenuRequest, request => {
      const listInfo = request?.id == loveList.id ? loveList : userLists.find(list => list.id == request?.id)
      if (listInfo) handleListsItemRigthClick({ pageX: request.x, pageY: request.y }, listInfo)
    })

    const handleListToggle = (id) => {
      if (id == props.listId) return
      router.replace({
        path: '/list',
        query: { id },
      }).catch(_ => _)
    }

    const handleMenuClick = (action) => {
      isShowMenu.value = false
      if (!rightClickItemId.value) return
      const listInfo = rightClickItemId.value == loveList.id
        ? loveList
        : userLists.find(item => item.id == rightClickItemId.value)
      rightClickItemId.value = null
      if (!listInfo) return
      menuClick(action, listInfo)
    }

    const { isModDown } = useDarg({
      dom_mine_list,
      dom_external_list,
      handleMenuClick,
      handleSaveListName,
      expand,
      isGroupCollapsed: group => collapsed.value[group],
      getGroupListLength: group => groups.value[group].lists.length,
    })

    const refreshUserListProfiles = () => {
      void getListUpdateInfo().then(info => {
        userListProfiles.value = Object.fromEntries(Object.entries(info).map(([id, item]) => [id, item.profile ?? {}]))
      })
    }

    const getCustomCover = (listInfo) => {
      return userListProfiles.value[listInfo.id]?.coverUrl ?? listInfo.coverUrl ?? listInfo.cover ?? listInfo.meta?.coverUrl ?? listInfo.meta?.cover ?? ''
    }

    const getListCover = (listInfo) => {
      // Track cover publication after each async list read.
      const version = covers.version.value
      void version
      const customCover = getCustomCover(listInfo)
      return getCoverThumbnail(customCover ? buildCoverUrl(customCover) : covers.get(listInfo.id), 'row')
    }

    const preloadListCovers = () => {
      const ids = [loveList.id, ...userLists.map(l => l.id)]
      void covers.preload(ids)
    }

    const handleMyListUpdate = (ids) => {
      if (!ids.some(id => id == loveList.id || userLists.some(l => l.id == id))) return
      refreshUserListProfiles()
      void covers.refresh(ids.filter(id => id == loveList.id || userLists.some(l => l.id == id)))
    }

    watch(() => props.listId, (listId) => {
      handleMenuClick()
      if (listId == LIST_IDS.LOVE || userLists.some(l => l.id == listId)) saveListPrevSelectId(listId)
    }, { immediate: true })

    watch(() => userLists.map(l => l.id).join(','), () => {
      if (!props.listId) return
      if (props.listId == loveList.id || userLists.some(l => l.id == props.listId)) return
      void router.replace({
        path: '/list',
        query: {
          id: loveList.id,
        },
      })
    })

    watch(() => userLists.map(l => l.id), (ids, previousIds = []) => {
      const present = new Set(ids)
      covers.remove(previousIds.filter(id => !present.has(id)))
      preloadListCovers()
    }, { immediate: true })
    refreshUserListProfiles()

    window.app_event.on('myListUpdate', handleMyListUpdate)
    window.app_event.on('listProfilesUpdated', refreshUserListProfiles)
    onBeforeUnmount(() => {
      window.app_event.off('myListUpdate', handleMyListUpdate)
      window.app_event.off('listProfilesUpdated', refreshUserListProfiles)
    })

    return {
      appSetting,
      isMounted,
      rightClickItemId,
      playingListId,
      loveList,
      userLists,
      fetchingListStatus,
      getListCover,
      dom_lists_list,
      dom_mine_list,
      dom_external_list,
      isShowListUpdateModal,
      isShowListSortModal,
      sortListInfo,
      isShowDuplicateMusicModal,
      duplicateListInfo,
      handleSaveListName,
      isShowNewList,
      isNewListLeave,
      handleCreateList,
      handleShowNewList,
      groups,
      collapsed,
      toggle,
      platformGroups,
      getPlatformPlaylistFailure,
      platformProviders,
      platformKinds,
      platformCollapsed,
      platformKindCollapsed,
      togglePlatform,
      togglePlatformKind,
      platformGroup,
      platformProviderCount,
      platformProviderVisible,
      retryPlatformGroup,
      handleListsItemRigthClick,
      handleFavoritesRightClick,
      isShowMenu,
      handleMenuClick,
      menus,
      menuLocation,
      handleListToggle,
      isModDown,
      hideMenu: handleMenuClick,
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

@row-height: calc(44px * var(--sidebar-scale));
@row-padding: calc(8px * var(--sidebar-scale));
@input-height: max(calc(36px * var(--sidebar-scale)), calc(1.5 * var(--sidebar-playlist-font-size)));
.lists {
  flex: 1 0 calc(140px * var(--sidebar-scale));
  width: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-flow: column nowrap;
}
.listHeader {
  flex: none;
  display: flex;
  align-items: center;
}
.listsTitle {
  flex: auto;
  min-width: 0;
  padding: 0 @row-padding;
  color: var(--color-font-label);
  font-size: var(--sidebar-title-font-size);
  font-weight: 400;
  line-height: max(calc(34px * var(--sidebar-scale)), calc(1.4 * var(--sidebar-title-font-size)));
  .mixin-ellipsis-1();
}
.listHeader .headerBtn {
  width: calc(30px * var(--sidebar-scale));
  height: calc(30px * var(--sidebar-scale));
  :global(.svg-icon) {
    width: calc(18px * var(--sidebar-scale));
    height: calc(18px * var(--sidebar-scale));
  }
}
.favorites {
  flex: none;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  padding: 0;
  border: 0;
  color: var(--color-font);
  text-align: left;
  cursor: pointer;
  &:focus-visible { outline: 2px solid var(--color-accent); outline-offset: -2px; }
}
.listsContent {
  position: relative;
  // Keep group updates off the layer shared with the main page and glass background.
  transform: translateZ(0);
  flex: auto;
  min-height: 0;
  overflow: hidden auto;
  // The scrollbar lies in the padding of the sidebar, so that all rows end at the same edge.
  scrollbar-gutter: stable;
  margin-right: calc(-10px * var(--sidebar-scale));
  padding-right: calc(10px * var(--sidebar-scale) - 6px);
  &::-webkit-scrollbar { width: 6px; }
  &.scrollbarHidden {
    padding-right: calc(10px * var(--sidebar-scale));
    &::-webkit-scrollbar { width: 0; }
  }

  &.sortable {
    * {
      -webkit-user-drag: element;
    }

    .listsItem {
      &:hover, &.active, &.clicked {
        background-color: transparent !important;
      }

      &.dragingItem {
        background-color: var(--color-fill-strong) !important;
      }
    }
  }
}
.groupRoot {
  margin: 0;
  padding: 0;
  list-style: none;
}
.groupHeading {
  width: 100%;
  min-height: calc(32px * var(--sidebar-scale));
  padding: calc(4px * var(--sidebar-scale)) @row-padding calc(4px * var(--sidebar-scale)) calc(4px * var(--sidebar-scale));
  display: flex;
  align-items: center;
  gap: 4px;
  border: 0;
  border-radius: @radius-control;
  background: transparent;
  color: var(--color-font);
  cursor: pointer;
  text-align: left;
  font-size: var(--sidebar-playlist-font-size);
  line-height: 1.35;
  &:hover { background-color: var(--color-fill); }
  &:focus-visible { outline: 2px solid var(--color-accent); outline-offset: -2px; }
}
.groupHeading .groupDisclosure {
  flex: none;
  width: 16px;
  height: 16px;
  color: var(--color-font-label);
  transition: transform .16s ease;
}
.groupHeading .groupCollapsed { transform: rotate(-90deg); }
.groupName {
  flex: auto;
  min-width: 0;
  .mixin-ellipsis-1();
}
.groupCount {
  flex: none;
  min-width: 20px;
  text-align: right;
  color: var(--color-font-label);
  font-size: calc(var(--sidebar-playlist-font-size) - 1px);
  font-variant-numeric: tabular-nums;
}
.platformSection {
  min-width: 0;
  margin-left: calc(12px * var(--sidebar-scale));
}
.platformKindHeading {
  min-height: calc(28px * var(--sidebar-scale));
  color: var(--color-font-label);
}
.listsItem.platformPlaylistItem {
  margin-left: calc(12px * var(--sidebar-scale));
}
.platformStatusRow {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  min-height: 28px;
  padding: 0 4px 4px 24px;
}
.platformStatus {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  white-space: normal;
  overflow-wrap: anywhere;
  text-overflow: ellipsis;
  color: var(--color-font-label);
  font-size: calc(var(--sidebar-playlist-font-size) - 1px);
  line-height: 1.4;
}
.platformRetry {
  flex: none;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  padding: 0;
  color: var(--color-font);
  background: transparent;
  border: 0;
  border-radius: 6px;
  cursor: pointer;
  :global(.svg-icon) { width: 16px; height: 16px; }
  &:hover { background-color: var(--color-fill); }
  &:focus-visible { outline: 2px solid var(--color-accent); outline-offset: -2px; }
}
.platformListText {
  flex: 1;
  min-width: 0;
}
.platformUnavailable {
  display: block;
  margin-top: 2px;
  color: var(--color-font-label);
  font-size: calc(var(--sidebar-playlist-font-size) - 1px);
  overflow-wrap: anywhere;
}
.platformWarning {
  flex: none;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  color: var(--color-accent-font);
  :global(.svg-icon) { width: 16px; height: 16px; }
  &:focus-visible { outline: 1px solid currentColor; outline-offset: 2px; }
}
.listsItem {
  position: relative;
  background-color: transparent;
  border-radius: @radius-control;
  margin: 1px 0;
  cursor: pointer;
  &:hover,
  &.clicked {
    background-color: var(--color-fill);
  }
  &.active {
    background-color: var(--color-fill-strong);
    font-weight: 600;
  }
  &.fetching {
    opacity: .5;
  }
  &.editing {
    padding: calc(4px * var(--sidebar-scale)) @row-padding;
    background-color: var(--color-fill);
    .listsLabel {
      display: none;
    }
    .listsInput {
      display: block;
    }
  }
}
.listsLabel {
  min-height: @row-height;
  padding: calc(6px * var(--sidebar-scale)) @row-padding;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: calc(10px * var(--sidebar-scale));
  font-size: var(--sidebar-playlist-font-size);
  line-height: 1.25;
}
.coverBox {
  flex: none;
  width: calc(32px * var(--sidebar-scale));
  height: calc(32px * var(--sidebar-scale));
  border-radius: @radius-cover;
  overflow: hidden;
  display: grid;
  place-items: center;
  background-color: var(--color-fill-strong);

  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  :global(.svg-icon) {
    width: 56%;
    height: 56%;
    color: var(--color-font-label);
  }
}
.listName {
  flex: auto;
  min-width: 0;
  .mixin-ellipsis-2();
}
.playing {
  margin-right: 2px;
  // It changes with each song, and this row is not among the lists that have a layer of their own, see .listsContent.
  .favorites & { will-change: transform; }
}
.listsInput {
  box-sizing: border-box;
  width: 100%;
  height: @input-height;
  padding: 0 @row-padding;
  line-height: @input-height;
  font-size: var(--sidebar-playlist-font-size);
  display: none;
}
.listsNew {
  padding: calc(4px * var(--sidebar-scale)) @row-padding;
  .listsInput {
    display: block;
  }
}
// The new playlist fades in where the input fades out.
.newLeave {
  margin-top: calc(-45px * var(--sidebar-scale));
  z-index: -1;
}

// In small windows the whole sidebar scrolls, see NavBar.vue.
@container player-region (max-width: 56rem) {
  .lists,
  .lists .listsContent {
    flex: none;
  }
  .lists .listsContent {
    margin-right: 0;
    padding-right: 0;
    overflow: visible;
  }
}

// The bar of icons of small windows, see #left in App.vue: covers only, a hairline for each group.
@container sidebar (max-width: 6rem) {
  .listHeader { justify-content: center; }
  .listsTitle,
  .listHeader .updateBtn,
  .groupHeading,
  .platformStatusRow,
  .platformListText,
  .platformWarning,
  .listName {
    display: none;
  }
  .platformSection,
  .listsItem.platformPlaylistItem {
    margin-left: 0;
  }
  .listsLabel {
    justify-content: center;
    padding: calc(4px * var(--sidebar-scale)) 0;
  }
  .coverBox {
    width: calc(36px * var(--sidebar-scale));
    height: calc(36px * var(--sidebar-scale));
  }
  .playing {
    position: absolute;
    right: 4px;
    bottom: 3px;
    margin: 0;
    padding: 3px;
    border-radius: 5px;
    background-color: var(--color-raised-background);
  }
  :global(.my-list-group-heading) + .listsItem,
  .platformSection + .listsItem {
    margin-top: 9px;
    &::before {
      content: '';
      position: absolute;
      inset: -5px 10px auto;
      height: 1px;
      background-color: var(--color-line);
    }
  }
}
</style>
