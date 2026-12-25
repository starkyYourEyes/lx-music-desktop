<template>
  <ol :class="$style.list">
    <li v-for="(item, index) in items" :key="item.id" :class="$style.item">
      <span :class="$style.index">{{ index + 1 }}</span>
      <span :class="$style.name" :title="item.name">{{ item.name }}</span>
      <span v-if="item.note" :class="$style.note">{{ item.note }}</span>
      <div :class="$style.actions">
        <button type="button" class="icon-btn" :disabled="index == 0" :aria-label="$t('setting__order_move_up')" @click="$emit('move', item.id, -1)">
          <svg-icon name="ui-chevron-down" :class="$style.up" />
        </button>
        <button type="button" class="icon-btn" :disabled="index == items.length - 1" :aria-label="$t('setting__order_move_down')" @click="$emit('move', item.id, 1)">
          <svg-icon name="ui-chevron-down" />
        </button>
        <button v-if="removable" type="button" class="icon-btn" :aria-label="$t('setting__order_remove')" @click="$emit('remove', item.id)">
          <svg-icon name="ui-trash" />
        </button>
      </div>
    </li>
  </ol>
</template>

<script>
// A list whose order the user decides. The parent owns the order.
export default {
  props: {
    /** { id, name, note? } */
    items: {
      type: Array,
      required: true,
    },
    removable: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['move', 'remove'],
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.list {
  max-width: 560px;
}

.item {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 40px;

  + .item {
    border-top: 1px solid var(--color-line);
  }
}

.index {
  flex: none;
  min-width: 18px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--color-font-label);
}

.name {
  flex: auto;
  min-width: 0;
  .mixin-ellipsis-1();
}

.note {
  flex: none;
  font-size: 12.5px;
  color: var(--color-font-label);
}

.actions {
  flex: none;
  display: flex;
}

.up {
  transform: rotate(180deg);
}
</style>
