<template>
  <div :class="$style.songList">
    <!-- With a header of its own the whole page scrolls, otherwise the column heading stays in place. -->
    <div class="song-list" :class="[$style.list, { 'with-actions': actionButtonsVisible, 'song-sheet': !$slots.header }]" :style="{ '--song-actions': rowActions.length }">
      <material-song-list-head v-if="!$slots.header" />
      <div v-show="!noItem || $slots.header" ref="dom_listContent" :class="$style.content">
        <base-virtualized-list
          ref="listRef" :list="virtualList" key-name="id" :item-height="listItemHeight"
          container-class="scroll" :body-class="$slots.header ? 'song-sheet' : undefined" content-class="list" @contextmenu.capture="handleListRightClick"
        >
          <template v-if="$slots.header" #header>
            <slot name="header" />
          </template>
          <template v-if="$slots.header" #columns>
            <material-song-list-head />
          </template>
          <template #default="{ item, index }">
            <material-song-row
              :music-info="item"
              :number="index + 1"
              :artwork-size="artworkSize"
              :show-source="sourceTag"
              :playing="isCurrentPlayingRow(item)"
              :playable="!checkApiSource || canStartPlayback(item.source)"
              :downloadable="canOpenPrimaryDownload(item.source)"
              :selected="selectedList.includes(item)"
              :menu-open="rightClickSelectedIndex == index"
              :located="locatingCurrentIndex == index"
              :actions="rowActions"
              :actions-visible="actionButtonsVisible"
              @click="handleListItemClick($event, index)"
              @contextmenu="handleListItemRightClick($event, index)"
              @play="handlePlayMusic(index, true)"
              @action="(action, position) => handleRowAction(action, position, index)"
            >
              <template v-if="$slots.trackAction" #trackAction>
                <slot name="trackAction" :item="item" />
              </template>
            </material-song-row>
          </template>
          <template #footer>
            <common-list-status v-if="$slots.header && noItem" :label="noItem" @retry="$emit('retry')" />
            <div v-else :class="$style.pagination">
              <material-pagination :count="total" :limit="limit" :page="page" @btn-click="$emit('togglePage', $event)" />
            </div>
          </template>
        </base-virtualized-list>
      </div>
      <transition enter-active-class="animated fadeIn" leave-active-class="animated fadeOut">
        <common-list-status v-show="noItem && !$slots.header" :class="$style.noItem" :label="noItem" @retry="$emit('retry')" />
      </transition>
    </div>
    <transition name="play-active">
      <button
        v-if="canLocateCurrent || isLocatingCurrent"
        type="button"
        class="locate-btn"
        :aria-label="$t('list__locate_current')"
        :disabled="isLocatingCurrent"
        @click="handleLocateCurrent"
      >
        <svg-icon name="ui-locate" />
      </button>
    </transition>
    <!-- <material-flow-btn :show="isShowEditBtn && assertApiSupport(source)" :remove-btn="false" @btn-click="handleFlowBtnClick" /> -->
    <!-- <common-download-modal v-model:show="isShowDownload" :music-info="selectedDownloadMusicInfo" teleport="#view" />
    <common-download-multiple-modal v-model:show="isShowDownloadMultiple" :list="selectedList" teleport="#view" @confirm="removeAllSelect" /> -->
    <common-list-add-modal v-model:show="isShowListAdd" :music-info="selectedAddMusicInfo" teleport="#view" />
    <common-list-add-multiple-modal v-model:show="isShowListAddMultiple" :music-list="selectedList" teleport="#view" @confirm="removeAllSelect" />
    <common-download-modal v-model:show="isShowDownload" :music-info="selectedDownloadMusicInfo" teleport="#view" />
    <common-download-multiple-modal v-model:show="isShowDownloadMultiple" :list="selectedList" teleport="#view" @confirm="removeAllSelect" />
    <base-menu v-model="isShowItemMenu" :menus="menus" :xy="menuLocation" item-name="name" @menu-click="handleMenuClick" />
  </div>
</template>

<script>
import { clipboardWriteText } from '@common/utils/electron'
import { canOpenPrimaryDownload, canStartPlayback } from '@renderer/store/utils'
import { computed, ref } from '@common/utils/vueTools'
import useList from './useList'
import useMenu from './useMenu'
import usePlay from './usePlay'
import useLocateCurrent from './useLocateCurrent'
import useMusicDownload from './useMusicDownload'
import useMusicAdd from './useMusicAdd'
import useMusicActions from './useMusicActions'
import { appSetting } from '@renderer/store/setting'

export default {
  name: 'MaterialOnlineList',
  props: {
    list: {
      type: Array,
      default() {
        return []
      },
    },
    page: {
      type: Number,
      required: true,
    },
    limit: {
      type: Number,
      required: true,
    },
    total: {
      type: Number,
      required: true,
    },
    sourceTag: {
      type: Boolean,
      default: false,
    },
    noItem: {
      type: String,
      default: '',
    },
    checkApiSource: {
      type: Boolean,
      default: false,
    },
    directListAdd: {
      type: Boolean,
      default: false,
    },
    directListPlay: {
      type: Boolean,
      default: false,
    },
    confirmListPlay: {
      type: Boolean,
      default: false,
    },
    listContextId: {
      type: String,
      default: '',
    },
    loadPageForLocate: {
      type: Function,
      default: undefined,
    },
    localMusicUpload: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['show-menu', 'play-list', 'togglePage', 'list-add', 'upload-webdav', 'retry'],
  setup(props, { emit }) {
    const actionButtonsVisible = computed(() => appSetting['list.actionButtonsVisible'])
    const rightClickSelectedIndex = ref(-1)
    const dom_listContent = ref(null)
    const listRef = ref(null)
    const virtualList = computed(() => props.noItem ? [] : props.list)

    const {
      selectedList,
      listItemHeight,
      artworkSize,
      handleSelectData,
      removeAllSelect,
    } = useList({ props, listRef })

    const {
      canLocateCurrent,
      isLocatingCurrent,
      locatingCurrentIndex,
      handleLocateCurrent,
      isCurrentPlayingRow,
    } = useLocateCurrent({ props, listRef, listItemHeight })

    const {
      handlePlayMusic,
      handlePlayMusicLater,
      handlePlayMusicNext,
      handleAddToPartyQueue,
      doubleClickPlay,
    } = usePlay({ selectedList, props, removeAllSelect, emit })

    const {
      isShowListAdd,
      isShowListAddMultiple,
      selectedAddMusicInfo,
      handleShowMusicAddModal,
    } = useMusicAdd({ selectedList, props })

    const handleListAdd = (index, single = false) => {
      if (!props.directListAdd) {
        handleShowMusicAddModal(index, single)
        return
      }

      if (selectedList.value.length && !single) {
        emit('list-add', [...selectedList.value])
        removeAllSelect()
        return
      }

      const musicInfo = props.list[index]
      if (!musicInfo) return
      emit('list-add', [musicInfo])
    }

    const {
      isShowDownload,
      isShowDownloadMultiple,
      selectedDownloadMusicInfo,
      handleShowDownloadModal,
    } = useMusicDownload({ selectedList, props })

    const {
      handleSearch,
      handleOpenMusicDetail,
      handleDislikeMusic,
    } = useMusicActions({ props })

    const {
      menus,
      menuLocation,
      isShowItemMenu,
      showMenu,
      menuClick,
    } = useMenu({
      props,
      canStartPlayback,
      canOpenPrimaryDownload,
      emit,

      handleShowDownloadModal,
      handlePlayMusic,
      handlePlayMusicLater,
      handlePlayMusicNext,
      handleAddToPartyQueue,
      handleSearch,
      handleShowMusicAddModal: handleListAdd,
      handleOpenMusicDetail,
      handleDislikeMusic,
    })

    const handleListItemClick = (event, index) => {
      if (rightClickSelectedIndex.value > -1) return
      handleSelectData(index)
      void doubleClickPlay(index)
    }
    const handleListItemRightClick = (event, index) => {
      rightClickSelectedIndex.value = index
      showMenu(event, props.list[index], index)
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
      ...(appSetting['download.enable'] ? ['download'] : []),
      'more',
    ])
    const handleRowAction = (action, position, index) => {
      switch (action) {
        case 'playNext':
          handlePlayMusicNext(index, true)
          break
        case 'listAdd':
          handleListAdd(index, true)
          break
        case 'download':
          handleShowDownloadModal(index, true)
          break
        case 'more':
          handleListItemRightClick(position, index)
          break
      }
    }
    const scrollToTop = () => {
      listRef.value.scrollTo(0, true)
    }

    return {
      listItemHeight,
      artworkSize,
      handleListItemClick,
      selectedList,
      handleListItemRightClick,
      removeAllSelect,
      handlePlayMusic,
      rowActions,
      handleRowAction,
      rightClickSelectedIndex,
      dom_listContent,
      listRef,
      virtualList,

      menus,
      isShowItemMenu,
      menuLocation,
      handleMenuClick,

      handleListRightClick,
      canStartPlayback,
      canOpenPrimaryDownload,

      isShowListAdd,
      isShowListAddMultiple,
      selectedAddMusicInfo,

      isShowDownload,
      isShowDownloadMultiple,
      selectedDownloadMusicInfo,

      scrollToTop,
      actionButtonsVisible,
      isCurrentPlayingRow,
      canLocateCurrent,
      isLocatingCurrent,
      locatingCurrentIndex,
      handleLocateCurrent,
    }
  },
}
</script>


<style lang="less" module>
.songList {
  overflow: hidden;
  height: 100%;
  position: relative;
}

.list {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  flex-flow: column nowrap;
}

.content {
  flex: auto;
  min-height: 0;
}

.pagination {
  text-align: center;
  padding: 15px 0;
}

.noItem {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
}
</style>
