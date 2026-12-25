<template>
  <material-modal
    :show="visible" :title="$t('lists__duplicate')" bg-close teleport="#view"
    width="46rem" max-width="90%" max-height="min(90%, 42rem)" @close="$emit('update:visible', false)" @after-leave="handleAfterLeave"
  >
    <main class="modal-body" :class="$style.main">
      <template v-if="duplicateList.length">
        <p class="tip" :class="$style.tip">{{ $t('list_duplicate_modal__tip', { name: listName, count: duplicateList.length }) }}</p>
        <base-virtualized-list
          v-slot="{ item, index }" :list="duplicateList" key-name="id" :class="$style.list" style="contain: none;"
          :item-height="songItemHeight" container-class="scroll" content-class="list"
        >
          <div :class="$style.row">
            <span class="no-select" :class="$style.num">{{ item.index + 1 }}</span>
            <song-item :music-info="item.musicInfo" show-source />
            <div :class="$style.btns">
              <button type="button" class="icon-btn" :aria-label="$t('list__play')" @click="handlePlay(index)">
                <svg-icon name="ui-play" />
              </button>
              <button type="button" class="icon-btn" :aria-label="$t('list__remove')" @click="handleRemove(index)">
                <svg-icon name="ui-trash" />
              </button>
            </div>
          </div>
        </base-virtualized-list>
      </template>
      <common-empty-state
        v-else :class="$style.state" compact :loading="isLoading" :icon="isLoading ? 'ui-disc' : 'ui-check'"
        :message="$t(isLoading ? 'list_duplicate_modal__loading' : 'list_duplicate_modal__empty', { name: listName })"
      />
    </main>
  </material-modal>
</template>

<script>
import { ref, watch, markRawList, onBeforeUnmount } from '@common/utils/vueTools'
import { retainMusicList } from '@renderer/store/list/listManage/state'
import { playList } from '@renderer/core/player'
import { getListMusics, removeListMusics } from '@renderer/store/list/action'
import SongItem from '../../components/SongItem.vue'
import { songItemHeight } from '../../components/songItemMetrics'
import { useListName } from '../listName'

export default {
  components: {
    SongItem,
  },
  props: {
    visible: {
      type: Boolean,
      default: false,
    },
    listInfo: { // { id: '', name: '' }
      type: Object,
      required: true,
    },
  },
  emits: ['update:visible'],
  setup(props) {
    let releaseList = () => {}
    watch(() => [props.visible, props.listInfo.id], ([visible, id]) => {
      releaseList()
      releaseList = visible ? retainMusicList(id) : () => {}
    }, { immediate: true, flush: 'sync' })
    onBeforeUnmount(() => { releaseList() })
    const duplicateList = ref([])
    const isLoading = ref(false)

    const handlePlay = (index) => {
      const { index: musicInfoIndex } = duplicateList.value[index]
      playList(props.listInfo.id, musicInfoIndex)
    }
    let filterId = 0
    const handleFilterList = async() => {
      const id = ++filterId
      isLoading.value = true
      try {
        const list = markRawList(await window.lx.worker.main.filterDuplicateMusic(await getListMusics(props.listInfo.id)))
        if (id == filterId) duplicateList.value = list
      } finally {
        if (id == filterId) isLoading.value = false
      }
    }
    const handleRemove = async(index) => {
      const { musicInfo: targetMusicInfo } = duplicateList.value.splice(index, 1)[0]
      duplicateList.value = [...duplicateList.value]
      await removeListMusics({ listId: props.listInfo.id, ids: [targetMusicInfo.id] })
      await handleFilterList()
    }

    watch(() => props.visible, (visible) => {
      if (visible) {
        if (duplicateList.value.length) duplicateList.value = []
        void handleFilterList()
      }
    })
    const handleAfterLeave = () => {
      if (props.visible) return
      filterId++
      duplicateList.value = []
    }

    return {
      songItemHeight,
      duplicateList,
      isLoading,
      handleFilterList,
      handleRemove,
      handlePlay,
      handleAfterLeave,
      listName: useListName(props),
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

// The list keeps its full height and shrinks only when the dialog has no more room.
.main:global(.modal-body) {
  display: flex;
  flex-flow: column nowrap;
  padding: 0 0 12px;
}

.tip {
  flex: none;
  padding: 0 @modal-padding 8px;
  font-size: 13px;
}

.list {
  min-height: 0;
  padding: 0 6px 0 12px;
  scrollbar-gutter: stable;
}

.row {
  display: flex;
  align-items: center;
  gap: 12px;
  height: 100%;
  padding: 0 8px 0 0;
  border-radius: @radius-control;

  &:hover {
    background-color: var(--color-fill);
  }
}

.num {
  flex: none;
  min-width: 44px;
  text-align: center;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--color-font-label);
}

.btns {
  flex: none;
  display: flex;
  gap: 2px;
}

.main .state {
  padding: 0 @modal-padding;
}
</style>
