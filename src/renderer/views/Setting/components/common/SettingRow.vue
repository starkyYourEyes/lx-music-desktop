<template>
  <div :class="[$style.row, indent && $style.indent, disabled && $style.disabled]">
    <div :class="$style.main">
      <div :class="$style.text">
        <label v-if="labelFor" :id="labelId" :for="labelFor" :class="$style.label">{{ label }}</label>
        <span v-else :id="labelId" :class="$style.label">{{ label }}</span>
        <p v-if="description" :class="$style.description">{{ description }}</p>
      </div>
      <div v-if="$slots.control" :class="$style.control">
        <slot name="control" />
      </div>
    </div>
    <div v-if="$slots.default" :class="$style.below">
      <slot />
    </div>
  </div>
</template>

<script>
export default {
  props: {
    label: {
      type: String,
      required: true,
    },
    description: {
      type: String,
      default: undefined,
    },
    labelFor: {
      type: String,
      default: undefined,
    },
    labelId: {
      type: String,
      default: undefined,
    },
    indent: {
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
.row {
  padding: 11px 20px;

  + .row {
    border-top: 1px solid var(--color-line);
  }
}

.indent {
  padding-left: 40px;
}

// Disabled rows dim only their text; the control slot keeps its own disabled style.
.disabled .text {
  opacity: 0.6;
}

.main {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 20px;
  min-height: 32px; // rows with a switch are as high as those with a select box
}

// Never wider than its words. Long ones break their lines beside the control,
// which only moves below when less than this is left for them.
.text {
  flex: 1 1 180px;
  min-width: 0;
  max-width: max-content;
}

.label {
  color: var(--color-font);
  line-height: 1.4;
}

.description {
  margin: 2px 0 0;
  color: var(--color-font-label);
  font-size: 12.5px;
  line-height: 1.5;
}

.control {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
}

.below {
  margin-top: 10px;
}
</style>
