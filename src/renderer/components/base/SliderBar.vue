<template>
  <div
    :class="[$style.sliderContent, { [$style.disabled]: disabled }, className]"
    :role="keyboard ? 'slider' : undefined"
    :tabindex="keyboard ? (disabled ? -1 : 0) : undefined"
    :aria-valuemin="keyboard ? min : undefined"
    :aria-valuemax="keyboard ? max : undefined"
    :aria-valuenow="keyboard ? value : undefined"
    :aria-disabled="keyboard ? disabled : undefined"
    @keydown="handleKeydown"
    @dblclick="handleDblclick"
  >
    <div :class="[$style.slider]">
      <div ref="dom_sliderBar" :class="$style.sliderBar" :style="barStyle" />
    </div>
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
    const dom_sliderBar = ref(null)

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
    const getSliderWidth = () => dom_sliderBar.value?.clientWidth || 0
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

    const barStyle = computed(() => {
      const range = props.max - props.min
      if (props.origin == null) {
        return { transform: `scaleX(${(props.value - props.min) / range || 0})` }
      }
      const toPercent = val => (clampValue(val) - props.min) / range * 100 || 0
      const a = toPercent(props.origin)
      const b = toPercent(props.value)
      return {
        left: `${Number(Math.min(a, b).toFixed(6))}%`,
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
      dom_sliderBar,
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.sliderContent {
  flex: none;
  position: relative;
  width: 100px;
  padding: 5px 0;
  // margin-right: 10px;
  display: flex;
  align-items: center;
  opacity: .5;
  transition: opacity @transition-normal;
  &:hover {
    opacity: 1;
  }
  &.disabled {
    opacity: .3;
    .sliderMask {
      cursor: default;
    }
  }
}

.slider {
  // cursor: pointer;
  width: 100%;
  height: 5px;
  border-radius: 20px;
  overflow: hidden;
  transition: @transition-normal;
  transition-property: background-color, opacity;
  background-color: var(--color-primary-alpha-700);
  // background-color: #f5f5f5;
  position: relative;
  // border-radius: @radius-progress-border;
}

// .muted {
//   opacity: .5;
// }

.sliderBar {
  position: absolute;
  left: 0;
  top: 0;
  transform: scaleX(0);
  transform-origin: 0;
  transition-property: transform;
  transition-timing-function: ease;
  width: 100%;
  height: 100%;
  // border-radius: @radius-progress-border;
  transition-duration: 0.2s;
  background-color: var(--color-button-font);
  box-shadow: 0 0 2px rgba(0, 0, 0, 0.2);
}

.sliderMask {
  position: absolute;
  top: 0;
  width: 100%;
  height: 100%;
  cursor: pointer;
}

</style>
