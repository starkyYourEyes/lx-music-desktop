<template>
  <div :class="$style.checkbox">
    <input
      :id="id" ref="dom_input" :type="need ? 'radio' : 'checkbox'" :aria-hidden="true" :checked="checked"
      :class="$style.input" :disabled="disabled" :value="value" :name="name" @input="handleInput($event.target.checked)"
    >
    <label :for="id" :class="$style.content">
      <div :class="[$style.box, { [$style.round]: need }]" :role="need ? 'radio' : 'checkbox'" :tabindex="disabled ? -1 : 0" :aria-label="ariaLabel || label" :aria-checked="checked" :aria-disabled="disabled" @keydown.enter.space.stop.prevent="handleToggle" />
      <slot v-if="label == null" />
      <span v-else :class="$style.label">
        {{ label }}
      </span>
    </label>
  </div>
</template>

<script>
export default {
  props: {
    modelValue: {
      type: [String, Boolean, Number, Array],
      required: true,
    },
    value: {
      type: [String, Boolean, Number, Array],
      default: undefined,
    },
    id: {
      type: String,
      required: true,
    },
    name: {
      type: String,
      default: undefined,
    },
    need: {
      type: Boolean,
      default: false,
    },
    ariaLabel: {
      type: String,
      default: undefined,
    },
    label: {
      type: String,
      default: undefined,
    },
    disabled: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['update:modelValue', 'change'],
  data() {
    return {
      checked: false,
    }
  },
  watch: {
    modelValue(n) {
      this.setValue(n)
    },
  },
  mounted() {
    this.setValue(this.modelValue)
  },
  methods: {
    handleInput(checked) {
      let modelValue
      if (Array.isArray(this.modelValue)) {
        modelValue = [...this.modelValue]
        if (checked) modelValue.push(this.value)
        else {
          const index = modelValue.indexOf(this.value)
          if (index > -1) modelValue.splice(index, 1)
        }
      } else {
        if (typeof this.modelValue == 'boolean') {
          modelValue = checked
        } else modelValue = checked ? this.value : ''
      }
      this.$emit('update:modelValue', modelValue)
      this.$emit('change', modelValue)
    },
    setValue(value) {
      let checked
      if (Array.isArray(value)) {
        checked = value.includes(this.value)
      } else {
        if (typeof this.modelValue == 'boolean') {
          checked = this.modelValue
        } else if (value == null) checked = this.modelValue != ''
        else checked = this.modelValue == this.value
      }
      // console.log(this.need, this.value, checked)
      // this.checked = this.need ? checked && this.value : checked
      if (this.checked == checked) return
      this.checked = checked
    },
    handleToggle(event) {
      if (this.disabled) return
      event.lx_handled = true
      if (this.need) {
        if (this.$refs.dom_input.checked) return
        this.$refs.dom_input.checked = true
        this.handleInput(true)
      } else {
        this.$refs.dom_input.checked = !this.$refs.dom_input.checked
        this.handleInput(this.$refs.dom_input.checked)
      }
    },
  },
}
</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.checkbox {
  display: inline-block;
}
.input {
  display: none;

  &:checked + .content .box {
    border-color: var(--color-accent);
    background-color: var(--color-accent);

    &::after {
      transform: rotate(45deg) scale(1);
    }
  }

  &[disabled] + .content {
    opacity: .5;

    .box, .label {
      cursor: default;
    }
  }
}
.content {
  display: flex;
  align-items: center;
}

// The mark is drawn, not an icon: a dialog of its own (plugins/Dialog) knows no global components.
.box {
  flex: none;
  position: relative;
  box-sizing: border-box;
  width: 1.15em;
  height: 1.15em;
  border: 1px solid color-mix(in srgb, var(--color-1000) 42%, transparent);
  border-radius: 4px;
  cursor: pointer;
  transition: background-color @transition-fast;

  &::after {
    content: '';
    position: absolute;
    left: 50%;
    top: 50%;
    box-sizing: border-box;
    width: .4em;
    height: .68em;
    margin: -.4em 0 0 -.2em;
    border: solid var(--color-on-accent);
    border-width: 0 .13em .13em 0;
    transform: rotate(45deg) scale(0);
    transition: transform @transition-fast;
  }

  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }
}

// One out of several
.round {
  border-radius: 50%;

  &::after {
    width: .45em;
    height: .45em;
    margin: -.225em 0 0 -.225em;
    border: none;
    border-radius: 50%;
    background-color: var(--color-on-accent);
  }
}

.label {
  flex: auto;
  margin-left: 7px;
  line-height: 1.5;
  cursor: pointer;
}

</style>
