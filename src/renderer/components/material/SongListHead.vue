<template>
  <div class="song-columns" :class="$style.head">
    <span class="song-col-index">#</span>
    <span class="song-col-song">{{ $t('music_title') }}</span>
    <!-- For the list whose rows have other columns, see SongRow.vue -->
    <slot>
      <span class="song-col-album">{{ $t('list__album') }}</span>
      <span class="song-col-source">{{ $t('list__source') }}</span>
      <span class="song-col-time">{{ $t('music_time') }}</span>
    </slot>
  </div>
</template>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.head {
  flex: none;
  height: 36px;
  font-size: 12.5px;
  color: var(--color-font-label);

  span {
    .mixin-ellipsis-1();
  }
}
</style>
