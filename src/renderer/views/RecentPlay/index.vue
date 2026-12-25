<template>
  <div :class="$style.recentPlay">
    <common-page-header :title="$t('recent_play')" :note="recentPlayList.length ? $t('recent_play__count', { count: recentPlayList.length, limit: RECENT_PLAY_LIMIT }) : ''" />
    <div v-if="recentPlayList.length" class="song-list song-sheet with-source" :class="[$style.list, { 'with-actions': actionButtonsVisible }]" :style="{ '--song-actions': rowActions.length }">
      <material-song-list-head />
      <div :class="$style.content">
        <base-virtualized-list
          :list="recentPlayItems"
          key-name="recentPlayKey"
          :item-height="listItemHeight"
          container-class="scroll"
          content-class="list"
        >
          <template #default="{ item, index }">
            <material-song-row
              :music-info="item.playablePayload"
              :title="item.name"
              :artist="item.singer || '--/--'"
              :duration="item.playablePayload?.interval || formatDuration(item.durationMs)"
              :source="getSourceName(item.source)"
              :number="index + 1"
              :artwork-size="artworkSize"
              :playing="isCurrentMusic(item)"
              :playable="item.playablePayload != null"
              :highlighted="selectedIndex == index"
              :actions="rowActions"
              :actions-visible="actionButtonsVisible"
              @click="handleListItemClick(index)"
              @play="handlePlayMusic(index)"
              @action="action => handleRowAction(action, index)"
            />
          </template>
        </base-virtualized-list>
      </div>
    </div>
    <common-empty-state v-else :class="$style.empty" icon="ui-clock" :message="$t('recent_play__empty')" :detail="$t('recent_play__empty_detail')" />
    <common-list-add-modal v-model:show="isShowListAdd" :music-info="selectedAddMusicInfo" teleport="#view" />
  </div>
</template>

<script setup>
import { computed, ref } from '@common/utils/vueTools'
import { LIST_IDS } from '@common/constants'
import { formatPlayTime2 } from '@common/utils/common'
import { useI18n } from '@root/lang'
import { playMusicByInfo } from '@renderer/core/player'
import { addTempPlayList } from '@renderer/store/player/action'
import { playMusicInfo } from '@renderer/store/player/state'
import { RECENT_PLAY_LIMIT } from '@renderer/store/recentPlay/action'
import { recentPlayList } from '@renderer/store/recentPlay/state'
import { appSetting } from '@renderer/store/setting'
import { useMusicRowMetrics } from '@renderer/components/material/useMusicRowMetrics'

const { listItemHeight, artworkSize } = useMusicRowMetrics()
const selectedIndex = ref(-1)
const isShowListAdd = ref(false)
const selectedAddMusicInfo = ref(null)
const t = useI18n()

let clickTime = 0
let clickIndex = -1

const recentPlayItems = computed(() => recentPlayList.map(musicInfo => ({
  ...musicInfo,
  recentPlayKey: createMusicIdentity(musicInfo),
})))

const currentMusicInfo = computed(() => {
  const musicInfo = playMusicInfo.musicInfo
  return musicInfo && 'progress' in musicInfo ? musicInfo.metadata.musicInfo : musicInfo
})

const createMusicIdentity = (musicInfo) => {
  if (!musicInfo) return ''
  return `${musicInfo.source}:${musicInfo.sourceTrackId ?? musicInfo.id}`
}

const isCurrentMusic = (musicInfo) => {
  return createMusicIdentity(musicInfo) === createMusicIdentity(currentMusicInfo.value)
}

const getSourceName = (source) => {
  const key = appSetting['common.sourceNameType'] == 'alias' ? `source_alias_${source}` : `source_${source}`
  return t(key)
}

const formatDuration = durationMs => durationMs == null ? '--/--' : formatPlayTime2(durationMs / 1000)

const handlePlayMusic = (index) => {
  const musicInfo = recentPlayItems.value[index]?.playablePayload
  if (!musicInfo) return
  playMusicByInfo(musicInfo, {
    listId: null,
    isTempPlay: true,
    clearTempList: false,
  })
}

const doubleClickPlay = (index) => {
  if (
    window.performance.now() - clickTime > 400 ||
    clickIndex !== index
  ) {
    clickTime = window.performance.now()
    clickIndex = index
    return
  }
  handlePlayMusic(index)
  clickTime = 0
  clickIndex = -1
}

const handleListItemClick = (index) => {
  selectedIndex.value = index
  doubleClickPlay(index)
}

const handleShowListAddModal = (index) => {
  const musicInfo = recentPlayItems.value[index]?.playablePayload
  if (!musicInfo) return
  selectedAddMusicInfo.value = musicInfo
  isShowListAdd.value = true
}

const actionButtonsVisible = computed(() => appSetting['list.actionButtonsVisible'])
const rowActions = ['favorite', 'playNext', 'listAdd']
const handleRowAction = (action, index) => {
  const musicInfo = recentPlayItems.value[index]?.playablePayload
  if (!musicInfo) return
  switch (action) {
    case 'playNext':
      addTempPlayList([{ listId: LIST_IDS.PLAY_LATER, musicInfo, isTop: true }])
      break
    case 'listAdd':
      handleShowListAddModal(index)
      break
  }
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.recentPlay {
  position: relative;
  height: 100%;
  overflow: hidden;
  display: flex;
  flex-flow: column nowrap;
}

.list {
  flex: auto;
  min-height: 0;
  display: flex;
  flex-flow: column nowrap;
}

.content {
  flex: auto;
  min-height: 0;
}

.empty {
  flex: auto;
}
</style>
