<template>
  <button
    :class="[$style.btn, {[$style.min]: min}, {[$style.outline]: outline}]"
    tabindex="0"
    :disabled="disabled"
  >
    <slot />
  </button>
</template>

<script>
export default {
  props: {
    min: {
      type: Boolean,
    },
    outline: {
      type: Boolean,
      default: false,
    },
    disabled: {
      type: Boolean,
      default: false,
    },
  },
}
</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.btn {
  display: inline-block;
  border: none;
  border-radius: @form-radius;
  cursor: pointer;
  padding: 8px 15px;
  color: var(--color-font);
  background-color: var(--color-surface-background);
  box-shadow: inset 0 0 0 1px var(--color-line);
  font-size: 14px;
  line-height: 1.4;

  &:hover {
    background-color: var(--color-surface-background-hover);
  }
  &:active {
    background-color: var(--color-fill-strong);
  }
  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }

  &[disabled] {
    opacity: .4;
    cursor: default;
  }

  // One of several that is not the chosen one
  &.outline {
    background-color: transparent;
    box-shadow: none;
    color: var(--color-font-label);

    &:hover {
      color: var(--color-font);
      background-color: var(--color-fill);
    }
  }
}

.min {
  padding: 4px 11px;
  font-size: 13px;
}

</style>
