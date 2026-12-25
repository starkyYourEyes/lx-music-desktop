<template>
  <section class="comment" :class="$style.comment" :aria-label="title">
    <header :class="$style.header">
      <h2 :title="title">{{ title }}</h2>
      <button v-if="isAvailable" type="button" class="icon-btn" :aria-label="$t('comment__refresh')" @click="showComments(musicInfo)">
        <svg-icon name="ui-sync" />
      </button>
      <button type="button" class="icon-btn" :aria-label="$t('close')" @click="emit('close')">
        <svg-icon name="ui-close" />
      </button>
    </header>
    <template v-if="isAvailable">
      <base-tab v-model="type" :list="tabs" />
      <comment-page v-for="tab in tabs" v-show="tab.id == type" :key="tab.id" role="tabpanel" :aria-label="tab.label" :list="lists[tab.id]" @load="load(tab.id, $event)" />
    </template>
    <common-empty-state v-else icon="ui-comment" :message="$t('comment__unavailable')" />
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from '@common/utils/vueTools'
import { useI18n } from '@renderer/plugins/i18n'
import CommentPage from './CommentPage.vue'
import useComments, { type CommentType } from './useComments'

const props = withDefaults(defineProps<{
  show?: boolean
  musicInfo?: LX.Music.MusicInfo | LX.Download.ListItem | null
}>(), {
  show: false,
  musicInfo: null,
})
const emit = defineEmits<{ close: [] }>()

const t = useI18n()
const type = ref<CommentType>('hot')
const { song, isAvailable, lists, load, showComments } = useComments()

const title = computed(() => song.value ? t('comment__title', { name: song.value.name }) : t('comment__show'))

const withTotal = (label: string, total: number) => total ? `${label} (${total})` : label
const tabs = computed<Array<{ id: CommentType, label: string }>>(() => [
  { id: 'hot', label: withTotal(t('comment__hot_title'), lists.hot.total) },
  { id: 'new', label: withTotal(t('comment__new_title'), lists.new.total) },
])

// The song may change while its comments are being read: another one's are shown on request.
watch(() => props.show, show => {
  if (show) showComments(props.musicInfo)
}, { immediate: true })
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.comment {
  display: flex;
  flex-flow: column nowrap;
  min-height: 0;
  overflow: hidden;
}

.header {
  flex: none;
  display: flex;
  align-items: center;
  gap: 2px;
  padding-bottom: 4px;

  h2 {
    flex: auto;
    min-width: 0;
    font-size: 16px;
    font-weight: 600;
    line-height: 1.3;
    .mixin-ellipsis-1();
  }
}
</style>
