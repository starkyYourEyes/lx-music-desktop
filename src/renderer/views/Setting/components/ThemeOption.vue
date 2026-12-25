<template>
  <li :class="$style.item">
    <button type="button" :class="$style.button" :aria-pressed="active" @click="$emit('select')">
      <span :class="$style.picture"><slot /></span>
      <span :class="$style.name" :title="name">{{ name }}</span>
    </button>
    <button v-if="editLabel" type="button" class="icon-btn" :class="$style.edit" :aria-label="editLabel" @click="$emit('edit')">
      <svg-icon name="ui-pencil" />
    </button>
  </li>
</template>

<script setup lang="ts">
// One theme to choose. Its colours come in as CSS variables with the `style` attribute.
withDefaults(defineProps<{
  name: string
  active?: boolean
  /** Shows a pencil on the picture. */
  editLabel?: string
}>(), {
  active: false,
  editLabel: '',
})

defineEmits<{
  select: []
  edit: []
}>()
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.item {
  position: relative;
  width: 84px;
}

.button {
  display: block;
  width: 100%;
  padding: 0;
  border: none;
  background: none;
  font-size: 13px;
  text-align: center;
  cursor: pointer;

  &:hover .picture {
    box-shadow: 0 0 0 1px var(--color-font-label);
  }

  &:focus-visible {
    outline: none;

    .picture {
      outline: 2px solid var(--color-accent);
      outline-offset: 2px;
    }
  }
}

.picture {
  position: relative;
  display: grid;
  place-items: center;
  height: 52px;
  overflow: hidden;
  border-radius: @radius-control;
  background: var(--color-primary-theme, transparent) var(--background-image-theme, none) center / cover no-repeat;
  box-shadow: 0 0 0 1px var(--color-line-strong);
}

.name {
  display: block;
  margin-top: 7px;
  line-height: 1.4;
  .mixin-ellipsis-1();
}

.button[aria-pressed="true"] {
  cursor: default;

  .picture {
    box-shadow: 0 0 0 2px var(--color-raised-background), 0 0 0 4px var(--color-accent);
  }
  .name {
    font-weight: 600;
  }
}

.item .edit {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 24px;
  height: 24px;
  background-color: var(--color-raised-background);
  box-shadow: 0 0 0 1px var(--color-line);
  opacity: 0;

  :global(.svg-icon) {
    width: 15px;
    height: 15px;
  }

  &:focus-visible {
    opacity: 1;
  }
}

.item:hover .edit {
  opacity: 1;
}
</style>
