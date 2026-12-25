<template>
  <div :class="$style.cell">
    <common-track-artwork :music-info="musicInfo" :size="artworkSize" />
    <div :class="$style.text">
      <div :class="$style.titleLine">
        <span class="select" :class="$style.title" :aria-label="title">{{ title }}</span>
        <slot />
      </div>
      <span class="select" :class="$style.artist" :aria-label="artist">{{ artist }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
defineProps<{
  musicInfo: LX.Music.MusicInfo | null
  title: string
  artist: string
  artworkSize: number
}>()
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.cell {
  width: 100%;
  height: 100%;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12px;
}

.text {
  min-width: 0;
  flex: auto;
  display: flex;
  flex-flow: column nowrap;
  justify-content: center;
  line-height: 1.4;
}

.titleLine {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 4px;
  overflow: hidden;
  font-size: 14.5px;

  :global(.badge) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    box-sizing: border-box;
    height: 1.55em;
    padding: .1em .35em 0;
    line-height: 1;
    font-weight: 500;
    opacity: .95;
    background-color: var(--color-surface-background);
  }

  :global(.badge + .badge) {
    margin-left: -1px;
  }
}

.title {
  min-width: 0;
  font-weight: var(--song-title-weight, 500);
  color: var(--song-title-color, inherit);
  .mixin-ellipsis-1();
}

.artist {
  color: var(--color-font-label);
  font-size: 12.5px;
  .mixin-ellipsis-1();
}
</style>
