<template>
  <nav v-if="maxPage > 1" :class="$style.pagination">
    <button type="button" class="icon-btn" :aria-label="$t('pagination__prev')" :disabled="page <= 1" @click="handleClick(page - 1)">
      <svg-icon name="ui-back" />
    </button>
    <template v-for="(item, index) in items" :key="index">
      <span v-if="item == null" :class="$style.gap">…</span>
      <button v-else type="button" :class="$style.page" :aria-label="$t('pagination__page', { num: item })" :aria-current="item == page ? 'page' : undefined" @click="item != page && handleClick(item)">{{ item }}</button>
    </template>
    <button type="button" class="icon-btn" :aria-label="$t('pagination__next')" :disabled="page >= maxPage" @click="handleClick(page + 1)">
      <svg-icon name="ui-chevron-right" />
    </button>
  </nav>
</template>

<script>
import { computed } from '@common/utils/vueTools'

export default {
  props: {
    count: {
      type: Number,
      default: 0,
    },
    limit: {
      type: Number,
      default: 10,
    },
    page: {
      type: Number,
      default: 1,
    },
    btnLength: {
      type: Number,
      default: 7,
    },
  },
  emits: ['btn-click'],
  setup(props, { emit }) {
    const maxPage = computed(() => {
      return Math.ceil(props.count / props.limit) || 1
    })
    const pageEvg = computed(() => {
      return Math.floor(props.btnLength / 2)
    })
    const pages = computed(() => {
      if (maxPage.value <= props.btnLength) return Array.from({ length: maxPage.value }, (_, i) => i + 1)
      let start = props.page - pageEvg.value > 1
        // eslint-disable-next-line @typescript-eslint/restrict-plus-operands
        ? maxPage.value - props.page < pageEvg.value + 1
          ? maxPage.value - (props.btnLength - 1)
          : props.page - pageEvg.value
        : 1
      return Array.from({ length: props.btnLength }, (_, i) => start + i)
    })
    // With the first and the last page at the ends, and null for the pages left out between.
    const items = computed(() => {
      const first = pages.value[0]
      const last = pages.value[pages.value.length - 1]
      const items = [...pages.value]
      if (first > 2) items.unshift(1, null)
      else if (first == 2) items.unshift(1)
      if (last < maxPage.value - 1) items.push(null, maxPage.value)
      else if (last == maxPage.value - 1) items.push(maxPage.value)
      return items
    })

    const handleClick = (page) => {
      emit('btn-click', page)
    }

    return {
      maxPage,
      items,
      handleClick,
    }
  },
}
</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.pagination {
  display: inline-flex;
  flex-flow: row wrap;
  align-items: center;
  gap: 2px;
}

.page {
  min-width: 34px;
  height: 34px;
  padding: 0 8px;
  border: none;
  border-radius: @radius-control;
  color: var(--color-font);
  background-color: transparent;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;

  &:hover {
    background-color: var(--color-fill);
  }
  &:active {
    background-color: var(--color-fill-strong);
  }
  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: -2px;
  }

  &[aria-current] {
    color: var(--color-accent-font);
    background-color: var(--color-fill-strong);
    font-weight: 600;
    cursor: default;
  }
}

.gap {
  width: 20px;
  color: var(--color-font-label);
  text-align: center;
}
</style>
