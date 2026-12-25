<template>
  <ul>
    <li v-for="item in comments" :key="item.id" :class="$style.item">
      <img v-if="item.avatar && !failedAvatars.has(item.avatar)" :class="$style.avatar" :src="item.avatar" alt="" loading="lazy" decoding="async" @error="failedAvatars.add(item.avatar)">
      <span v-else :class="$style.avatar"><svg-icon name="ui-user" /></span>
      <div :class="$style.body">
        <div :class="$style.head">
          <span class="select" :class="$style.name">{{ item.userName }}</span>
          <time v-if="item.timeStr">{{ item.timeStr }}</time>
          <span v-if="item.location">{{ $t('comment__location', { location: item.location }) }}</span>
          <span v-if="item.likedCount != null" :class="$style.likes"><svg-icon name="ui-thumb-up" />{{ item.likedCount }}</span>
        </div>
        <p class="select" :class="$style.text">{{ item.text }}</p>
        <div v-if="item.images?.length" :class="$style.images">
          <img v-for="url in item.images" :key="url" :src="url" alt="" loading="lazy" decoding="async">
        </div>
        <comment-floor v-if="item.reply?.length" :class="$style.reply" :comments="item.reply" />
      </div>
    </li>
  </ul>
</template>

<script setup lang="ts">
import { reactive } from '@common/utils/vueTools'
import type { Comment } from './useComments'

defineProps<{ comments: Comment[] }>()

const failedAvatars = reactive(new Set<string>())
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.item {
  display: flex;
  gap: 12px;
  padding: 14px 0;

  + .item {
    border-top: 1px solid var(--color-line);
  }
}

.avatar {
  flex: none;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  object-fit: cover;
  color: var(--color-font-label);
  background-color: var(--color-fill-strong);

  > :global(.svg-icon) {
    display: block;
    width: 56%;
    height: 56%;
    margin: 22%;
  }
}

.body {
  flex: auto;
  min-width: 0;
}

.head {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--color-font-label);
  font-size: 12px;
  line-height: 1.4;
  white-space: nowrap;
}

.name {
  min-width: 0;
  color: var(--color-font);
  font-size: 13px;
  font-weight: 600;
  .mixin-ellipsis-1();
}

.likes {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  font-variant-numeric: tabular-nums;

  :global(.svg-icon) {
    width: 15px;
    height: 15px;
  }
}

.text {
  margin-top: 4px;
  font-size: 14px;
  line-height: 1.6;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.images {
  display: flex;
  flex-flow: row wrap;
  gap: 6px;
  margin-top: 8px;

  img {
    max-width: 240px;
    border-radius: 4px;
  }
}

.reply {
  margin-top: 10px;
  padding-left: 14px;
  border-left: 2px solid var(--color-line);

  .item {
    padding: 8px 0;

    + .item {
      border-top: none;
    }
  }
  .avatar {
    width: 26px;
    height: 26px;
  }
}
</style>
