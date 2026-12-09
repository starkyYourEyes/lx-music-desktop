<template>
  <section :class="$style.profile">
    <div :class="$style.profileCover">
      <img
        v-if="activeCoverUrl"
        :key="activeCoverUrl"
        :class="$style.profileCoverImg"
        :src="activeCoverUrl"
        alt=""
        loading="lazy"
        decoding="async"
        @error="handleCoverError"
      >
      <svg v-else version="1.1" xmlns="http://www.w3.org/2000/svg" xlink="http://www.w3.org/1999/xlink" viewBox="0 0 247.498 247.498" space="preserve">
        <use xlink:href="#icon-musicFolder" />
      </svg>
    </div>
    <div :class="$style.profileInfo">
      <div :class="$style.profileTitleRow">
        <h2 :class="$style.profileTitle">{{ title }}</h2>
        <span v-if="platformProviderLabel" :class="$style.platformBadge">{{ platformProviderLabel }}</span>
        <button
          v-if="canEditProfile"
          type="button"
          :class="$style.editBtn"
          :aria-label="$t('list_profile__edit_title')"
          :title="$t('list_profile__edit_title')"
          @click="$emit('edit')"
        >
          <svg-icon name="pencil-outline" />
        </button>
      </div>
      <p :class="$style.profileMeta">
        <span>{{ $t('list_profile__song_count', { count: songCount }) }}</span>
        <template v-if="isFiltering">
          <span aria-hidden="true"> · </span>
          <span :class="$style.filterCount">{{ $t('list_profile__filter_count', { matched: matchedCount, total: songCount }) }}</span>
        </template>
        <template v-if="createdTime">
          <span aria-hidden="true"> · </span>
          <span>{{ createdTime }}{{ $t('list_profile__created_at') }}</span>
        </template>
      </p>
      <p v-if="description" :class="$style.profileDesc" :title="description">{{ description }}</p>
      <div v-if="platformFailure && songCount > 0" :class="$style.syncWarning" role="status">
        <svg-icon name="information-slab-circle-outline" :class="$style.syncWarningIcon" />
        <span :class="$style.syncWarningText" :title="platformFailure.message">{{ platformFailure.message }}</span>
        <button
          type="button"
          :class="$style.syncRetryBtn"
          @click="$emit('retry-platform')"
        >
          {{ $t('platform_playlist__retry') }}
        </button>
      </div>
      <div :class="$style.actionsRow">
        <div :class="$style.primaryActions">
          <button type="button" :class="$style.playAllBtn" :disabled="!songCount" @click="$emit('play-all')">
            <svg-icon name="play-outline" />
            <span>{{ $t('list_profile__play_all') }}</span>
          </button>
          <button type="button" :class="$style.secondaryBtn" :disabled="!songCount" @click="$emit('shuffle-play')">
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <use xlink:href="#icon-list-random" />
            </svg>
            <span>{{ $t('list_profile__shuffle_play') }}</span>
          </button>
        </div>
        <div v-if="songCount > 0 || filterText" :class="$style.filterBox">
          <svg :class="$style.filterIcon" aria-hidden="true" viewBox="0 0 30.239 30.239">
            <use xlink:href="#icon-search" />
          </svg>
          <input
            ref="filterInputRef"
            type="text"
            :value="filterText"
            :class="$style.filterInput"
            :placeholder="$t('list_profile__filter_placeholder')"
            :aria-label="$t('list_profile__filter_placeholder')"
            @input="handleFilterInput"
            @keydown.escape.stop="handleFilterEscape"
          >
          <button
            v-if="filterText"
            type="button"
            :class="$style.filterClearBtn"
            :aria-label="$t('list_profile__clear_filter')"
            :title="$t('list_profile__clear_filter')"
            @click="handleClearFilter"
          >
            <svg aria-hidden="true" viewBox="0 0 212.982 212.982">
              <use xlink:href="#icon-delete" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from '@common/utils/vueTools'

const props = defineProps<{
  title: string
  coverUrl: string
  songCount: number
  matchedCount: number
  createdTime: string
  description: string
  canEditProfile: boolean
  filterText: string
  platformProviderLabel?: string
  platformFailure?: { name: string, message: string, sourceListId: string } | null
}>()

const emit = defineEmits<{
  (e: 'edit'): void
  (e: 'play-all'): void
  (e: 'shuffle-play'): void
  (e: 'retry-platform'): void
  (e: 'update:filterText', value: string): void
}>()

const filterInputRef = ref<HTMLInputElement | null>(null)
const failedCoverUrl = ref('')

watch(() => props.coverUrl, () => {
  failedCoverUrl.value = ''
})

const activeCoverUrl = computed(() => {
  if (!props.coverUrl || props.coverUrl === failedCoverUrl.value) return ''
  return props.coverUrl
})

const isFiltering = computed(() => props.filterText.trim().length > 0)

const handleCoverError = () => {
  failedCoverUrl.value = props.coverUrl
}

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
  filterInputRef.value?.focus()
  filterInputRef.value?.select()
}

defineExpose({
  focusFilter,
})
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.profile {
  flex: none;
  display: grid;
  grid-template-columns: var(--playlist-profile-cover-size, 151px) minmax(0, 1fr);
  gap: var(--playlist-profile-gap, 32px);
  padding: var(--playlist-profile-padding-y, 19px) var(--playlist-profile-padding-x, 24px) calc(var(--playlist-profile-padding-y, 19px) - 2px);
  border-bottom: var(--color-list-header-border-bottom);
  background: transparent;
}

.profileCover {
  width: var(--playlist-profile-cover-size, 151px);
  aspect-ratio: 1 / 1;
  border-radius: 16px;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--color-primary);
  background-color: var(--color-primary-background-hover);
  box-shadow: inset 0 0 0 1px rgba(128, 128, 128, .12), 0 10px 28px rgba(0, 0, 0, .12);

  svg {
    width: 44%;
    height: 44%;
    opacity: .72;
  }
}

.profileCoverImg {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.profileInfo {
  min-width: 0;
  display: flex;
  flex-flow: column nowrap;
  align-items: stretch;
  justify-content: center;
}

.profileTitleRow {
  width: 100%;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--playlist-profile-title-gap, 10px);
}

.profileTitle {
  min-width: 0;
  font-size: var(--playlist-profile-title-size, 20.4px);
  line-height: 1.2;
  font-weight: 700;
  color: var(--color-font);
  .mixin-ellipsis-2();
}

.platformBadge {
  flex: none;
  font-size: 11px;
  line-height: 1.4;
  padding: 2px 8px;
  border-radius: 999px;
  color: var(--color-primary-font);
  background-color: var(--color-primary-background);
  white-space: nowrap;
}

.editBtn {
  flex: none;
  width: var(--playlist-profile-edit-size, 29px);
  height: var(--playlist-profile-edit-size, 29px);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  color: var(--color-button-font);
  cursor: pointer;
  padding: 0;
  border-radius: @form-radius;
  line-height: 0;
  transition: background-color .2s ease, color .2s ease;

  svg {
    width: var(--playlist-profile-edit-icon-size, 18px);
    height: var(--playlist-profile-edit-icon-size, 18px);
  }

  &:hover {
    color: var(--color-primary);
    background-color: var(--color-primary-background-hover);
  }
}

.profileMeta {
  margin-top: calc(var(--playlist-profile-meta-margin, 15px) * 0.65);
  color: var(--color-font-label);
  font-size: var(--playlist-profile-meta-size, 11.05px);
}

.filterCount {
  color: var(--color-primary-font);
  font-weight: 500;
}

.profileDesc {
  margin-top: var(--playlist-profile-desc-margin, 10px);
  max-width: 780px;
  color: var(--color-font);
  opacity: .84;
  font-size: var(--playlist-profile-desc-size, 11.9px);
  line-height: 1.45;
  white-space: pre-line;
  .mixin-ellipsis-2();
}

.syncWarning {
  margin-top: 10px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 100%;
  padding: 5px 10px;
  border-radius: 8px;
  background-color: var(--color-primary-background);
  color: var(--color-font);
  font-size: 12px;
  align-self: flex-start;
}

.syncWarningIcon {
  flex: none;
  width: 15px;
  height: 15px;
  color: var(--color-primary);
}

.syncWarningText {
  min-width: 0;
  .mixin-ellipsis-1();
}

.syncRetryBtn {
  flex: none;
  border: none;
  border-radius: 6px;
  padding: 2px 8px;
  font-size: 12px;
  cursor: pointer;
  color: var(--color-button-font);
  background-color: var(--color-button-background);
  transition: background-color .2s ease;

  &:hover {
    background-color: var(--color-button-background-hover);
  }
}

.actionsRow {
  margin-top: auto;
  padding-top: 14px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.primaryActions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.playAllBtn,
.secondaryBtn {
  display: inline-flex;
  align-items: center;
  gap: var(--playlist-profile-button-gap, 6px);
  border: none;
  border-radius: 999px;
  padding: var(--playlist-profile-button-padding-y, 8px) calc(var(--playlist-profile-button-padding-x, 14px) + 2px);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  outline: none;
  transition: background-color .2s ease, transform .2s ease, opacity .2s ease, box-shadow .2s ease;

  svg {
    width: 15px;
    height: 15px;
    flex: none;
  }

  &[disabled] {
    opacity: .45;
    cursor: default;
  }

  &:not([disabled]):active {
    transform: translateY(1px);
  }
}

.playAllBtn {
  color: #fff;
  background-color: var(--color-primary);
  box-shadow: 0 4px 14px var(--color-primary-alpha-700);

  &:not([disabled]):hover {
    background-color: var(--color-primary-dark-100);
  }
}

.secondaryBtn {
  color: var(--color-button-font);
  background-color: var(--color-button-background);

  &:not([disabled]):hover {
    background-color: var(--color-button-background-hover);
  }

  &:not([disabled]):active {
    background-color: var(--color-button-background-active);
  }
}

.filterBox {
  flex: 0 1 240px;
  min-width: 170px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 999px;
  background-color: var(--color-surface-background, var(--color-button-background));
  box-shadow: inset 0 0 0 1px rgba(128, 128, 128, .14);
  transition: background-color .2s ease, box-shadow .2s ease;

  &:focus-within {
    background-color: var(--color-surface-background-hover, var(--color-button-background-hover));
    box-shadow: inset 0 0 0 1px var(--color-primary-alpha-500);
  }
}

.filterIcon {
  flex: none;
  width: 13px;
  height: 13px;
  color: var(--color-font-label);
  opacity: .85;
}

.filterInput {
  flex: 1 1 auto;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--color-font);
  font-size: 12.5px;
  line-height: 1.5;

  &::placeholder {
    color: var(--color-font-label);
    opacity: .9;
  }
}

.filterClearBtn {
  flex: none;
  width: 18px;
  height: 18px;
  padding: 3px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--color-font-label);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color .15s ease, color .15s ease;

  svg {
    width: 100%;
    height: 100%;
  }

  &:hover {
    color: var(--color-font);
    background-color: rgba(128, 128, 128, .18);
  }
}
</style>
