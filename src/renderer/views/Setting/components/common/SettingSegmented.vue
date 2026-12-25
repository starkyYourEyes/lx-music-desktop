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
@import '@renderer/assets/styles/layout.less';

// The same look as the segmented tabs of the pages (base/Tab.vue)
.group {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 2px;
  padding: 3px;
  border-radius: @radius-control;
  background-color: var(--color-fill);
}

.input {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}

.option {
  box-sizing: border-box;
  min-height: 26px;
  padding: 3px 12px;
  border-radius: 6px;
  font-size: 13px;
  line-height: 20px;
  color: var(--color-font-label);
  cursor: pointer;

  &:hover {
    color: var(--color-font);
  }
}

.input:checked + .option {
  font-weight: 550;
  color: var(--color-font);
  background-color: var(--color-raised-background);
  box-shadow: 0 0 0 1px var(--color-line-strong);
  cursor: default;
}

.input:focus-visible + .option {
  outline: 2px solid var(--color-accent);
  outline-offset: 0;
}

.input:disabled + .option {
  cursor: default;
  opacity: 0.5;
}
</style>
