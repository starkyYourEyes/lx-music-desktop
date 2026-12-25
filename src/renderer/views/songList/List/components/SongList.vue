<template>
  <div :class="$style.container">
    <div v-show="!listInfo.noItemLabel" ref="dom_list" :class="$style.list" class="scroll">
      <ul :class="$style.grid">
        <li v-for="item in listInfo.list" :key="`${item.source}_${item.id}`">
          <playlist-card :playlist="item" :desc="item.author" :count="item.play_count ? String(item.play_count) : ''">
            <p v-if="visibleSource || item.total || item.time" :class="$style.facts">
              <span v-if="visibleSource" class="badge badge-theme-tertiary">{{ item.source }}</span>
              <span v-if="item.total">{{ $t('list_profile__song_count', { count: item.total }) }}</span>
              <span v-if="item.time">{{ item.time }}</span>
            </p>
          </playlist-card>
        </li>
      </ul>
      <div :class="$style.pagination">
        <material-pagination :count="listInfo.total" :limit="listInfo.limit" :page="listInfo.page" @btn-click="emit('toggle-page', $event)" />
      </div>
    </div>
    <common-list-status v-if="listInfo.noItemLabel" :class="$style.status" :label="listInfo.noItemLabel" @retry="emit('retry')" />
  </div>
</template>

<script setup lang="ts">
import { ref } from '@common/utils/vueTools'
import type { ListInfo } from '@renderer/store/songList/state'
import PlaylistCard from '../../PlaylistCard.vue'

withDefaults(defineProps<{
  listInfo: ListInfo
  visibleSource?: boolean
}>(), {
  visibleSource: false,
})

const emit = defineEmits<{
  (event: 'toggle-page', page: number): void
  (event: 'retry'): void
}>()

const dom_list = ref<HTMLElement | null>(null)

defineExpose({
  scrollTo(top: number) {
    dom_list.value?.scrollTo({ top })
  },
  getScrollTop() {
    return dom_list.value?.scrollTop ?? 0
  },
})
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.container {
  position: relative;
  flex: auto;
  min-height: 0;
  height: 100%;
}

.list {
  height: 100%;
  overflow: hidden auto;
  scrollbar-gutter: stable;
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(9.25rem, 1fr));
  gap: 26px 22px;
  // Less on the right, where the scrollbar takes its part.
  padding: 12px (@page-padding - 6px) 8px @page-padding;
}

.facts {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 3px;
  font-size: 12.5px;
  line-height: 1.4;
  color: var(--color-font-label);

  > span {
    flex: none;
  }
}

.pagination {
  text-align: center;
  padding: 15px 0;
}

.status {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
}

@media (max-height: 640px) {
  .grid {
    grid-template-columns: repeat(auto-fill, minmax(7.75rem, 1fr));
    gap: 20px 18px;
    padding: 8px 12px 8px 18px;
  }
}
</style>
