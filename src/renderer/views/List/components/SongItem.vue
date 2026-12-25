<template>
  <div :class="$style.item">
    <material-music-title-cell :music-info="musicInfo" :title="musicInfo.name" :artist="detail" :artwork-size="songArtworkSize">
      <song-tags :music-info="musicInfo" :show-source="showSource" />
    </material-music-title-cell>
    <span class="no-select" :class="$style.time">{{ musicInfo.interval ?? '--/--' }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed } from '@common/utils/vueTools'
import SongTags from './SongTags.vue'
import { songArtworkSize } from './songItemMetrics'

// A song in a dialog, where there is no room for a column with the albums.
const props = defineProps<{
  musicInfo: LX.Music.MusicInfo
  showSource?: boolean
}>()

const detail = computed(() => [props.musicInfo.singer, props.musicInfo.meta.albumName].filter(Boolean).join(' · '))
</script>

<style lang="less" module>
.item {
  flex: auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12px;
}

.time {
  flex: none;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--color-font-label);
}
</style>
