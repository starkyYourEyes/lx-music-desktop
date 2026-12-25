<template lang="pug">
div(:class="$style.root")
  OrderList(v-if="fallbackEntries.length" :items="fallbackEntries" removable @move="moveSource" @remove="removeSource")
  p.tip(v-else) {{ $t('setting__basic_source_fallback_empty') }}
  button.tool-btn(
    type="button" :disabled="!availableSources.length"
    :aria-label="availableSources.length ? undefined : $t('setting__basic_source_fallback_no_available')"
    @click.stop="isShowPicker = true")
    svg-icon(name="ui-plus")
    | {{ $t('setting__basic_source_fallback_add') }}
  FallbackSourcePicker(v-model:show="isShowPicker" :sources="availableSources" :groups="sourceGroups" @add="addSources")
</template>

<script setup lang="ts">
import { computed, ref } from '@common/utils/vueTools'
import {
  addPlaybackFallback,
  getAddablePlaybackSources,
  movePlaybackFallback,
  removePlaybackFallback,
} from '@common/utils/playbackSourceSetting'
import FallbackSourcePicker from './FallbackSourcePicker.vue'
import OrderList from './common/OrderList.vue'

interface ApiSourceOption {
  id: string
  label: string
  disabled: boolean
  shortName?: string
  desc?: string
  group?: string
  subGroup?: string
}

interface SourceGroup {
  id: string
  name: string
}

interface Props {
  sources: ApiSourceOption[]
  sourceGroups?: SourceGroup[]
  primaryId: string
  fallbackIds: string[]
}

const props = withDefaults(defineProps<Props>(), {
  sourceGroups: () => [],
})
const emit = defineEmits<{
  'update:fallbackIds': [ids: string[]]
}>()

const availableSources = computed(() => getAddablePlaybackSources(
  props.sources,
  props.primaryId,
  props.fallbackIds,
))
const fallbackEntries = computed(() => props.fallbackIds.map((id: string) => ({
  id,
  name: props.sources.find((source: ApiSourceOption) => source.id == id)?.label ?? id,
})))
const isShowPicker = ref(false)

const addSources = (ids: string[]) => {
  const fallbackIds = ids.reduce((list: string[], id: string) => addPlaybackFallback(list, id), props.fallbackIds)
  emit('update:fallbackIds', fallbackIds)
}
const moveSource = (apiId: string, offset: -1 | 1) => {
  emit(
    'update:fallbackIds',
    movePlaybackFallback(props.fallbackIds, apiId, offset),
  )
}
const removeSource = (apiId: string) => {
  emit(
    'update:fallbackIds',
    removePlaybackFallback(props.fallbackIds, apiId),
  )
}
</script>

<style lang="less" module>
.root {
  display: grid;
  justify-items: start;
  gap: 10px;
  min-width: 0;

  > ol {
    justify-self: stretch;
  }
}
</style>
