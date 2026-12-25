<template>
  <ul v-if="cards.length" :class="$style.cards">
    <li v-for="card in cards" :key="card.id" :class="$style.card" @click="emit('open', card)">
      <div :class="$style.sleeve">
        <common-record-sleeve :src="getCoverThumbnail(card.img)" :out="isCardPlaying(card)" />
        <button type="button" :class="$style.play" :aria-label="getCardPlayLabel(card)" :disabled="isCardLoading(card)" @click.stop="emit('toggle-play', card)">
          <svg-icon :name="isCardLoading(card) ? 'ui-disc' : isCardPlaying(card) ? 'ui-pause' : 'ui-play'" :class="{ turning: isCardLoading(card) }" />
        </button>
      </div>
      <div :class="$style.text">
        <button type="button" :class="$style.name" :aria-label="card.name" @click.stop="emit('open', card)"><span>{{ card.name }}</span></button>
        <p v-if="card.desc || card.author" :class="$style.desc" :title="card.desc || card.author">{{ card.desc || card.author }}</p>
      </div>
    </li>
  </ul>
</template>

<script setup lang="ts">
import { getCoverThumbnail } from '@renderer/utils/coverThumbnail'
import type { FeatureCard } from '../types'

/** What a platform puts together anew for the listener: the daily songs, a radio. */
withDefaults(defineProps<{
  cards: FeatureCard[]
  isCardPlaying: (card: any) => boolean
  isCardLoading?: (card: any) => boolean
  getCardPlayLabel: (card: any) => string
}>(), {
  isCardLoading: () => false,
})

const emit = defineEmits<(event: 'open' | 'toggle-play', card: any) => void>()
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.cards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}

.card {
  --sleeve-size: 6.75rem;
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
  padding: 14px;
  .mixin-panel();
  cursor: pointer;

  &:hover {
    background-color: var(--color-surface-background-hover);
  }
}

.sleeve {
  flex: none;
  position: relative;
}

.play {
  position: absolute;
  right: calc(var(--sleeve-size) * .284 + 8px); // beside the sleeve is the room of the record
  bottom: 8px;
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  padding: 0;
  border: none;
  border-radius: 50%;
  color: var(--color-on-accent);
  background-color: var(--color-accent);
  box-shadow: 0 2px 10px rgba(0, 0, 0, .32);
  cursor: pointer;

  > :global(.svg-icon) {
    width: 19px;
    height: 19px;
  }

  &:hover {
    background-color: color-mix(in srgb, var(--color-accent) 88%, var(--color-1000));
  }

  &:focus-visible {
    outline: 2px solid var(--color-raised-background);
    outline-offset: -4px;
  }

  &:disabled {
    cursor: default;
  }
}

.text {
  flex: auto;
  min-width: 0;
}

.name {
  max-width: 100%;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: none;
  text-align: left;
  font-size: 17px;
  font-weight: 650;
  line-height: 1.32;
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

.desc {
  margin-top: 5px;
  font-size: 13px;
  line-height: 1.42;
  color: var(--color-font-label);
  .mixin-ellipsis-2();
}

@container page-region (max-width: 58rem) {
  .card {
    --sleeve-size: 5rem;
    gap: 8px;
    padding: 10px;
  }
  .play {
    right: calc(var(--sleeve-size) * .284 + 5px);
    bottom: 5px;
    width: 32px;
    height: 32px;
  }
  .name {
    font-size: 15px;
  }
  .desc {
    margin-top: 3px;
    font-size: 12.5px;
  }
}
@container page-region (max-width: 46rem) {
  .card {
    --sleeve-size: 4rem;
  }
}
</style>
