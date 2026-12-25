<template>
  <span v-for="tag in tags" :key="tag.text" class="no-select badge" :class="`badge-theme-${tag.variant}`">{{ tag.text }}</span>
</template>

<script setup lang="ts">
import { computed } from '@common/utils/vueTools'
import { getSongTags } from '@renderer/components/material/songTag'
import { useI18n } from '@renderer/plugins/i18n'

// The tags of a song in a dialog, the same as behind its title in a list, see SongRow.vue.
const props = defineProps<{
  musicInfo: LX.Music.MusicInfo
  showSource?: boolean
}>()

const t = useI18n()
const tags = computed(() => getSongTags(props.musicInfo, props.showSource, t))
</script>
