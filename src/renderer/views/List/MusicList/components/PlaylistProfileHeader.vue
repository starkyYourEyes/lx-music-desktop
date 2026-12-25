<template>
  <common-sleeve-header
    :class="[$style.profile, { [$style.filtering]: isFilterOpen || filterText }]"
    :title="title" :cover-url="coverUrl" :description="description" :out="playState != 'none'"
  >
    <template #title>
      <button
        v-if="canEditProfile"
        type="button"
        class="icon-btn"
        :class="$style.edit"
        :aria-label="$t('list_profile__edit_title')"
        @click="emit('edit')"
      >
        <svg-icon name="ui-pencil" />
      </button>
    </template>
    <template #meta>
      <span v-if="platformProviderLabel" :class="$style.platform">{{ platformProviderLabel }}</span>
      <!-- One line: a space would show before the comma that `moreFacts` starts with. -->
      <span>{{ countText }}</span><span v-if="moreFacts" :class="$style.moreFacts">{{ moreFacts }}</span>
    </template>
    <template #notice>
      <div v-if="platformFailure && songCount > 0" :class="$style.syncWarning" role="status">
        <svg-icon name="ui-warning" />
        <span :class="$style.syncMessage" :title="platformFailure.message">{{ platformFailure.message }}</span>
        <button type="button" :class="$style.retry" @click="emit('retry-platform')">{{ $t('platform_playlist__retry') }}</button>
      </div>
    </template>
    <common-play-all-button :state="playState" :disabled="!songCount && playState == 'none'" @click="emit('play-all')" />
    <button type="button" class="pill-btn" :disabled="!songCount" @click="emit('shuffle-play')">
      <svg-icon name="ui-shuffle" />
      <span>{{ $t('list_profile__shuffle_play') }}</span>
    </button>
    <button type="button" class="icon-btn" :class="$style.menu" :aria-label="$t('list_profile__menu')" @click="handleMenu">
      <svg-icon name="ui-more" />
    </button>
    <template v-if="songCount > 0 || filterText">
      <!-- Where there is no room for the field, this button stands for it. -->
      <button type="button" class="icon-btn" :class="$style.filterToggle" :aria-label="$t('list_profile__filter_placeholder')" @click="focusFilter">
        <svg-icon name="ui-search" />
      </button>
      <div :class="$style.filter">
        <svg-icon name="ui-search" />
        <input
          ref="filterInputRef"
          type="text"
          :value="filterText"
          :placeholder="$t('list_profile__filter_placeholder')"
          :aria-label="$t('list_profile__filter_placeholder')"
          ignore-tip
          @input="handleFilterInput"
          @keydown.escape.stop="handleFilterEscape"
          @focus="isFilterOpen = true"
          @blur="isFilterOpen = false"
        >
        <button v-if="filterText" type="button" class="icon-btn" :aria-label="$t('list_profile__clear_filter')" @click="handleClearFilter">
          <svg-icon name="ui-close" />
        </button>
      </div>
    </template>
  </common-sleeve-header>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from '@common/utils/vueTools'
import { useI18n } from '@renderer/plugins/i18n'
import type { ListPlayState } from '@renderer/store/player/listState'

const props = defineProps<{
  title: string
  coverUrl: string
  songCount: number
  matchedCount: number
  /** All songs together, in seconds. 0 if too few songs say how long they are. */
  duration: number
  createdTime: string
  description: string
  canEditProfile: boolean
  /** What the player does with this playlist. */
  playState: ListPlayState
  filterText: string
  platformProviderLabel?: string
  platformFailure?: { name: string, message: string, sourceListId: string } | null
}>()

const emit = defineEmits<{
  (e: 'edit'): void
  (e: 'play-all'): void
  (e: 'shuffle-play'): void
  (e: 'menu', position: { x: number, y: number }): void
  (e: 'retry-platform'): void
  (e: 'update:filterText', value: string): void
}>()

const t = useI18n()

const totalTime = computed(() => {
  const minutes = Math.round(props.duration / 60)
  if (minutes < 1) return ''
  return minutes < 60
    ? t('list_profile__total_minutes', { minutes })
    : t('list_profile__total_hours', { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
})
const countText = computed(() => props.filterText.trim()
  ? t('list_profile__filter_count', { matched: props.matchedCount, total: props.songCount })
  : t('list_profile__song_count', { count: props.songCount }))
const moreFacts = computed(() => [
  props.songCount ? totalTime.value : '',
  props.createdTime && t('list_profile__created_at', { date: props.createdTime }),
].filter(Boolean).map(fact => t('list_profile__separator') + fact).join(''))

const filterInputRef = ref<HTMLInputElement | null>(null)
const isFilterOpen = ref(false)

const handleFilterInput = (event: Event) => {
  const target = event.target as HTMLInputElement | null
  emit('update:filterText', target?.value ?? '')
}

const handleClearFilter = () => {
  emit('update:filterText', '')
  filterInputRef.value?.focus()
}

const handleFilterEscape = () => {
  if (props.filterText) {
    emit('update:filterText', '')
  } else {
    filterInputRef.value?.blur()
  }
}

const focusFilter = () => {
  isFilterOpen.value = true
  void nextTick(() => {
    filterInputRef.value?.focus()
    filterInputRef.value?.select()
  })
}

const handleMenu = (event: MouseEvent) => {
  const { left, bottom } = (event.currentTarget as HTMLElement).getBoundingClientRect()
  // A menu closes on every click that reaches the document, so ask for it after this one.
  setTimeout(() => { emit('menu', { x: left, y: bottom + 4 }) })
}

defineExpose({
  focusFilter,
})
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.profile .edit {
  color: var(--color-font-label);
}

.platform {
  margin-right: 10px;
  font-weight: 600;
  color: var(--color-font);
}

.syncWarning {
  align-self: flex-start;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: 100%;
  min-height: 32px;
  margin-top: 8px;
  padding: 0 4px 0 10px;
  border-radius: @radius-control;
  font-size: 12.5px;
  background-color: var(--color-fill-strong);

  > :global(.svg-icon) {
    flex: none;
    width: 18px;
    height: 18px;
  }
}

.syncMessage {
  min-width: 0;
  .mixin-ellipsis-1();
}

.retry {
  flex: none;
  height: 26px;
  padding: 0 10px;
  border: none;
  border-radius: 6px;
  font-size: 12.5px;
  font-weight: 550;
  background-color: var(--color-button-background);
  cursor: pointer;

  &:hover {
    background-color: var(--color-button-background-hover);
  }
}

.filter {
  flex: 0 1 230px;
  min-width: 140px;
  height: 34px;
  margin-left: auto;
  padding-left: 11px;
  display: flex;
  align-items: center;
  gap: 8px;
  border-radius: @radius-control;
  color: var(--color-font-label);
  background-color: var(--color-surface-background);
  box-shadow: inset 0 0 0 1px var(--color-line);

  &:focus-within {
    background-color: var(--color-raised-background);
    box-shadow: inset 0 0 0 1px var(--color-accent);
  }

  > :global(.svg-icon) {
    flex: none;
    width: 18px;
    height: 18px;
  }

  input {
    flex: auto;
    width: 0;
    min-width: 0;
    height: 100%;
    padding: 0 8px 0 0;
    border: none;
    outline: none;
    font-size: 13.5px;
    background: none;
  }
}

.profile .filterToggle {
  display: none;
}

.filter-behind-a-button() {
  .profile .filterToggle {
    display: inline-grid;
  }
  .filter {
    display: none;
    flex-basis: 180px;
  }
  .filtering .filterToggle {
    display: none;
  }
  .filtering .filter {
    display: flex;
  }
  .menu {
    order: 1;
  }
}

@container page-region (max-width: 42rem) {
  .filter-behind-a-button();
}

// Low windows: one line, see SleeveHeader.vue.
@media (max-height: 640px) {
  .moreFacts {
    display: none;
  }
  .syncWarning {
    grid-column: 1 / -1;
    margin-top: 4px;
  }
  .filter-behind-a-button();
}
</style>
