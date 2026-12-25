<template>
  <button type="button" class="pill-btn primary">
    <svg-icon :name="state == 'playing' ? 'ui-pause' : 'ui-play'" />
    <span>{{ $t(label) }}</span>
  </button>
</template>

<script setup lang="ts">
import { computed } from '@common/utils/vueTools'
import type { ListPlayState } from '@renderer/store/player/listState'

/** Plays a whole list. Once the player is on it, the same button pauses and goes on. */
const props = defineProps<{ state: ListPlayState }>()

const label = computed(() => {
  switch (props.state) {
    case 'playing': return 'player__pause'
    case 'paused': return 'list_profile__resume'
    default: return 'list_profile__play_all'
  }
})
</script>
