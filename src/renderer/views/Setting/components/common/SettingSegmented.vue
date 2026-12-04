<template>
  <div role="radiogroup" :aria-labelledby="ariaLabelledby" :class="$style.group">
    <template v-for="option in options" :key="option.id">
      <input
        :id="option.id" type="radio" :name="name" :class="$style.input" :value="option.value"
        :checked="modelValue == option.value" :disabled="disabled" @change="select(option.value, $event)"
        @keydown.space.prevent="selectByKey(option.value, $event)"
      >
      <label :for="option.id" :class="$style.option">{{ option.label }}</label>
    </template>
  </div>
</template>

<script>
import { nextTick } from 'vue'

export default {
  props: {
    modelValue: {
      type: [String, Number, Boolean],
      required: true,
    },
    options: {
      type: Array,
      required: true,
    },
    name: {
      type: String,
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
    // Pessimistic by design: radios show the stored value until the setting comes back.
    const select = (value, event) => {
      emit('update:modelValue', value)
      emit('change', value)
      // The parent owns the value: if it did not accept the change, show the model again.
      const group = event?.target?.closest('[role=radiogroup]')
      if (!group) return
      void nextTick(() => {
        const radios = group.querySelectorAll('input[type=radio]')
        props.options.forEach((option, index) => {
          radios[index].checked = props.modelValue == option.value
        })
      })
    }
    // Space selects the focused option (keyBind's document keyup preventDefault blocks the native toggle).
    const selectByKey = (value, event) => {
      if (props.disabled || event?.repeat || props.modelValue == value) return
      select(value, event)
    }
    return { select, selectByKey }
  },
}
</script>

<style lang="less" module>
.group {
  display: inline-flex;
  flex-wrap: wrap;
  border: 1px solid var(--color-primary-alpha-700);
  border-radius: 6px;
  overflow: hidden;
}

.input {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}

.option {
  padding: 5px 14px;
  font-size: 13px;
  color: var(--color-button-font);
  cursor: pointer;
  transition: background-color 0.2s;

  + .input + .option {
    border-left: 1px solid var(--color-primary-alpha-800);
  }

  &:hover {
    background: var(--color-button-background-hover);
  }
}

.input:checked + .option {
  color: var(--color-button-font-selected);
  background: var(--color-button-background-selected);
}

.input:focus-visible + .option {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.input:disabled + .option {
  cursor: not-allowed;
  opacity: 0.5;
}
</style>
