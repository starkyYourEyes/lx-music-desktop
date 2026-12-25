<template>
  <img v-if="src && failed != attempt" :src="src" alt="" loading="lazy" decoding="async" draggable="false" @error="failed = attempt">
  <svg-icon v-else :name="icon" />
</template>

<script lang="ts">
import { computed, ref } from '@common/utils/vueTools'

// Covers that could not be loaded without a connection are tried again when it is back:
// those of the sidebar are there from the start of the app to its end.
const connections = ref(0)
window.addEventListener('online', () => { connections.value++ })
</script>

<script setup lang="ts">
/** A cover. An icon is in its place while there is none, and when it can not be loaded. */
const props = withDefaults(defineProps<{
  src: string
  icon?: string
}>(), { icon: 'ui-disc' })

const attempt = computed(() => `${connections.value} ${props.src}`)
const failed = ref('')
</script>
