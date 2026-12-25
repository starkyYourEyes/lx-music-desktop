<template>
  <section :class="$style.header" :style="{ '--profile-scale': scale }">
    <common-record-sleeve :src="coverUrl" :out="out" />
    <div :class="$style.info">
      <div :class="$style.titleRow">
        <h2 :class="$style.title" :title="title">{{ title }}</h2>
        <slot name="title" />
      </div>
      <p :class="$style.meta"><slot name="meta" /></p>
      <p v-if="description" :class="$style.description" :title="description">{{ description }}</p>
      <slot name="notice" />
      <div :class="$style.actions"><slot /></div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from '@common/utils/vueTools'
import { appSetting } from '@renderer/store/setting'

defineProps<{
  title: string
  coverUrl: string
  description?: string
  /** The record is out of its sleeve: this is what the player has on. */
  out?: boolean
}>()

// The setting goes from 60 to 140; its default of 85 is the size the header is designed in.
const scale = computed(() => (Math.min(140, Math.max(60, Number(appSetting['list.playlistProfileScale']) || 85)) / 85).toFixed(3))
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.header {
  --sleeve-size: calc(9.25rem * var(--profile-scale));
  display: flex;
  gap: 24px;
  padding: 14px @page-padding 22px;
}

.info {
  flex: auto;
  min-width: 0;
  padding-top: 6px;
  display: flex;
  flex-flow: column nowrap;
}

.titleRow {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.title {
  min-width: 0;
  font-size: calc(30px * var(--profile-scale));
  line-height: 1.2;
  font-weight: 650;
  letter-spacing: -.01em;
  .mixin-ellipsis-1();
}

.meta {
  margin-top: 8px;
  font-size: 13.5px;
  color: var(--color-font-label);
  .mixin-ellipsis-1();
}

.description {
  margin-top: 6px;
  max-width: 720px;
  font-size: 13px;
  line-height: 1.45;
  color: var(--color-font-label);
  .mixin-ellipsis-2();
}

.actions {
  margin-top: auto;
  padding-top: 12px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

// Low windows: one line, so that songs are in view.
@media (max-height: 640px) {
  .header {
    --sleeve-size: 4rem;
    gap: 16px;
    padding: 4px 18px 12px;
  }
  .info {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-content: center;
    column-gap: 12px;
    padding-top: 0;
  }
  .title {
    font-size: 20px;
  }
  .meta {
    margin-top: 2px;
    font-size: 12.5px;
  }
  .description {
    display: none;
  }
  .actions {
    grid-area: 1 / 2 / 3;
    align-self: center;
    flex-wrap: nowrap;
    margin: 0;
    padding: 0;
  }
}
</style>
