<template>
  <div :class="[$style.card, { [$style.playing]: playing }]" @click="emit('open')">
    <div :class="$style.sleeve">
      <div :class="$style.record" />
      <div :class="$style.cover">
        <img v-if="img && img != failedImg" loading="lazy" decoding="async" :src="img" alt="" draggable="false" @error="failedImg = img">
        <svg-icon v-else name="ui-music-folder" />
      </div>
      <button v-if="playLabel" type="button" :class="[$style.play, { [$style.loading]: loading }]" :aria-label="playLabel" :disabled="loading" @click.stop="emit('play')">
        <svg-icon :name="loading ? 'ui-disc' : playing ? 'ui-pause' : 'ui-play'" :class="{ turning: loading }" />
      </button>
    </div>
    <button type="button" :class="$style.name" :aria-label="name" @click.stop="emit('open')"><span>{{ name }}</span></button>
    <p v-if="desc || count" :class="$style.line">
      <span :class="$style.desc">{{ desc }}</span>
      <span v-if="count" :class="$style.count"><svg-icon name="ui-headphones" />{{ count }}</span>
    </p>
    <slot />
  </div>
</template>

<script setup lang="ts">
import { ref } from '@common/utils/vueTools'

defineProps<{
  name: string
  img?: string
  /** Usually who made it. */
  desc?: string
  /** How often it was played, as the platform writes it. */
  count?: string
  /** What its button does. Without a label there is no button. */
  playLabel?: string
  /** The player is on it. While it is, the record is out of its sleeve. */
  playing?: boolean
  /** Its songs are on their way to the player. */
  loading?: boolean
}>()

const emit = defineEmits<(event: 'open' | 'play') => void>()

const failedImg = ref<string>()
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.card {
  min-width: 0;
  cursor: pointer;
}

.sleeve {
  position: relative;
  aspect-ratio: 1;
}

// Shows between this sleeve and the next one, which covers what goes beyond.
.record {
  position: absolute;
  top: 2.7%;
  left: 4%;
  width: 94.6%;
  height: 94.6%;
  .mixin-record();
  visibility: hidden;
  transition: transform .28s cubic-bezier(.2, .75, .2, 1), visibility 0s .28s;
}

.card:hover,
.card:has(:focus-visible),
.playing {
  .record {
    visibility: inherit; // hidden below the now playing page
    transform: translateX(14%);
    transition: transform .28s cubic-bezier(.2, .75, .2, 1), visibility 0s;
  }
}

.cover {
  position: relative;
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: @radius-cover;
  color: var(--color-accent-font);
  background: linear-gradient(var(--color-fill-strong), var(--color-fill-strong)) var(--color-raised-background);
  box-shadow: 0 1px 2px rgba(0, 0, 0, .18), 0 4px 14px rgba(0, 0, 0, .12);

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  > :global(.svg-icon) {
    width: 36%;
    height: 36%;
    opacity: .72;
  }

  // The opening of the sleeve
  &::after {
    content: '';
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: 5px;
    background: linear-gradient(90deg, transparent, rgba(0, 0, 0, .16) 60%, rgba(255, 255, 255, .2));
  }
}

.play {
  position: absolute;
  right: 10px;
  bottom: 10px;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: none;
  border-radius: 50%;
  color: var(--color-on-accent);
  background-color: var(--color-accent);
  box-shadow: 0 2px 10px rgba(0, 0, 0, .32);
  cursor: pointer;
  opacity: 0;
  transform: translateY(4px);
  transition: .16s ease;
  transition-property: opacity, transform;

  .card:hover &,
  .playing &,
  &.loading,
  &:focus-visible {
    opacity: 1;
    transform: none;
  }

  > :global(.svg-icon) {
    width: 20px;
    height: 20px;
  }

  &:hover {
    background-color: color-mix(in srgb, var(--color-accent) 88%, var(--color-1000));
  }

  &:focus-visible {
    outline: 2px solid var(--color-raised-background);
    outline-offset: -4px;
  }

  &.loading {
    cursor: default;
  }
}

.name {
  display: block;
  max-width: 100%;
  margin-top: 9px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: none;
  text-align: left;
  font-size: 14px;
  font-weight: 550;
  line-height: 1.38;
  color: var(--color-font);
  cursor: pointer;

  > span {
    .mixin-ellipsis-2();
  }

  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }
}

.line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 3px;
  font-size: 12.5px;
  line-height: 1.4;
  color: var(--color-font-label);
}

.desc {
  min-width: 0;
  .mixin-ellipsis-1();
}

.count {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-variant-numeric: tabular-nums;

  > :global(.svg-icon) {
    width: 14px;
    height: 14px;
  }
}
</style>
