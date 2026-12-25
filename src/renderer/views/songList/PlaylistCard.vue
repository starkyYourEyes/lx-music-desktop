<template>
  <material-cover-card
    :name="playlist.name"
    :img="getCoverThumbnail(playlist.img)"
    :desc="desc"
    :count="count"
    :play-label="$t(getPlayState(playlist.id, playlist.source) == 'playing' ? 'player__pause' : 'list__play')"
    :playing="getPlayState(playlist.id, playlist.source) == 'playing'"
    :loading="isLoading(playlist.id, playlist.source)"
    @open="open"
    @play="togglePlaylist(playlist.id, playlist.source)"
  >
    <slot />
  </material-cover-card>
</template>

<script setup lang="ts">
import { useRoute, useRouter } from '@common/utils/vueRouter'
import { getCoverThumbnail } from '@renderer/utils/coverThumbnail'
import { usePlaylistPlayback } from './usePlaylistPlayback'

/** A playlist of a platform. The card opens its page, the button on it plays it from here. */
const props = defineProps<{
  playlist: { id: string, source: LX.OnlineSource, name: string, img: string }
  /** One line below the name. */
  desc?: string
  count?: string
}>()

const router = useRouter()
const route = useRoute()
const { getPlayState, isLoading, togglePlaylist } = usePlaylistPlayback()

const open = () => {
  const { source, id, name, img } = props.playlist
  void router.push({
    path: '/songList/detail',
    query: {
      source,
      id,
      name,
      picUrl: img,
      fromName: route.name as string,
    },
  })
}
</script>
