<template>
  <input
    :id="id" type="checkbox" role="switch" :class="$style.switch" :checked="modelValue"
    :disabled="disabled" :aria-label="ariaLabel" @change="handleChange" @keydown.enter.prevent="handleEnter" @keydown.space.prevent="handleEnter"
  >
</template>

<script>
import { nextTick } from 'vue'

export default {
  props: {
    modelValue: {
      type: Boolean,
      required: true,
    },
    id: {
      type: String,
      required: true,
    },
    disabled: {
      type: Boolean,
      default: false,
    },
    ariaLabel: {
      type: String,
      default: undefined,
    },
  },
  emits: ['update:modelValue', 'change'],
  setup(props, { emit }) {
    // The controls are intentionally pessimistic: they show the stored value until the
    // setting comes back from the main process, so a click may visibly snap back first.
    const handleChange = event => {
      const { target } = event
      const value = target.checked
      emit('update:modelValue', value)
      emit('change', value)
      // The parent owns the value: if it did not accept the change, show the model again.
      void nextTick(() => {
        target.checked = props.modelValue
      })
    }
    // Enter and Space both land here: the document-level keyup handler (keyBind) calls
    // preventDefault, so the browser's own Space-on-keyup toggle never fires.
    const handleEnter = event => {
      if (props.disabled || event?.repeat) return
      const value = !props.modelValue
      emit('update:modelValue', value)
      emit('change', value)
    }
    return { handleChange, handleEnter }
  },
}
</script>

<style lang="less" module>
.switch {
  appearance: none;
  position: relative;
  flex: none;
  width: 40px;
  height: 22px;
  margin: 0;
  border: 1px solid transparent;
  border-radius: 999px;
  box-sizing: border-box;
  background: color-mix(in srgb, var(--color-1000) 42%, transparent);
  cursor: pointer;
  transition: background-color 0.2s;

  &::after {
    content: '';
    position: absolute;
    top: 2px;
    left: 2px;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: var(--color-content-background);
    transition: transform 0.2s;
  }

  &:checked {
    border-color: var(--color-accent);
    background: var(--color-accent);

    &::after {
      background: var(--color-on-accent);
      transform: translateX(18px);
    }
  }

  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }

  &:disabled {
    cursor: not-allowed;
    opacity: 0.55;
  }
}
</style>
