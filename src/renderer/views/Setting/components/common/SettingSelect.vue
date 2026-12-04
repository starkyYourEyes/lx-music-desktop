<template>
  <select :id="id" :class="$style.select" :disabled="disabled" :aria-labelledby="ariaLabelledby" @change="handleChange">
    <option v-for="option in options" :id="option.id" :key="String(option.value)" :value="option.value" :selected="modelValue == option.value">{{ option.label }}</option>
  </select>
</template>

<script>
import { nextTick } from 'vue'

export default {
  props: {
    modelValue: {
      type: [String, Number, Boolean],
      required: true,
    },
    id: {
      type: String,
      required: true,
    },
    options: {
      type: Array,
      required: true,
    },
    disabled: {
      type: Boolean,
      default: false,
    },
    ariaLabelledby: {
      type: String,
      default: undefined,
    },
  },
  emits: ['update:modelValue', 'change'],
  setup(props, { emit }) {
    const handleChange = event => {
      const { target } = event
      const value = props.options[target.selectedIndex].value
      emit('update:modelValue', value)
      emit('change', value)
      // The parent owns the value: if it did not accept the change, show the model again.
      void nextTick(() => {
        target.selectedIndex = props.options.findIndex(option => option.value == props.modelValue)
      })
    }
    return { handleChange }
  },
}
</script>

<style lang="less" module>
.select {
  min-width: 140px;
  padding: 5px 10px;
  font-size: 13px;
  color: var(--color-font);
  background: var(--color-surface-background);
  border: 1px solid var(--color-primary-alpha-700);
  border-radius: 6px;
  cursor: pointer;

  &:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 1px;
  }

  &:disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }
}
</style>
