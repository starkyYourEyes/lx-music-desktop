<template>
  <div
    :class="[$style.sliderContent, { [$style.disabled]: disabled, [$style.centered]: origin != null }, className]"
    :role="keyboard ? 'slider' : undefined"
    :tabindex="keyboard ? (disabled ? -1 : 0) : undefined"
    :aria-valuemin="keyboard ? min : undefined"
    :aria-valuemax="keyboard ? max : undefined"
    :aria-valuenow="keyboard ? value : undefined"
    :aria-disabled="keyboard ? disabled : undefined"
    @keydown="handleKeydown"
    @dblclick="handleDblclick"
  >
    <div ref="dom_slider" :class="$style.slider">
      <div :class="$style.sliderBar" :style="barStyle" />
    </div>
    <span :class="$style.thumb" :style="{ left: `${toPercent(value)}%` }" aria-hidden="true" />
    <div :class="$style.sliderMask" @mousedown="handleSliderMsDown" />
  </div>
</template>

<script>
import { ref, computed, onBeforeUnmount } from '@common/utils/vueTools'
// import { player as eventPlayerNames } from '@renderer/event/names'

export default {
  props: {
    className: {
      type: String,
      default: '',
    },
    value: {
      type: Number,
      required: true,
    },
    min: {
      type: Number,
      required: true,
    },
    max: {
      type: Number,
      required: true,
    },
    step: {
      type: Number,
      default: 1,
    },
    disabled: {
      type: Boolean,
      default: false,
    },
    origin: {
      type: Number,
      default: undefined,
    },
    defaultValue: {
      type: Number,
      default: undefined,
    },
    keyboard: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['change', 'commit'],
  setup(props, { emit }) {
    const sliderEvent = {
      isMsDown: false,
      msDownX: 0,
      msDownRatio: 0,
    }
    const dom_slider = ref(null)

    const clampValue = val => {
      if (val < props.min) return props.min
      if (val > props.max) return props.max
      return val
    }
    const getSteppedValue = val => {
      const step = props.step > 0 ? props.step : 1
      const stepped = Math.round((val - props.min) / step) * step + props.min
      return clampValue(Number(stepped.toFixed(10)))
    }
    const getSliderWidth = () => dom_slider.value?.clientWidth || 0
    const getRange = () => props.max - props.min
    const emitSteppedValue = rawValue => {
      const value = getSteppedValue(rawValue)
      emit('change', value)
      return value
    }

    const handleSliderMsDown = event => {
      if (props.disabled) return
      const width = getSliderWidth()
      if (!width) return

      sliderEvent.isMsDown = true
      sliderEvent.msDownX = event.clientX

      const rawValue = (event.offsetX / width) * getRange() + props.min
      const value = emitSteppedValue(rawValue)
      sliderEvent.msDownRatio = getRange() === 0 ? 0 : (value - props.min) / getRange()
    }
    const handleSliderMsUp = () => {
      if (!sliderEvent.isMsDown) return
      sliderEvent.isMsDown = false
      emit('commit', props.value)
    }
    const handleSliderMsMove = event => {
      if (!sliderEvent.isMsDown || props.disabled) return
      const width = getSliderWidth()
      if (!width) return

      const ratio = sliderEvent.msDownRatio + (event.clientX - sliderEvent.msDownX) / width
      const rawValue = ratio * getRange() + props.min
      emitSteppedValue(rawValue)
    }

    const emitCommitted = value => {
      emit('change', value)
      emit('commit', value)
    }
    const handleKeydown = event => {
      if (!props.keyboard || props.disabled) return
      const step = props.step > 0 ? props.step : 1
      let value
      switch (event.key) {
        case 'ArrowLeft':
        case 'ArrowDown':
          value = props.value - step
          break
        case 'ArrowRight':
        case 'ArrowUp':
          value = props.value + step
          break
        case 'Home':
          value = props.min
          break
        case 'End':
          value = props.max
          break
        default:
          return
      }
      event.preventDefault()
      emitCommitted(getSteppedValue(value))
    }
    const handleDblclick = () => {
      if (props.disabled || props.defaultValue == null) return
      emitCommitted(props.defaultValue)
    }

    const toPercent = val => Number(((clampValue(val) - props.min) / getRange() * 100 || 0).toFixed(6))
    const barStyle = computed(() => {
      if (props.origin == null) {
        return { transform: `scaleX(${(props.value - props.min) / getRange() || 0})` }
      }
      const a = toPercent(props.origin)
      const b = toPercent(props.value)
      return {
        left: `${Math.min(a, b)}%`,
        width: `${Number(Math.abs(b - a).toFixed(6))}%`,
        transform: 'none',
      }
    })

    document.addEventListener('mousemove', handleSliderMsMove)
    document.addEventListener('mouseup', handleSliderMsUp)
    onBeforeUnmount(() => {
      document.removeEventListener('mousemove', handleSliderMsMove)
      document.removeEventListener('mouseup', handleSliderMsUp)
    })

    return {
      handleSliderMsDown,
      handleKeydown,
      handleDblclick,
      barStyle,
      toPercent,
      dom_slider,
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.sliderContent {
  flex: none;
  position: relative;
  box-sizing: border-box;
  width: 100px;
  height: 18px;
  display: flex;
  align-items: center;
  outline: none;

  &:hover .thumb,
  &:focus-visible .thumb,
  &:active .thumb {
    opacity: 1;
  }
  // The bar starts in the middle, so it does not tell which of its ends is the value.
  &.centered .thumb {
    opacity: 1;
  }
  &:focus-visible .thumb {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }

  &.disabled {
    opacity: .4;

    &:not(.centered) .thumb {
      opacity: 0;
    }
    .sliderMask {
      cursor: default;
    }
  }
}

.slider {
  width: 100%;
  height: 4px;
  border-radius: 2px;
  overflow: hidden;
  background-color: var(--color-button-background-active);
  position: relative;
}

.sliderBar {
  position: absolute;
  left: 0;
  top: 0;
  transform: scaleX(0);
  transform-origin: 0;
  width: 100%;
  height: 100%;
  background-color: var(--color-font);
}

.thumb {
  position: absolute;
  top: 50%;
  width: 12px;
  height: 12px;
  margin: -6px 0 0 -6px;
  border-radius: 50%;
  background-color: var(--color-font);
  opacity: 0;
  transition: opacity @transition-fast;
}

.sliderMask {
  position: absolute;
  top: 0;
  width: 100%;
  height: 100%;
  cursor: pointer;
}

</style>
