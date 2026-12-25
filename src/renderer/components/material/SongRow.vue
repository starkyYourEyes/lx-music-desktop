<template>
  <div
    class="song-columns"
    :class="[$style.row, {
      [$style.playing]: playing,
      [$style.selected]: selected,
      [$style.highlighted]: highlighted || menuOpen,
      [$style.located]: located,
      [$style.unplayable]: !playable,
    }]"
    :aria-current="playing || undefined"
    @click="handleClick"
    @mousedown="handleMouseDown"
    @pointerenter="isHovered = true"
    @pointerleave="isHovered = false"
    @focusin="isFocused = true"
    @focusout="isFocused = false"
  >
    <div class="song-col-index no-select" :class="$style.index">
      <svg-icon v-if="selected" name="ui-check" />
      <material-playing-bars v-else-if="playing" />
      <span v-else>{{ number }}</span>
      <button
        type="button"
        :class="$style.play"
        :disabled="!playable"
        :aria-label="$t(playing && isPlay ? 'player__pause' : 'list__play')"
        @click="handlePlay"
      >
        <svg-icon :name="playing && isPlay ? 'ui-pause' : 'ui-play'" />
      </button>
    </div>
    <div class="song-col-song" :class="$style.song">
      <material-music-title-cell
        :music-info="musicInfo"
        :title="title ?? musicInfo?.name ?? ''"
        :artist="artist ?? musicInfo?.singer ?? ''"
        :artwork-size="artworkSize"
      >
        <span v-for="tag in shownTags" :key="tag.text" class="no-select badge" :class="`badge-theme-${tag.variant}`" :aria-label="tag.tip">{{ tag.text }}</span>
      </material-music-title-cell>
      <slot name="trackAction" />
    </div>
    <!-- A list with other columns than these, such as the downloads, fills in its own. -->
    <slot name="columns">
      <div class="song-col-album" :class="$style.album">
        <span class="select" :aria-label="album">{{ album }}</span>
      </div>
      <div v-if="source" class="song-col-source no-select" :class="$style.album">{{ source }}</div>
      <div v-if="isActionsShown" class="song-col-actions no-select" :class="$style.actions">
        <material-row-buttons :buttons="buttons" @action="handleAction" />
      </div>
      <span class="song-col-time no-select" :class="$style.time">{{ duration ?? musicInfo?.interval ?? '--/--' }}</span>
    </slot>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from '@common/utils/vueTools'
import { togglePlay } from '@renderer/core/player'
import { useI18n } from '@renderer/plugins/i18n'
import { isFavoriteSong, lookUpFavoriteSong, toggleFavoriteSong } from '@renderer/store/list/favorite'
import { isPlay } from '@renderer/store/player/state'
import type { RowButton } from './rowButton'
import { getSongTags, type SongTag } from './songTag'

type SongAction = 'favorite' | 'playNext' | 'listAdd' | 'download' | 'more'

const props = withDefaults(defineProps<{
  /** Null for a song of the play history that is no longer available. */
  musicInfo: LX.Music.MusicInfo | null
  /** What to show instead of the texts in `musicInfo`. */
  title?: string
  artist?: string
  duration?: string
  /** The number in the first column, counted from 1. */
  number: number
  artworkSize: number
  /** The short code of the song's source as a tag behind its title. */
  showSource?: boolean
  /** The name of the source in a column of its own; `with-source` on the list makes room for it. */
  source?: string
  /** Tags of the list's own instead of those for the source and the quality. */
  tags?: SongTag[]
  /** The player is on this song, playing or paused. */
  playing?: boolean
  playable?: boolean
  downloadable?: boolean
  /** Part of a selection of several songs. */
  selected?: boolean
  menuOpen?: boolean
  /** A search has just found it. */
  highlighted?: boolean
  /** "Locate the playing song" has just scrolled here. */
  located?: boolean
  actions?: readonly SongAction[]
  /** Show the actions of every row, not only of the one under the pointer. */
  actionsVisible?: boolean
}>(), {
  title: undefined,
  artist: undefined,
  duration: undefined,
  source: undefined,
  tags: undefined,
  playable: true,
  downloadable: true,
  actions: () => [],
})

const emit = defineEmits<{
  click: [event: MouseEvent]
  play: []
  /** `position` is where a menu belongs that the action opens. */
  action: [action: SongAction, position: { pageX: number, pageY: number }]
}>()

const t = useI18n()
const album = computed(() => props.musicInfo?.meta.albumName ? props.musicInfo.meta.albumName : '--/--')
const shownTags = computed(() => props.tags ?? getSongTags(props.musicInfo, props.showSource, t))

// The buttons exist only while they can be seen: a list draws a dozen rows and more at a time.
const isHovered = ref(false)
const isFocused = ref(false)
const isActionsShown = computed(() => props.actionsVisible || isHovered.value || isFocused.value || props.menuOpen)
watch(() => isActionsShown.value && props.actions.includes('favorite') && props.musicInfo?.id, id => {
  if (id) lookUpFavoriteSong(id)
}, { immediate: true })

const isQueued = ref(false)
let queuedTimer: ReturnType<typeof setTimeout> | undefined
onBeforeUnmount(() => { clearTimeout(queuedTimer) })

const createButton = (action: SongAction): RowButton => {
  const disabled = !props.musicInfo
  switch (action) {
    case 'favorite': {
      const isFavorite = !!props.musicInfo && isFavoriteSong(props.musicInfo.id)
      return {
        action,
        disabled,
        pressed: isFavorite,
        icon: isFavorite ? 'ui-heart-fill' : 'ui-heart',
        label: t(isFavorite ? 'list__unfavorite' : 'list__favorite'),
      }
    }
    case 'playNext':
      return { action, disabled: disabled || !props.playable, icon: isQueued.value ? 'ui-check' : 'ui-play-next', label: t('list__play_next') }
    case 'listAdd':
      return { action, disabled, icon: 'ui-add', label: t('list__add_to') }
    case 'download':
      return { action, disabled: disabled || !props.downloadable, icon: 'ui-download', label: t('list__download') }
    case 'more':
      return { action, disabled, icon: 'ui-more', label: t('list__more') }
  }
}
const buttons = computed(() => props.actions.map(createButton))

// A double click plays the song. It should not select the word under the pointer as well.
const handleMouseDown = (event: MouseEvent) => {
  if (event.detail > 1) event.preventDefault()
}

const handleClick = (event: MouseEvent) => {
  // The buttons of the row have handlers of their own.
  if ((event.target as Element | null)?.closest?.('button')) return
  emit('click', event)
}

const handlePlay = () => {
  if (props.playing) togglePlay()
  else emit('play')
}

const handleAction = (action: string, button: HTMLElement) => {
  if (action == 'favorite') {
    if (props.musicInfo) void toggleFavoriteSong(props.musicInfo)
    return
  }
  if (action == 'playNext') {
    isQueued.value = true
    clearTimeout(queuedTimer)
    queuedTimer = setTimeout(() => { isQueued.value = false }, 1200)
  }
  const { left, bottom } = button.getBoundingClientRect()
  // A menu closes on every click that reaches the document, so open it after this one.
  setTimeout(() => { emit('action', action as SongAction, { pageX: left, pageY: bottom + 4 }) })
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.row {
  position: relative;
  height: 100%;
  border-radius: @radius-control;
  color: var(--color-font);
  font-size: 13.5px;
  transition: background-color .12s ease;

  &:hover,
  &:has(:focus-visible),
  &.highlighted {
    background-color: var(--color-fill);
  }
}

.playing,
.playing:hover {
  --song-title-color: var(--color-accent-font);
  --song-title-weight: 650;
  background-color: var(--color-fill-strong);
}

.selected,
.selected:hover {
  background-color: color-mix(in srgb, var(--color-accent) 14%, transparent);
}

.unplayable {
  opacity: .5;
}

.located {
  background-color: var(--color-fill-strong) !important;
  animation: located 1.6s ease both;
}

@keyframes located {
  0%, 100% {
    box-shadow: inset 0 0 0 1px transparent;
  }
  28% {
    box-shadow: inset 0 0 0 2px var(--color-accent);
  }
}

.index {
  position: relative;
  height: 100%;
  display: grid;
  place-items: center;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--color-font-label);

  > :global(.svg-icon) {
    width: 18px;
    height: 18px;
    color: var(--color-accent-font);
  }
}

// Lies over the number and takes its place while the pointer is on the row.
.play {
  position: absolute;
  top: 50%;
  left: 50%;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  transform: translate(-50%, -50%);
  border: none;
  border-radius: @radius-control;
  color: var(--color-font);
  background-color: transparent;
  cursor: pointer;
  opacity: 0;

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

.row:not(.unplayable):hover .index > :not(.play),
.index:has(> .play:focus-visible) > :not(.play) {
  opacity: 0;
}

.row:hover .play,
.play:focus-visible {
  opacity: 1;
}

.unplayable .play {
  display: none;
}

.song {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 100%;
  min-width: 0;
}

.album {
  min-width: 0;
  padding-right: 12px;
  .mixin-ellipsis-1();
}

.actions {
  justify-self: end;
}

.time {
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--color-font-label);
}
</style>
