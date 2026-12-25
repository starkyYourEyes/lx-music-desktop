<template>
  <common-page-section title="榜单精选" desc="热度、黑胶与畅销趋势" :count="charts.length">
    <ul :class="$style.charts">
      <li v-for="chart in charts" :key="chart.id" :class="[$style.chart, { [$style.readOnly]: chart.isSales }]" @click="emit('open', chart)">
        <div :class="$style.cover"><common-cover-image :src="getCoverThumbnail(chart.img)" /></div>
        <div :class="$style.text">
          <h4 v-if="chart.isSales" :class="$style.name">{{ chart.name }}</h4>
          <button v-else type="button" :class="$style.name" :aria-label="chart.name" @click.stop="emit('open', chart)">{{ chart.name }}</button>
          <p :class="$style.note">{{ chart.updateFrequency || chart.desc || '持续更新' }}</p>
          <ol>
            <li v-for="(song, index) in chart.songs" :key="index" :class="$style.song">
              <span :class="$style.rank">{{ Number(index) + 1 }}</span>
              <span :class="$style.songName">{{ song.name }}</span>
              <span :class="$style.singer">{{ song.singer }}</span>
            </li>
          </ol>
        </div>
      </li>
    </ul>
  </common-page-section>
</template>

<script setup lang="ts">
import { getCoverThumbnail } from '@renderer/utils/coverThumbnail'

defineProps<{
  charts: LX.Netease.HomeChart[]
}>()

const emit = defineEmits<{
  /** Charts of sales come without songs to play, they are only there to read. */
  open: [chart: LX.Netease.HomeChart]
}>()
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.charts {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 20rem), 1fr));
  gap: 14px;
}

.chart {
  display: flex;
  gap: 14px;
  min-width: 0;
  padding: 14px;
  .mixin-panel();
  cursor: pointer;

  &:hover {
    background-color: var(--color-surface-background-hover);
  }

  &.readOnly {
    background-color: var(--color-surface-background);
    cursor: default;
  }
}

.cover {
  flex: none;
  display: grid;
  place-items: center;
  width: 108px;
  height: 108px;
  overflow: hidden;
  border-radius: @radius-cover;
  color: var(--color-font-label);
  background-color: var(--color-fill-strong);

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  > :global(.svg-icon) {
    width: 32px;
    height: 32px;
  }
}

.text {
  flex: auto;
  min-width: 0;
}

.name {
  display: block;
  max-width: 100%;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: none;
  text-align: left;
  font-size: 15px;
  font-weight: 650;
  line-height: 1.35;
  color: var(--color-font);
  .mixin-ellipsis-1();

  button& {
    cursor: pointer;
  }

  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }
}

.note {
  margin: 1px 0 7px;
  font-size: 12.5px;
  line-height: 1.4;
  color: var(--color-font-label);
  .mixin-ellipsis-1();
}

.song {
  display: grid;
  grid-template-columns: 1rem minmax(0, auto) minmax(0, 1fr);
  gap: 6px;
  font-size: 13px;
  line-height: 1.6;
}

.rank,
.singer {
  color: var(--color-font-label);
}

.rank {
  font-variant-numeric: tabular-nums;
}

.songName,
.singer {
  .mixin-ellipsis-1();
}
</style>
