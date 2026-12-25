<template>
  <!-- Both sides are equally wide, which keeps the play button in the middle of the window. -->
  <div :class="$style.transport">
    <div :class="[$style.side, $style.left]">
      <slot name="before" />
      <button type="button" class="icon-btn" :class="$style.btn" :aria-label="$t('player__prev')" @click="playPrev()" v-on="playButtonEvents.prev">
        <svg-icon name="ui-prev" />
      </button>
    </div>
    <button type="button" :class="$style.playBtn" :aria-label="isPlay ? $t('player__pause') : $t('player__play')" @click="togglePlay">
      <svg-icon :name="isPlay ? 'ui-pause' : 'ui-play'" />
    </button>
    <div :class="$style.side">
      <button type="button" class="icon-btn" :class="$style.btn" :aria-label="$t('player__next')" @click="playNext()" v-on="playButtonEvents.next">
        <svg-icon name="ui-next" />
      </button>
      <slot name="after" />
    </div>
  </div>
</template>

<script setup>
import { playNext, playPrev, togglePlay } from '@renderer/core/player'
import { playButtonEvents } from '@renderer/core/player/playButtonEvents'
import { isPlay } from '@renderer/store/player/state'
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.transport {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 10px;
}

.side {
  display: flex;
  align-items: center;
  gap: 6px;
}
.left {
  justify-content: flex-end;
}

.btn {
  width: 38px;
  height: 38px;

  :global(.svg-icon) {
    width: 22px;
    height: 22px;
  }
}

@container player-region (max-width: 59rem) {
  .transport {
    gap: 6px;
  }
  .side {
    gap: 2px;
  }
  .btn {
    width: 34px;
  }
}
@container player-region (max-width: 51rem) {
  .transport {
    grid-template-columns: auto auto auto;
  }
}

.playBtn {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  padding: 0;
  border: none;
  border-radius: 50%;
  color: var(--color-on-accent);
  background-color: var(--color-accent);
  cursor: pointer;
  transition: transform .12s ease-out;

  :global(.svg-icon) {
    width: 22px;
    height: 22px;
  }

  &:hover {
    transform: scale(1.05);
  }
  &:active {
    transform: scale(.97);
  }
  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }
}
</style>
