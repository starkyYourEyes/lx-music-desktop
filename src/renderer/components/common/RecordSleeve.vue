<template>
  <div :class="[$style.sleeve, { [$style.out]: out }]" aria-hidden="true">
    <div :class="$style.record">
      <img v-if="activeSrc" :src="activeSrc" alt="" decoding="async">
    </div>
    <div :class="$style.cover">
      <img v-if="activeSrc" :key="activeSrc" :src="activeSrc" alt="" decoding="async" @error="failedSrc = src">
      <svg-icon v-else name="ui-music-folder" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from '@common/utils/vueTools'

const props = defineProps<{
  /** The cover, printed on the sleeve and on the label of the record. */
  src: string
  /** The record is out of its sleeve: this is what the player has on. */
  out?: boolean
}>()

const failedSrc = ref('')
const activeSrc = computed(() => props.src == failedSrc.value ? '' : props.src)
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

// Whoever uses it sets --sleeve-size. The room for the record stays free while it is in its sleeve,
// so nothing beside it moves.
.sleeve {
  flex: none;
  position: relative;
  width: var(--sleeve-size, 9.25rem);
  height: var(--sleeve-size, 9.25rem);
  margin-right: calc(var(--sleeve-size, 9.25rem) * .284);
}

.record {
  position: absolute;
  top: 2.7%;
  left: 4%;
  width: 94.6%;
  height: 94.6%;
  .mixin-record();
  // In its sleeve it would only be painted for nothing.
  visibility: hidden;
  transition: transform .42s cubic-bezier(.2, .75, .2, 1), visibility 0s .42s;

  img {
    position: absolute;
    top: 19%;
    left: 19%;
    width: 62%;
    height: 62%;
    border-radius: 50%;
    object-fit: cover;
  }

  // The hole
  &::after {
    content: '';
    position: absolute;
    top: 47.6%;
    left: 47.6%;
    width: 4.8%;
    height: 4.8%;
    border-radius: 50%;
    background-color: #e9ebea;
    box-shadow: 0 0 0 1px rgba(0, 0, 0, .35);
  }
}

.out .record {
  visibility: inherit; // hidden below the now playing page
  transform: translateX(33%) rotate(24deg);
  transition: transform .42s cubic-bezier(.2, .75, .2, 1), visibility 0s;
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
  background: linear-gradient(var(--color-primary-background-hover), var(--color-primary-background-hover)) var(--color-raised-background);
  box-shadow: 0 1px 1px rgba(0, 0, 0, .2), 0 10px 24px rgba(0, 0, 0, .2);

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  > :global(.svg-icon) {
    width: 40%;
    height: 40%;
    opacity: .72;
  }

  // The opening of the sleeve
  &::after {
    content: '';
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: 7px;
    background: linear-gradient(90deg, transparent, rgba(0, 0, 0, .18) 60%, rgba(255, 255, 255, .22));
  }
}
</style>
