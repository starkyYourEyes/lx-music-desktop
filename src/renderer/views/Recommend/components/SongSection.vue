<template>
  <common-page-section
    :title="title" :desc="desc" :count="songs.length" :loading="loading" :error="error" :empty-text="emptyText" :refresh-label="refreshLabel"
    @refresh="emit('refresh')"
  >
    <template #actions>
      <button v-if="songs.length" type="button" class="tool-btn" @click="emit('play-all')">
        <svg-icon :name="playing ? 'ui-pause' : 'ui-play'" />
        <span>{{ $t(playing ? 'player__pause' : 'list_profile__play_all') }}</span>
      </button>
      <slot name="actions" />
    </template>
    <ul :class="$style.songs">
      <li v-for="(song, index) in songs" :key="song.id" :class="[$style.song, { [$style.current]: isSongCurrent(song) }]" @click="emit('play', index)">
        <div :class="$style.cover">
          <img v-if="song.meta.picUrl && song.meta.picUrl != failedCovers[song.id]" :src="getCoverThumbnail(song.meta.picUrl, 'row')" loading="lazy" decoding="async" alt="" draggable="false" @error="handleCoverError(song)">
          <svg-icon v-else name="ui-disc" />
          <material-playing-bars v-if="isSongCurrent(song)" :class="$style.bars" />
          <button type="button" :class="$style.play" :aria-label="$t(isSongCurrent(song) && isPlay ? 'player__pause' : 'list__play')" @click.stop="emit('play', index)">
            <svg-icon :name="isSongCurrent(song) && isPlay ? 'ui-pause' : 'ui-play'" />
          </button>
        </div>
        <div :class="$style.text">
          <p :class="$style.name">{{ song.name }}</p>
          <p :class="$style.singer"><span v-if="song.meta.recommendTag" :class="$style.reason">{{ song.meta.recommendTag }}</span>{{ song.singer || song.meta.albumName }}</p>
        </div>
        <button
          type="button" class="icon-btn" :class="[$style.favorite, { [$style.isFavorite]: isFavoriteSong(song.id) }]"
          :aria-label="$t(isFavoriteSong(song.id) ? 'list__unfavorite' : 'list__favorite')" :aria-pressed="isFavoriteSong(song.id)"
          @click.stop="toggleFavoriteSong(song)"
        >
          <svg-icon :name="isFavoriteSong(song.id) ? 'ui-heart-fill' : 'ui-heart'" />
        </button>
      </li>
    </ul>
    <template #placeholder>
      <div :class="$style.songs" aria-hidden="true">
        <span v-for="index in 9" :key="index" :class="$style.blank" />
      </div>
    </template>
  </common-page-section>
</template>

<script setup lang="ts">
import { reactive, watch } from '@common/utils/vueTools'
import { isPlay } from '@renderer/store/player/state'
import { isFavoriteSong, lookUpFavoriteSong, toggleFavoriteSong } from '@renderer/store/list/favorite'
import { getCoverThumbnail } from '@renderer/utils/coverThumbnail'

/** A dozen songs in columns. A click plays the song, and the others after it. */
const props = withDefaults(defineProps<{
  title: string
  desc?: string
  songs: LX.Music.MusicInfoOnline[]
  loading?: boolean
  error?: string
  emptyText?: string
  refreshLabel?: string
  /** The songs of this section are playing. */
  playing?: boolean
  /** The player is on this song of the section, playing or paused. */
  isSongCurrent: (song: any) => boolean
}>(), {
  desc: '',
  error: '',
  emptyText: '',
  refreshLabel: '',
})

const emit = defineEmits<{
  refresh: []
  play: [index: number]
  'play-all': []
}>()

const failedCovers = reactive<Record<string, string>>({})
const handleCoverError = ({ id, meta }: LX.Music.MusicInfoOnline) => { failedCovers[id] = meta.picUrl ?? '' }

watch(() => props.songs, songs => {
  for (const { id } of songs) lookUpFavoriteSong(id)
}, { immediate: true })
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.songs {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 2px 14px;
  margin: 0 -8px;
}

.song {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  height: 58px;
  padding: 0 8px;
  border-radius: @radius-control;
  cursor: pointer;

  &:hover {
    background-color: var(--color-fill);
  }
}

.current {
  background-color: var(--color-fill-strong);

  .name {
    font-weight: 650;
    color: var(--color-accent-font);
  }
}

.cover {
  flex: none;
  position: relative;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  overflow: hidden;
  border-radius: @radius-cover;
  color: var(--color-font-label);
  background-color: var(--color-fill-strong);

  > * {
    grid-area: 1 / 1;
  }
  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  > :global(.svg-icon) {
    width: 20px;
    height: 20px;
  }
}

// On the cover, darkened for them
.play,
.cover .bars {
  position: relative;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  color: #fff;
  background-color: rgba(0, 0, 0, .46);
}

.cover .bars {
  justify-content: center;
  padding: 15px 0;
}

.play {
  display: grid;
  place-items: center;
  padding: 0;
  border: none;
  background-color: rgba(0, 0, 0, .56);
  cursor: pointer;
  opacity: 0;

  .song:hover &,
  &:focus-visible {
    opacity: 1;
  }

  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: -2px;
  }

  > :global(.svg-icon) {
    width: 20px;
    height: 20px;
  }
}

.text {
  flex: auto;
  min-width: 0;
}

.name {
  font-size: 14.5px;
  line-height: 1.4;
  .mixin-ellipsis-1();
}

.singer {
  margin-top: 1px;
  font-size: 12.5px;
  line-height: 1.4;
  color: var(--color-font-label);
  .mixin-ellipsis-1();
}

.reason {
  margin-right: 8px;
  color: var(--color-accent-font);
}

.song .favorite {
  opacity: 0;

  &.isFavorite,
  .song:hover &,
  &:focus-visible {
    opacity: 1;
  }
}

.blank {
  height: 58px;

  &::before {
    content: '';
    display: block;
    width: 44px;
    height: 44px;
    margin: 7px 8px;
    border-radius: @radius-cover;
    background-color: var(--color-fill-strong);
  }
}

@container page-region (max-width: 54rem) {
  .songs {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@container page-region (max-width: 32rem) {
  .songs {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
