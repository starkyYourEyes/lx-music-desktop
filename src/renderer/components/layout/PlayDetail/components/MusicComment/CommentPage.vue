<template>
  <div ref="dom_page" class="scroll" :class="$style.page">
    <common-empty-state v-if="list.isLoadError" icon="ui-warning" :message="$t('comment__load_error')">
      <base-btn @click="emit('load', list.nextPage)">{{ $t('retry') }}</base-btn>
    </common-empty-state>
    <template v-else-if="list.comments.length">
      <comment-floor :class="[$style.floor, { [$style.loading]: list.isLoading }]" :comments="list.comments" />
      <div :class="$style.pagination">
        <material-pagination :count="list.total" :btn-length="5" :limit="list.limit" :page="list.page" @btn-click="emit('load', $event)" />
      </div>
    </template>
    <common-empty-state v-else icon="ui-comment" :message="$t(list.isLoading ? 'comment__loading' : 'comment__no_content')" />
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from '@common/utils/vueTools'
import CommentFloor from './CommentFloor.vue'
import type { CommentList } from './useComments'

const props = defineProps<{ list: CommentList }>()
const emit = defineEmits<{ load: [page: number] }>()

const dom_page = ref<HTMLElement | null>(null)

watch(() => props.list.comments, () => {
  dom_page.value?.scrollTo(0, 0)
}, { flush: 'post' })
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.page {
  flex: auto;
  min-height: 0;
  padding-right: 12px;
}

.floor {
  transition: opacity @transition-fast;

  &.loading {
    opacity: .4;
  }
}

.pagination {
  padding: 14px 0 18px;
  text-align: center;
}
</style>
