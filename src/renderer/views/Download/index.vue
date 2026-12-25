<template>
  <div :class="$style.download">
    <common-page-header :title="$t('download')">
      <button v-if="activeTasks.length" type="button" class="tool-btn" @click="handlePauseAll">
        <svg-icon name="ui-pause" />
        <span>{{ $t('download__pause_all') }}</span>
      </button>
      <button v-if="stoppedTasks.length" type="button" class="tool-btn" @click="handleStartAll">
        <svg-icon name="ui-download" />
        <span>{{ $t('download__start_all') }}</span>
      </button>
    </common-page-header>
    <base-tab v-model="activeTab" :class="$style.tabs" :list="tabs" />
    <common-empty-state v-if="!listAll.length" :class="$style.empty" icon="ui-download" :message="$t('download__empty')" :detail="$t('download__empty_detail')" />
    <common-empty-state v-else-if="!list.length" :class="$style.empty" icon="ui-download" :message="$t('no_item')" />
    <div v-else ref="dom_listContent" class="song-list song-sheet" :class="$style.list">
      <material-song-list-head>
        <span :class="$style.status">{{ $t('download__status') }}</span>
      </material-song-list-head>
      <div :class="$style.content">
        <base-virtualized-list
          ref="listRef" v-slot="{ item, index }" :list="list" key-name="id" :item-height="listItemHeight"
          container-class="scroll" content-class="list"
        >
          <material-song-row
            :class="$style.task"
            :music-info="item.metadata.musicInfo"
            :number="index + 1"
            :artwork-size="artworkSize"
            :tags="getTags(item)"
            :playing="playTaskId == item.id"
            :playable="item.isComplate"
            :selected="selectedList.includes(item)"
            :menu-open="rightClickSelectedIndex == index"
            @click="handleListItemClick(index)"
            @contextmenu="handleListItemRightClick($event, index)"
            @play="handlePlayMusic(index)"
          >
            <template #columns>
              <task-status :class="$style.status" :task="item" />
              <material-row-buttons :class="$style.actions" :buttons="getButtons(item)" @action="action => handleTaskAction(action, index)" />
            </template>
          </material-song-row>
        </base-virtualized-list>
      </div>
    </div>
    <base-menu v-model="isShowItemMenu" :menus="menus" :xy="menuLocation" item-name="name" @menu-click="handleMenuClick" />
    <common-list-add-modal v-model:show="isShowListAdd" :music-info="selectedAddMusicInfo" teleport="#view" />
    <common-list-add-multiple-modal v-model:show="isShowListAddMultiple" :music-list="selectedList" teleport="#view" @confirm="removeAllSelect" />
  </div>
</template>

<script>
import { computed, ref } from '@common/utils/vueTools'
import { qualityLabel } from '@common/utils/quality'
import { useI18n } from '@renderer/plugins/i18n'
import { pauseDownloadTasks, startDownloadTasks } from '@renderer/store/download/action'
import { downloadStatus } from '@renderer/store/download/state'
import TaskStatus from './components/TaskStatus.vue'
import useListInfo from './useListInfo'
import useList from './useList'
import useTab from './useTab'
import useMenu from './useMenu'
import usePlay from './usePlay'
import useTaskActions from './useTaskActions'
import useMusicAdd from './useMusicAdd'

export default {
  name: 'Download',
  components: {
    TaskStatus,
  },
  setup() {
    const t = useI18n()
    const listRef = ref()
    const activeTab = ref('all')

    const {
      rightClickSelectedIndex,
      dom_listContent,
      listAll,
      list,
      playTaskId,
    } = useListInfo(activeTab)
    const tabs = useTab(listAll)

    const {
      selectedList,
      listItemHeight,
      artworkSize,
      removeAllSelect,
      handleSelectData,
    } = useList({ listRef, list, listAll })

    const {
      handlePlayMusic,
      handlePlayMusicLater,
      handleAddToPartyQueue,
    } = usePlay({ selectedList, list, listAll, removeAllSelect })

    const {
      handleSearch,
      handleOpenMusicDetail,
      handleStartTask,
      handlePauseTask,
      handleRemoveTask,
      handleOpenFile,
    } = useTaskActions({ list, removeAllSelect, selectedList })

    const {
      isShowListAdd,
      isShowListAddMultiple,
      selectedAddMusicInfo,
      handleShowMusicAddModal,
    } = useMusicAdd({ selectedList, list })

    const {
      menus,
      menuLocation,
      isShowItemMenu,
      showMenu,
      menuClick,
    } = useMenu({
      handleStartTask,
      handlePauseTask,
      handleRemoveTask,
      handleOpenFile,
      handlePlayMusic,
      handlePlayMusicLater,
      handleAddToPartyQueue,
      handleShowMusicAddModal,
      handleSearch,
      handleOpenMusicDetail,
    })

    const isActive = task => task.status == downloadStatus.RUN || task.status == downloadStatus.WAITING

    let clickTime = 0
    let clickIndex = -1
    const doubleClickPlay = index => {
      if (
        window.performance.now() - clickTime > 400 ||
      clickIndex !== index
      ) {
        clickTime = window.performance.now()
        clickIndex = index
        return
      }
      const task = list.value[index]
      if (task.isComplate) {
        handlePlayMusic(index)
      } else if (isActive(task)) {
        void handlePauseTask(index, true)
      } else {
        void handleStartTask(index, true)
      }
      clickTime = 0
      clickIndex = -1
    }

    const handleListItemClick = (index) => {
      if (rightClickSelectedIndex.value > -1) return
      handleSelectData(index)
      doubleClickPlay(index)
    }
    const handleListItemRightClick = (event, index) => {
      rightClickSelectedIndex.value = index
      showMenu(event, list.value[index], index)
    }
    const handleMenuClick = (action) => {
      let index = rightClickSelectedIndex.value
      rightClickSelectedIndex.value = -1
      menuClick(action, index)
    }

    const getButtons = task => {
      const buttons = []
      if (isActive(task)) buttons.push({ action: 'pause', icon: 'ui-pause', label: t('list__pause') })
      else if (!task.isComplate) buttons.push({ action: 'start', icon: 'ui-download', label: t('list__start') })
      if (task.status == downloadStatus.ERROR) buttons.push({ action: 'search', icon: 'ui-search', label: t('list__search') })
      // There is a file once something has arrived.
      else if (task.isComplate || task.progress) buttons.push({ action: 'file', icon: 'ui-folder', label: t('list__file') })
      buttons.push({ action: 'remove', icon: 'ui-trash', label: t('list__remove') })
      return buttons
    }
    const handleTaskAction = (action, index) => {
      switch (action) {
        case 'start':
          void handleStartTask(index, true)
          break
        case 'pause':
          void handlePauseTask(index, true)
          break
        case 'remove':
          void handleRemoveTask(index, true)
          break
        case 'file':
          void handleOpenFile(index)
          break
        case 'search':
          handleSearch(index)
          break
      }
    }

    const getTags = ({ isComplate, metadata: { quality, reportedQuality } }) => {
      const isUnverified = isComplate && !reportedQuality
      return [{
        text: `${qualityLabel(quality)}${isUnverified ? '?' : ''}`,
        variant: /^\d+k$/.test(quality) ? 'secondary' : 'primary',
        tip: isUnverified ? t('quality__unverified') : undefined,
      }]
    }

    const activeTasks = computed(() => listAll.value.filter(isActive))
    const stoppedTasks = computed(() => listAll.value.filter(task => !task.isComplate && !isActive(task)))
    const handlePauseAll = () => { void pauseDownloadTasks(activeTasks.value) }
    const handleStartAll = () => { void startDownloadTasks(stoppedTasks.value) }

    return {
      listRef,
      listAll,
      list,
      rightClickSelectedIndex,
      dom_listContent,
      tabs,
      activeTab,
      selectedList,
      listItemHeight,
      artworkSize,
      playTaskId,

      isShowListAdd,
      isShowListAddMultiple,
      selectedAddMusicInfo,

      removeAllSelect,

      menus,
      menuLocation,
      isShowItemMenu,

      handleListItemClick,
      handleListItemRightClick,
      handleMenuClick,
      handlePlayMusic,

      getButtons,
      handleTaskAction,
      getTags,

      activeTasks,
      stoppedTasks,
      handlePauseAll,
      handleStartAll,
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.download {
  position: relative;
  overflow: hidden;
  height: 100%;
  display: flex;
  flex-flow: column nowrap;
}

.tabs {
  flex: none;
  padding: 0 @page-padding 10px;
}

.empty {
  flex: auto;
}

.list {
  flex: auto;
  min-height: 0;
  display: flex;
  flex-flow: column nowrap;

  :global(.song-columns) {
    grid-template: 'index song status actions' 100% / 2.875rem minmax(0, 1.32fr) minmax(0, 1fr) 6rem;
  }

  // Waiting for its file is not the same as having no source.
  .task {
    opacity: 1;
  }
}

.content {
  flex: auto;
  min-height: 0;
}

.status {
  grid-area: status;
  min-width: 0;
}

.actions {
  grid-area: actions;
  justify-self: end;
}

@container song-list (max-width: 46rem) {
  .list :global(.song-columns) {
    grid-template: 'index song status actions' 100% / 2.5rem minmax(0, 1.2fr) minmax(0, 1fr) 6rem;
  }
}

@media (max-height: 640px) {
  .tabs {
    padding: 0 18px 6px;
  }
}
</style>
