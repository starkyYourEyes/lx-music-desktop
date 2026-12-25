<template>
  <div :class="$style.container">
    <common-page-header :title="board?.name ?? $t('leaderboard')">
      <common-play-all-button :state="playState" :disabled="playState == 'none' && !!listDetailInfo.noItemLabel" @click="handlePlay" />
      <button type="button" class="pill-btn" :disabled="!board" @click="handleCollect">
        <svg-icon :name="isCollected ? 'ui-heart-fill' : 'ui-heart'" />
        <span>{{ $t('list__collect') }}</span>
      </button>
    </common-page-header>
    <div :class="$style.list">
      <material-online-list
        ref="listRef"
        confirm-list-play
        :list-context-id="listContextId"
        :load-page-for-locate="loadPageForLocate"
        :page="listDetailInfo.page"
        :limit="listDetailInfo.limit"
        :total="listDetailInfo.total"
        :list="listDetailInfo.list"
        :no-item="listDetailInfo.noItemLabel"
        @show-menu="hideListsMenu"
        @play-list="handlePlayList"
        @toggle-page="togglePage"
        @retry="togglePage(requestedPage)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from '@common/utils/vueTools'
import { boards } from '@renderer/store/leaderboard/state'
import { userLists } from '@renderer/store/list/state'
import { getTempListPlayState } from '@renderer/store/player/listState'
import { togglePlay } from '@renderer/core/player'
import { addSongListDetail, playSongListDetail } from '../action'
import useList from './useList'

const props = defineProps<{
  source: LX.OnlineSource
  boardId?: string
}>()

const emit = defineEmits(['show-menu'])

const {
  listRef,
  listDetailInfo,
  getList,
  handlePlayList,
} = useList()

const requestedPage = ref(1)
const loadPage = (id: string, page: number) => {
  requestedPage.value = page
  void getList(id, page)
}

watch(() => props.boardId, (boardId) => {
  if (!boardId) return
  loadPage(boardId, 1)
}, {
  immediate: true,
})

const board = computed(() => boards[props.source as LX.OnlineSource]?.list.find(({ id }) => id == props.boardId))
const listContextId = computed(() => `board__${listDetailInfo.id}`)
const isCollected = computed(() => userLists.some(list => list.sourceListId == `board__${props.boardId}`))
const playState = computed(() => getTempListPlayState(`board__${props.boardId}`))

const handlePlay = () => {
  if (playState.value != 'none') togglePlay()
  // The first page is where the board starts, whichever page is open.
  else if (props.boardId) void playSongListDetail(props.boardId, listDetailInfo.page == 1 ? listDetailInfo.list : undefined)
}

const handleCollect = () => {
  if (board.value) void addSongListDetail(board.value.id, board.value.name, props.source)
}

const hideListsMenu = () => {
  emit('show-menu')
}

const togglePage = (page: number) => {
  if (props.boardId) loadPage(props.boardId, page)
}

const loadPageForLocate = async(page: number) => {
  await getList(listDetailInfo.id, page, false)
}

const hideMenu = () => {
  listRef.value.handleMenuClick()
}

defineExpose({ hideMenu })
</script>

<style lang="less" module>
.container {
  height: 100%;
  display: flex;
  flex-flow: column nowrap;
}

.list {
  flex: auto;
  min-height: 0;
}
</style>
