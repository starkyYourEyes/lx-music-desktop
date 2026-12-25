<template>
  <div :class="[$style.container, { [$style.overlay]: overlay }]">
    <!-- Only shown while the queue lies over the page: a click beside the queue closes it. -->
    <div :class="$style.mask" @click="emit('close')" />
    <section :class="$style.panel" :aria-label="$t('player__play_queue')" ignore-tip @keydown.esc.stop="emit('close')">
      <header :class="$style.header">
        <h2>{{ $t('player__play_queue') }}</h2>
        <span v-if="remaining">{{ $t('player__play_queue_count', { num: remaining }) }}</span>
        <button v-if="canLocatePlaying" type="button" class="icon-btn" :aria-label="$t('player__play_queue_locate')" @click="locatePlaying">
          <svg-icon name="ui-locate" />
        </button>
        <button type="button" class="icon-btn" :aria-label="$t('player__play_queue_close')" @click="emit('close')">
          <svg-icon name="ui-close" />
        </button>
      </header>

      <div v-if="current" :class="[$style.row, $style.current]" :style="{ height: `${rowHeight}px` }" aria-current="true">
        <div :class="$style.song">
          <common-track-artwork :music-info="current" :size="artworkSize" />
          <span :class="$style.text">
            <span :class="$style.name">{{ current?.name }}</span>
            <span :class="$style.singer">{{ current?.singer }}</span>
          </span>
          <material-playing-bars />
        </div>
      </div>

      <div :class="$style.list">
        <base-virtualized-list
          v-if="rows.length"
          ref="dom_list"
          v-slot="{ item }: { item: PlayQueueRow }"
          container-class="scroll"
          key-name="key"
          :list="rows"
          :item-height="rowHeight"
        >
          <div v-if="item.type == 'heading'" :class="$style.heading">
            <span>{{ $t(headings[item.group]) }}</span>
            <button v-if="item.group == 'later'" type="button" @click="clearTempPlayeList">{{ $t('player__play_queue_clear') }}</button>
            <span v-else-if="item.group == 'next' && orderHint" :class="$style.hint">{{ $t(orderHint) }}</span>
          </div>
          <div v-else :class="[$style.row, { [$style.removable]: item.group == 'later' }]">
            <button type="button" :class="$style.song" @click="handlePlay(item)">
              <common-track-artwork :music-info="item.musicInfo" :size="artworkSize" />
              <span :class="$style.text">
                <span :class="$style.name">{{ item.musicInfo.name }}</span>
                <span :class="$style.singer">{{ item.musicInfo.singer }}</span>
              </span>
              <span :class="$style.interval">{{ item.musicInfo.interval }}</span>
            </button>
            <button v-if="item.group == 'later'" type="button" class="icon-btn" :class="$style.remove" :aria-label="$t('player__play_queue_remove')" @click="removeTempPlayList(item.index)">
              <svg-icon name="ui-close" />
            </button>
          </div>
        </base-virtualized-list>
        <p v-else :class="$style.empty">{{ $t('player__play_queue_empty') }}</p>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from '@common/utils/vueTools'
import { useMusicRowMetrics } from '@renderer/components/material/useMusicRowMetrics'
import { playList, playMusicByInfo, playTempPlayListItem } from '@renderer/core/player'
import { party, partyPlayer } from '@renderer/store/party'
import { clearTempPlayeList, getList, removeTempPlayList } from '@renderer/store/player/action'
import { playInfo, playMusicInfo, tempPlayList } from '@renderer/store/player/state'
import { appSetting } from '@renderer/store/setting'
import useLocatePlaying from '@renderer/utils/compositions/useLocatePlaying'
import { buildPlayQueueItems, createMusicIdentity, toMusicInfo, type PlayQueueRow, type PlayQueueSong } from './playQueueItems'

defineProps<{
  /** Lie over the page instead of taking room beside it. A narrow page always gets it that way. */
  overlay?: boolean
}>()

const emit = defineEmits<(event: 'close') => void>()

const headings = {
  party: 'player__play_queue_party',
  later: 'player__play_queue_later',
  next: 'player__play_queue_pending',
}

const { listItemHeight } = useMusicRowMetrics()
const rowHeight = computed(() => listItemHeight.value - 8)
const artworkSize = computed(() => rowHeight.value - 14)

const { canLocatePlaying, locatePlaying } = useLocatePlaying()

// The lists are plain arrays, so the queue is rebuilt when a change to the playing one is announced.
const listRevision = ref(0)
const handleListUpdate = (ids: string[]) => {
  if (playInfo.playerListId && ids.includes(playInfo.playerListId)) listRevision.value++
}

const current = computed(() => playMusicInfo.musicInfo && toMusicInfo(playMusicInfo.musicInfo))
// The room is a new object after every change to it.
const upcoming = computed(() => party.room && playMusicInfo.musicInfo && partyPlayer.getUpcoming())
const rows = computed(() => {
  void listRevision.value
  const listId = playInfo.playerListId
  return buildPlayQueueItems({
    party: upcoming.value,
    current: playMusicInfo.musicInfo,
    laterList: tempPlayList,
    listId,
    list: listId ? getList(listId) : [],
    listIndex: playInfo.playerPlayIndex,
  })
})
const remaining = computed(() => rows.value.reduce((count, row) => row.type == 'song' ? count + 1 : count, 0))

// The rows are in list order, which is not always the order they will be played in.
const orderHint = computed(() => {
  if (upcoming.value && !upcoming.value.isListOwner) return null
  switch (appSetting['player.togglePlayMethod']) {
    case 'random': return 'player__play_queue_random'
    case 'singleLoop': return 'player__play_toggle_mode_single_loop'
    case 'none': return 'player__play_toggle_mode_off'
    default: return null
  }
})

const dom_list = ref<{ scrollTo: (top: number) => void } | null>(null)
const scrollToTop = () => { void nextTick(() => { dom_list.value?.scrollTo(0) }) }
watch(() => playInfo.playerListId, scrollToTop)

const handlePlay = (row: PlayQueueSong) => {
  if (row.group == 'party' || row.index < 0) {
    if (party.isConnected) partyPlayer.playQueueItem(row.index)
    // Without the room every device plays on its own.
    else playMusicByInfo(row.musicInfo, { clearTempList: false })
  } else if (row.group == 'later') playTempPlayListItem(row.index)
  else if (row.listId) {
    // The list may have changed after this row was built.
    const identity = createMusicIdentity(row.musicInfo)
    const list = getList(row.listId)
    const index = createMusicIdentity(list[row.index]) == identity
      ? row.index
      : list.findIndex(musicInfo => createMusicIdentity(musicInfo) == identity)
    if (index < 0) return
    playList(row.listId, index)
  }
  scrollToTop()
}

onMounted(() => {
  window.app_event.on('myListUpdate', handleListUpdate)
})
onBeforeUnmount(() => {
  window.app_event.off('myListUpdate', handleListUpdate)
})
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.container {
  position: relative;
  z-index: 2;
  flex: none;
  width: 330px;
  margin-right: 12px;
}

.mask {
  display: none;
}

.panel {
  height: 100%;
  display: flex;
  flex-flow: column nowrap;
  overflow: hidden;
  border-radius: @radius-panel @radius-panel 0 0;
  background-color: color-mix(in srgb, var(--color-raised-background) 90%, transparent);
  animation: queue-enter .18s ease-out;
}

@keyframes queue-enter {
  from {
    opacity: 0;
    transform: translateX(16px);
  }
}

.over-the-page() {
  position: absolute;
  inset: 0;
  z-index: 5;
  width: auto;
  margin: 0;

  .mask {
    position: absolute;
    inset: 0;
    display: block;
  }

  .panel {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: 320px;
    height: auto;
    border-radius: @radius-panel 0 0 0;
    background-color: var(--color-raised-background);
    box-shadow: var(--shadow-pop);
  }
}

.overlay {
  .over-the-page();
}

// Beside a page this narrow the queue would leave too little of it.
@container page-region (max-width: 940px) {
  .container {
    .over-the-page();
  }
}

.header {
  flex: none;
  height: 48px;
  padding: 0 6px 0 16px;
  display: flex;
  align-items: center;

  h2 {
    flex: none;
    font-size: 15px;
    font-weight: 650;
  }

  span {
    flex: auto;
    min-width: 0;
    margin-left: 8px;
    font-size: 12.5px;
    color: var(--color-font-label);
    .mixin-ellipsis-1();
  }

  h2 + button {
    margin-left: auto;
  }
}

.row {
  position: relative;
  height: 100%;
  margin: 0 6px;
  border-radius: @radius-control;

  &:hover {
    background-color: var(--color-fill);
  }
}

.current {
  flex: none;
  color: var(--color-accent-font);

  &,
  &:hover {
    background-color: var(--color-fill-strong);
  }

  .name {
    color: var(--color-accent-font);
    font-weight: 650;
  }
}

.song {
  width: 100%;
  height: 100%;
  padding: 0 10px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 12px;
  border: none;
  border-radius: @radius-control;
  background: none;
  text-align: left;
}

button.song {
  cursor: pointer;

  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: -2px;
  }
}

.text {
  flex: auto;
  min-width: 0;
  display: flex;
  flex-flow: column nowrap;
}

.name {
  font-size: 14px;
  font-weight: 500;
  line-height: 1.35;
  color: var(--color-font);
  .mixin-ellipsis-1();
}

.singer {
  font-size: 12.5px;
  line-height: 1.4;
  color: var(--color-font-label);
  .mixin-ellipsis-1();
}

.interval {
  flex: none;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  color: var(--color-font-label);
}

.remove {
  position: absolute;
  top: 50%;
  right: 4px;
  transform: translateY(-50%);
  opacity: 0;
}

.removable:hover,
.removable:focus-within {
  .remove {
    opacity: 1;
  }

  // The button takes its place.
  .interval {
    visibility: hidden;
  }
}

.list {
  flex: auto;
  min-height: 0;
}

.heading {
  height: 100%;
  box-sizing: border-box;
  padding: 0 16px 7px;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--color-font-label);

  span {
    .mixin-ellipsis-1();
  }

  button {
    flex: none;
    margin: 0 -6px -2px 0;
    padding: 2px 6px;
    border: none;
    border-radius: 4px;
    background: none;
    font-size: 12.5px;
    cursor: pointer;

    &:hover {
      background-color: var(--color-fill-strong);
    }
  }
}

.hint {
  font-weight: 400;
}

.empty {
  padding: 48px 16px;
  text-align: center;
  font-size: 13px;
  color: var(--color-font-label);
}
</style>
