<template>
  <input
    ref="dom_input"
    :class="$style.input"
    :type="type"
    :placeholder="placeholder"
    :value="getText()"
    :disabled="disabled"
    tabindex="0"
    @input="handleInput"
    @change="handleChange"
    @keydown.enter="handleEnter"
    @contextmenu="handleContextMenu"
  >
</template>

<script>
import { clipboardReadText } from '@common/utils/electron'

export default {
  props: {
    placeholder: {
      type: String,
      default: '',
    },
    disabled: {
      type: Boolean,
      default: false,
    },
    modelValue: {
      type: [String, Number],
      default: '',
    },
    type: {
      type: String,
      default: 'text',
    },
    trim: {
      type: Boolean,
      default: true,
    },
    stopContentEventPropagation: {
      type: Boolean,
      default: true,
    },
    autoPaste: {
      type: Boolean,
      default: true,
    },
    // bindValue: {
    //   type: Boolean,
    //   default: true,
    // },
  },
  emits: ['update:modelValue', 'submit', 'change'],
  created() {
    this.typed = '' // only read when the value changes, so it does not have to be reactive
  },
  methods: {
    // A space at the end does not belong to the value, but it stays in the field: the next word may follow.
    getText() {
      return this.trim && this.typed.trim() === String(this.modelValue) ? this.typed : this.modelValue
    },
    handleInput({ target: { value } }) {
      this.typed = value
      this.$emit('update:modelValue', this.trim ? value.trim() : value)
    },
    handleChange({ target }) {
      if (this.trim) this.typed = target.value = target.value.trim()
      this.$emit('change', target.value.trim())
    },
    handleEnter(event) {
      // An input method uses this key as well, to take over what has been typed.
      if (event.isComposing || event.repeat) return
      this.$emit('submit', event.target.value.trim())
    },
    focus() {
      this.$refs.dom_input.focus()
    },
    handleContextMenu(event) {
      if (this.stopContentEventPropagation) event.stopPropagation()
      if (!this.autoPaste) return
      let dom_input = this.$refs.dom_input
      if (dom_input.selectionStart === null) return
      let str = clipboardReadText()
      str = str.trim()
      str = str.replace(/\t|\r\n|\n|\r/g, ' ')
      str = str.replace(/\s+/g, ' ')
      const text = dom_input.value
      // if (dom_input.selectionStart == dom_input.selectionEnd) {
      const value = text.substring(0, dom_input.selectionStart) + str + text.substring(dom_input.selectionEnd, text.length)
      event.target.value = value
      this.$emit('update:modelValue', value)
      // } else {
      //   clipboardWriteText(text.substring(dom_input.selectionStart, dom_input.selectionEnd))
      // }
    },
  },
}
</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.input {
  display: inline-block;
  border: none;
  border-radius: @form-radius;
  padding: 7px 8px;
  color: var(--color-button-font);
  outline: none;
  transition: box-shadow 0.2s ease;
  background-color: var(--color-primary-background);
  box-shadow: inset 0 0 0 1px var(--color-line);
  font-size: 13.3px;

  &::-webkit-outer-spin-button,
  &::-webkit-inner-spin-button {
    -webkit-appearance: none;
    margin: 0;
  }

  &[disabled] {
    opacity: .4;
  }

  &:hover {
    box-shadow: inset 0 0 0 1px var(--color-line-strong);
  }
  &:focus {
    box-shadow: inset 0 0 0 1px var(--color-accent);
  }
}

.min {
  padding: 3px 8px;
  font-size: 12px;
}

</style>
