<template>
  <teleport to="#root">
    <div ref="dom_menu" :class="$style.menu" :style="menuStyles" :aria-hidden="!modelValue">
      <section :class="$style.group">
        <div :class="$style.head">
          <svg-icon name="ui-text-size" />
          <span>{{ $t('lyric_menu__size') }}</span>
          <output>{{ fontSize }}%</output>
          <button type="button" :disabled="fontSize == 100" @click="setFontSize(100)">{{ $t('lyric_menu__size_reset') }}</button>
        </div>
        <base-slider-bar :class="$style.slider" keyboard :aria-label="$t('lyric_menu__size')" :value="fontSize" :min="70" :max="200" :origin="100" :default-value="100" @change="setFontSize" />
      </section>
      <section :class="$style.group">
        <div :class="$style.head">
          <svg-icon name="ui-clock" />
          <span>{{ $t('lyric_menu__delay') }}</span>
          <output>{{ offset > 0 ? `+${offset}` : offset }} ms</output>
          <button type="button" :disabled="offsetDisabled || offset == originOffset" @click="offsetReset">{{ $t('lyric_menu__offset_reset') }}</button>
        </div>
        <div :class="$style.steps">
          <button v-for="step in OFFSET_STEPS" :key="step.value" type="button" :disabled="offsetDisabled" :aria-label="$t(step.label)" @click="setOffset(step.value)">{{ step.value > 0 ? `+${step.value}` : step.value }}</button>
        </div>
      </section>
    </div>
  </teleport>
</template>

<script>
import { computed, ref, watch } from '@common/utils/vueTools'
import useMenuLocation from '@renderer/utils/compositions/useMenuLocation'
import { debounce } from '@common/utils/common'
import { saveLyricEdited, removeLyricEdited } from '@renderer/utils/ipc'
import { appSetting, setPlayDetailLyricFont } from '@renderer/store/setting'

const OFFSET_STEPS = [
  { value: -100, label: 'lyric_menu__offset_dec_100' },
  { value: -10, label: 'lyric_menu__offset_dec_10' },
  { value: 10, label: 'lyric_menu__offset_add_10' },
  { value: 100, label: 'lyric_menu__offset_add_100' },
]

const offsetTagRxp = /(?:^|\n)\s*\[offset:\s*(\S+(?:\d+)*)\s*\]/
const offsetTagAllRxp = /(^|\n)\s*\[offset:\s*(\S+(?:\d+)*)\s*\]/g

const saveLyric = debounce((musicInfo, lyricInfo) => {
  void saveLyricEdited(musicInfo, lyricInfo)
})
const removeLyric = debounce(musicInfo => {
  void removeLyricEdited(musicInfo)
})

const getOffset = lrc => {
  let offset = offsetTagRxp.exec(lrc)
  if (offset) {
    offset = parseInt(offset[1])
    if (Number.isNaN(offset)) offset = 0
  } else offset = 0
  return offset
}

export default {
  name: 'LyricMenu',
  props: {
    modelValue: Boolean,
    xy: {
      type: Object,
      required: true,
    },
    lyricInfo: {
      type: Object,
      required: true,
    },
  },
  emits: ['updateLyric', 'update:modelValue'],
  setup(props, { emit }) {
    const offset = ref(0)
    const offsetDisabled = ref(true)
    const originOffset = ref(0)

    const visible = computed(() => props.modelValue)
    const location = computed(() => props.xy)

    const onHide = () => {
      emit('update:modelValue', false)
    }

    const fontSize = computed(() => appSetting['playDetail.style.fontSize'])
    const setFontSize = size => {
      if (size != fontSize.value) setPlayDetailLyricFont(size)
    }

    const updateLyric = offset => {
      let lyric = props.lyricInfo.lyric
      let tlyric = props.lyricInfo.tlyric
      let rlyric = props.lyricInfo.rlyric
      let lxlyric = props.lyricInfo.lxlyric
      if (offsetTagRxp.test(lyric)) {
        lyric = lyric.replace(offsetTagAllRxp, `$1[offset:${offset}]`)
        tlyric &&= tlyric.replace(offsetTagAllRxp, `$1[offset:${offset}]`)
        lxlyric &&= lxlyric.replace(offsetTagAllRxp, `$1[offset:${offset}]`)
        rlyric &&= rlyric.replace(offsetTagAllRxp, `$1[offset:${offset}]`)
      } else {
        lyric &&= `[offset:${offset}]\n` + lyric
        tlyric &&= `[offset:${offset}]\n` + tlyric
        lxlyric &&= `[offset:${offset}]\n` + lxlyric
        rlyric &&= `[offset:${offset}]\n` + rlyric
      }

      const musicInfo = 'progress' in props.lyricInfo.musicInfo ? props.lyricInfo.musicInfo.metadata.musicInfo : props.lyricInfo.musicInfo

      if (offset == originOffset.value) {
        removeLyric(musicInfo)
      } else {
        saveLyric(musicInfo, {
          lyric,
          tlyric,
          rlyric,
          lxlyric,
        })
      }

      emit('updateLyric', {
        lyric,
        tlyric,
        rlyric,
        lxlyric,
        offset,
      })
    }
    const setOffset = step => {
      offset.value += step
      updateLyric(offset.value)
    }
    const offsetReset = () => {
      if (offset.value == originOffset.value) return
      offset.value = originOffset.value
      updateLyric(originOffset.value)
    }

    const parseLrcOffset = () => {
      offset.value = getOffset(props.lyricInfo.lyric)
      originOffset.value = getOffset(props.lyricInfo.rawlyric)
      offsetDisabled.value = !props.lyricInfo.lyric
    }


    const { dom_menu, menuStyles } = useMenuLocation({
      visible,
      location,
      onHide,
    })

    watch(() => props.lyricInfo.musicInfo, () => {
      if (!props.modelValue) return
      parseLrcOffset()
    })
    watch(visible, val => {
      if (!val) return
      parseLrcOffset()
    })

    return {
      OFFSET_STEPS,
      dom_menu,
      menuStyles,
      fontSize,
      setFontSize,
      offset,
      originOffset,
      setOffset,
      offsetReset,
      offsetDisabled,
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.menu {
  position: absolute;
  z-index: 10;
  width: 280px;
  padding: 6px 0;
  border-radius: 10px;
  color: var(--color-font);
  background-color: var(--color-raised-background);
  box-shadow: var(--shadow-pop);
  font-size: 13px;
  transform-origin: 0 0;
  transition: .14s ease; // the properties are set in useMenuLocation

  button {
    border: none;
    border-radius: 6px;
    color: var(--color-font);
    background-color: var(--color-fill);
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
    cursor: pointer;

    &:hover {
      background-color: var(--color-fill-strong);
    }

    &:focus-visible {
      outline: 2px solid var(--color-accent);
    }

    &:disabled {
      opacity: .4;
      background-color: var(--color-fill);
      cursor: default;
    }
  }
}

.group {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 14px 12px;

  + .group {
    border-top: 1px solid var(--color-line);
  }
}

.head {
  display: flex;
  align-items: center;
  gap: 10px;

  > :global(.svg-icon) {
    width: 18px;
    height: 18px;
  }

  output {
    margin-left: auto;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  button {
    height: 24px;
    padding: 0 9px;
  }
}

.slider {
  width: 100%;
}

.steps {
  display: flex;
  gap: 4px;

  button {
    flex: 1 1 0;
    height: 28px;
    padding: 0;
  }
}
</style>
