<template lang="pug">
dt.section-title#desktop_lyric {{ $t('setting__desktop_lyric') }}

SettingGroup(:title="$t('setting__desktop_lyric_group_behavior')" title-id="desktop_lyric_group_behavior")
  FeatureStatusRow(:features="[{ id: 'desktopLyric' }]")
  SettingRow(:label="$t('setting__desktop_lyric_enable')" :description="appSetting['performance.features.desktopLyric'] == 'off' ? $t('setting__feature_off_hint') : undefined" label-for="setting_desktop_lyric_enable")
    template(#control)
      SettingSwitch(id="setting_desktop_lyric_enable" :disabled="appSetting['performance.features.desktopLyric'] == 'off'" :model-value="appSetting['desktopLyric.enable']" @update:model-value="updateSetting({ 'desktopLyric.enable': $event })")
  SettingRow(:label="$t('setting__desktop_lyric_lock')" label-for="setting_desktop_lyric_lock")
    template(#control)
      SettingSwitch(id="setting_desktop_lyric_lock" :model-value="appSetting['desktopLyric.isLock']" @update:model-value="updateSetting({ 'desktopLyric.isLock': $event })")
  SettingRow(:label="$t('setting__desktop_lyric_fullscreen_hide')" label-for="setting_desktop_lyric_fullscreen_hide")
    template(#control)
      SettingSwitch(id="setting_desktop_lyric_fullscreen_hide" :model-value="appSetting['desktopLyric.fullscreenHide']" @update:model-value="updateSetting({ 'desktopLyric.fullscreenHide': $event })")
  SettingRow(:label="$t('setting__desktop_lyric_always_on_top')" label-for="setting_desktop_lyric_alwaysOnTop")
    template(#control)
      SettingSwitch(id="setting_desktop_lyric_alwaysOnTop" :model-value="appSetting['desktopLyric.isAlwaysOnTop']" @update:model-value="updateSetting({ 'desktopLyric.isAlwaysOnTop': $event })")
  SettingRow(:label="$t('setting__desktop_lyric_always_on_top_loop')" :description="$t('setting__desktop_lyric_always_on_top_loop_tip')" label-for="setting_desktop_lyric_alwaysOnTopLoop")
    template(#control)
      SettingSwitch(id="setting_desktop_lyric_alwaysOnTopLoop" :model-value="appSetting['desktopLyric.isAlwaysOnTopLoop']" @update:model-value="updateSetting({ 'desktopLyric.isAlwaysOnTopLoop': $event })")
  SettingRow(:label="$t('setting__desktop_lyric_show_taskbar')" :description="$t('setting__desktop_lyric_show_taskbar_tip')" label-for="setting_desktop_lyric_showTaskbar")
    template(#control)
      SettingSwitch(id="setting_desktop_lyric_showTaskbar" :model-value="appSetting['desktopLyric.isShowTaskbar']" @update:model-value="updateSetting({ 'desktopLyric.isShowTaskbar': $event })")
  SettingRow(:label="$t('setting__desktop_lyric_lock_screen')" label-for="setting_desktop_lyric_lockScreen")
    template(#control)
      SettingSwitch(id="setting_desktop_lyric_lockScreen" :model-value="appSetting['desktopLyric.isLockScreen']" @update:model-value="updateSetting({ 'desktopLyric.isLockScreen': $event })")
  SettingRow(:label="$t('setting__desktop_lyric_delay_scroll')" label-for="setting_desktop_lyric_delayScroll")
    template(#control)
      SettingSwitch(id="setting_desktop_lyric_delayScroll" :model-value="appSetting['desktopLyric.isDelayScroll']" @update:model-value="updateSetting({ 'desktopLyric.isDelayScroll': $event })")

SettingGroup(:title="$t('setting__desktop_lyric_group_display')" title-id="desktop_lyric_group_display")
  SettingRow(:label="$t('setting__desktop_lyric_pause_hide')" label-for="setting_desktop_lyric_pause_hide")
    template(#control)
      SettingSwitch(id="setting_desktop_lyric_pause_hide" :model-value="appSetting['desktopLyric.pauseHide']" @update:model-value="updateSetting({ 'desktopLyric.pauseHide': $event })")
  SettingRow(v-if="!isLinux" :label="$t('setting__desktop_lyric_hover_hide')" :description="$t('setting__desktop_lyric_hover_hide_tip')" label-for="setting_desktop_lyric_hoverHide")
    template(#control)
      SettingSwitch(id="setting_desktop_lyric_hoverHide" :model-value="appSetting['desktopLyric.isHoverHide']" @update:model-value="updateSetting({ 'desktopLyric.isHoverHide': $event })")
  SettingRow(:label="$t('setting__desktop_lyric_audio_visualization')" :description="appSetting['performance.features.audioVisualization'] == 'off' ? $t('setting__feature_off_hint') : undefined" label-for="setting_desktop_lyric_audio_visualization")
    template(#control)
      SettingSwitch(id="setting_desktop_lyric_audio_visualization" :disabled="appSetting['performance.features.audioVisualization'] == 'off'" :model-value="appSetting['desktopLyric.audioVisualization']" @update:model-value="updateSetting({ 'desktopLyric.audioVisualization': $event })")
  SettingRow(:label="$t('desktop_lyric__lrc_active_zoom_on')" label-for="setting_desktop_lyric_zoom")
    template(#control)
      SettingSwitch(id="setting_desktop_lyric_zoom" :model-value="appSetting['desktopLyric.style.isZoomActiveLrc']" @update:model-value="updateSetting({ 'desktopLyric.style.isZoomActiveLrc': $event })")
  SettingRow(:label="$t('setting__desktop_lyric_ellipsis')" label-for="setting_desktop_lyric_ellipsis")
    template(#control)
      SettingSwitch(id="setting_desktop_lyric_ellipsis" :model-value="appSetting['desktopLyric.style.ellipsis']" @update:model-value="updateSetting({ 'desktopLyric.style.ellipsis': $event })")
  SettingRow(:label="$t('setting__desktop_lyric_font_weight')" label-id="setting__desktop_lyric_font_weight")
  SettingRow(indent :label="$t('setting__desktop_lyric_font_weight_font')" label-for="setting_setting__desktop_lyric_font_weight_font")
    template(#control)
      SettingSwitch(id="setting_setting__desktop_lyric_font_weight_font" :model-value="appSetting['desktopLyric.style.isFontWeightFont']" @update:model-value="updateSetting({ 'desktopLyric.style.isFontWeightFont': $event })")
  SettingRow(indent :label="$t('setting__desktop_lyric_font_weight_line')" label-for="setting_setting__desktop_lyric_font_weight_line")
    template(#control)
      SettingSwitch(id="setting_setting__desktop_lyric_font_weight_line" :model-value="appSetting['desktopLyric.style.isFontWeightLine']" @update:model-value="updateSetting({ 'desktopLyric.style.isFontWeightLine': $event })")
  SettingRow(indent :label="$t('setting__desktop_lyric_font_weight_extended')" label-for="setting_setting__desktop_lyric_font_weight_extended")
    template(#control)
      SettingSwitch(id="setting_setting__desktop_lyric_font_weight_extended" :model-value="appSetting['desktopLyric.style.isFontWeightExtended']" @update:model-value="updateSetting({ 'desktopLyric.style.isFontWeightExtended': $event })")

SettingGroup(:title="$t('setting__desktop_lyric_group_layout')" title-id="desktop_lyric_group_layout")
  SettingRow(:label="$t('setting__desktop_lyric_direction')" label-id="desktop_lyric_direction")
    template(#control)
      SettingSegmented(
        name="setting_desktop_lyric_direction" aria-labelledby="desktop_lyric_direction" :options="[{ value: 'horizontal', label: $t('setting__desktop_lyric_direction_horizontal'), id: 'setting_desktop_lyric_direction_horizontal' }, { value: 'vertical', label: $t('setting__desktop_lyric_direction_vertical'), id: 'setting_desktop_lyric_direction_vertical' }]"
        :model-value="appSetting['desktopLyric.direction']" @update:model-value="updateSetting({ 'desktopLyric.direction': $event })")
  SettingRow(:label="$t('setting__desktop_lyric_scroll_align')" label-id="desktop_lyric_scroll_align")
    template(#control)
      SettingSegmented(
        name="setting_desktop_lyric_scroll_align" aria-labelledby="desktop_lyric_scroll_align" :options="[{ value: 'top', label: $t('setting__desktop_lyric_scroll_align_top'), id: 'setting_desktop_lyric_scroll_align_top' }, { value: 'center', label: $t('setting__desktop_lyric_scroll_align_center'), id: 'setting_desktop_lyric_scroll_align_center' }]"
        :model-value="appSetting['desktopLyric.scrollAlign']" @update:model-value="updateSetting({ 'desktopLyric.scrollAlign': $event })")
  SettingRow(:label="$t('setting__desktop_lyric_align')" label-id="desktop_lyric_align")
    template(#control)
      SettingSegmented(
        name="setting_desktop_lyric_align" aria-labelledby="desktop_lyric_align" :options="[{ value: 'left', label: $t('setting__desktop_lyric_align_left'), id: 'setting_desktop_lyric_align_left' }, { value: 'center', label: $t('setting__desktop_lyric_align_center'), id: 'setting_desktop_lyric_align_center' }, { value: 'right', label: $t('setting__desktop_lyric_align_right'), id: 'setting_desktop_lyric_align_right' }]"
        :model-value="appSetting['desktopLyric.style.align']" @update:model-value="updateSetting({ 'desktopLyric.style.align': $event })")
  SettingRow(:label="$t('setting__desktop_lyric_line_gap')" label-id="desktop_lyric_line_gap")
    template(#control)
      .range-control
        input(
          type="range" min="0" max="25" step="1" aria-labelledby="desktop_lyric_line_gap"
          :value="appSetting['desktopLyric.style.lineGap']" @input="handleLineGapChange")
        base-input(
          type="number" min="0" max="25" step="1" aria-labelledby="desktop_lyric_line_gap"
          :model-value="appSetting['desktopLyric.style.lineGap']" @change="handleLineGapChange")
        span px
  SettingRow(:label="$t('setting__desktop_lyric_extended_line_gap')" label-id="desktop_lyric_extended_line_gap")
    template(#control)
      .range-control
        input(
          type="range" min="0" max="40" step="1" aria-labelledby="desktop_lyric_extended_line_gap"
          :value="appSetting['desktopLyric.style.extendedLineGap']" @input="handleExtendedLineGapChange")
        base-input(
          type="number" min="0" max="40" step="1" aria-labelledby="desktop_lyric_extended_line_gap"
          :model-value="appSetting['desktopLyric.style.extendedLineGap']" @change="handleExtendedLineGapChange")
        span px
  SettingRow(:label="$t('setting__desktop_lyric_line_height')" label-id="desktop_lyric_line_height")
    template(#control)
      .range-control
        input(
          type="range" min="18" max="80" step="1" aria-labelledby="desktop_lyric_line_height"
          :value="appSetting['desktopLyric.style.lineHeight']" @input="handleLineHeightChange")
        base-input(
          type="number" min="18" max="80" step="1" aria-labelledby="desktop_lyric_line_height"
          :model-value="appSetting['desktopLyric.style.lineHeight']" @change="handleLineHeightChange")
        span px
  SettingRow(:label="$t('setting__desktop_lyric_padding_top')" label-id="desktop_lyric_padding_top")
    template(#control)
      .range-control
        input(
          type="range" min="0" max="48" step="1" aria-labelledby="desktop_lyric_padding_top"
          :value="appSetting['desktopLyric.style.paddingTop']" @input="handlePaddingTopChange")
        base-input(
          type="number" min="0" max="48" step="1" aria-labelledby="desktop_lyric_padding_top"
          :model-value="appSetting['desktopLyric.style.paddingTop']" @change="handlePaddingTopChange")
        span px
  SettingRow(:label="$t('setting__desktop_lyric_padding_bottom')" label-id="desktop_lyric_padding_bottom")
    template(#control)
      .range-control
        input(
          type="range" min="0" max="48" step="1" aria-labelledby="desktop_lyric_padding_bottom"
          :value="appSetting['desktopLyric.style.paddingBottom']" @input="handlePaddingBottomChange")
        base-input(
          type="number" min="0" max="48" step="1" aria-labelledby="desktop_lyric_padding_bottom"
          :model-value="appSetting['desktopLyric.style.paddingBottom']" @change="handlePaddingBottomChange")
        span px

SettingGroup(:title="$t('setting__desktop_lyric_group_color_font')" title-id="desktop_lyric_group_color_font")
  SettingRow(:label="$t('setting__desktop_lyric_color')" label-id="desktop_lyric_color")
    template(#control)
      base-btn(min @click="resetColor") {{ $t('setting__desktop_lyric_color_reset') }}
    div(:class="$style.colors" role="group" aria-labelledby="desktop_lyric_color")
      div(:class="$style.item")
        div(ref="lyric_unplay_color_ref" :class="$style.color")
        | {{ $t('setting__desktop_lyric_unplay_color') }}
      div(:class="$style.item")
        div(ref="lyric_played_color_ref" :class="$style.color")
        | {{ $t('setting__desktop_lyric_played_color') }}
      div(:class="$style.item")
        div(ref="lyric_shadow_color_ref" :class="$style.color")
        | {{ $t('setting__desktop_lyric_shadow_color') }}
  SettingRow(:label="$t('setting__desktop_lyric_font')" label-id="desktop_lyric_font")
    template(#control)
      SettingSelect(
        id="setting_desktop_lyric_font" aria-labelledby="desktop_lyric_font" :options="fontOptions"
        :model-value="appSetting['desktopLyric.style.font']" @update:model-value="updateSetting({ 'desktopLyric.style.font': $event })")

SettingGroup
  SettingRow(:label="$t('setting__desktop_lyric_reset_window')" label-id="desktop_lyric_reset")
    template(#control)
      base-btn(min @click="resetWindowSetting") {{ $t('setting__desktop_lyric_reset') }}
</template>

<script>
import { ref, computed, onMounted, onBeforeUnmount } from '@common/utils/vueTools'
import { getSystemFonts } from '@renderer/utils/ipc'
import { isLinux } from '@common/utils'
import { appSetting, updateSetting } from '@renderer/store/setting'
import { useI18n } from '@renderer/plugins/i18n'
import { pickrTools } from '@renderer/utils/pickrTools'
import SettingGroup from './common/SettingGroup.vue'
import SettingRow from './common/SettingRow.vue'
import SettingSwitch from './common/SettingSwitch.vue'
import SettingSegmented from './common/SettingSegmented.vue'
import SettingSelect from './common/SettingSelect.vue'
import FeatureStatusRow from './common/FeatureStatusRow.vue'

const defaultUnplayColors = [
  'rgba(255, 255, 255, 1)',
  'rgba(255, 236, 144, 1)',
  'rgba(144, 255, 206, 1)',
  'rgba(32, 255, 132, 1)',
  'rgba(255, 226, 32, 1)',
  'rgba(57, 203, 255, 1)',
  'rgba(217, 57, 255, 1)',
  'rgba(255, 57, 71, 1)',
]
const defaultPlayedColors = [
  'rgba(255, 236, 144, 1)',
  'rgba(144, 255, 206, 1)',
  'rgba(32, 255, 132, 1)',
  'rgba(255, 226, 32, 1)',
  'rgba(57, 203, 255, 1)',
  'rgba(7, 197, 86, 1)',
  'rgba(25, 181, 254, 1)',
  'rgba(217, 57, 255, 1)',
  'rgba(255, 57, 71, 1)',
]
const defaultShadowColors = [
  'rgba(0, 0, 0, 0.15)',
]

const normalizeLineGap = value => {
  const rawValue = Number(value)
  const num = Number.isFinite(rawValue) ? Math.round(rawValue) : 15
  return Math.min(Math.max(num, 0), 25)
}
const normalizeLineHeight = value => {
  const rawValue = Number(value)
  const num = Number.isFinite(rawValue) ? Math.round(rawValue) : 30
  return Math.min(Math.max(num, 18), 80)
}
const normalizeExtendedLineGap = value => {
  const rawValue = Number(value)
  const num = Number.isFinite(rawValue) ? Math.round(rawValue) : 5
  return Math.min(Math.max(num, 0), 40)
}
const normalizePadding = value => {
  const rawValue = Number(value)
  const num = Number.isFinite(rawValue) ? Math.round(rawValue) : 14
  return Math.min(Math.max(num, 0), 48)
}

const useLyricUnplayColor = () => {
  const lyric_unplay_color_ref = ref(null)
  let tools

  const initLyricUnplayColor = (color, changed, reset) => {
    if (!lyric_unplay_color_ref.value) return
    tools = pickrTools.create(lyric_unplay_color_ref.value, color, defaultUnplayColors, changed, reset)
  }
  const destroyLyricUnplayColor = () => {
    if (!tools) return
    tools.destroy()
    tools = null
  }
  const setLyricUnplayColor = (color) => {
    tools?.setColor(color)
  }

  return {
    lyric_unplay_color_ref,
    initLyricUnplayColor,
    destroyLyricUnplayColor,
    setLyricUnplayColor,
  }
}

const useLyricPlayedColor = () => {
  const lyric_played_color_ref = ref(null)
  let tools

  const initLyricPlayedColor = (color, changed, reset) => {
    if (!lyric_played_color_ref.value) return
    tools = pickrTools.create(lyric_played_color_ref.value, color, defaultPlayedColors, changed, reset)
  }
  const destroyLyricPlayedColor = () => {
    if (!tools) return
    tools.destroy()
    tools = null
  }
  const setLyricPlayedColor = (color) => {
    tools?.setColor(color)
  }

  return {
    lyric_played_color_ref,
    initLyricPlayedColor,
    destroyLyricPlayedColor,
    setLyricPlayedColor,
  }
}

const useLyricShadowColor = () => {
  const lyric_shadow_color_ref = ref(null)
  let tools

  const initLyricShadowColor = (color, changed, reset) => {
    if (!lyric_shadow_color_ref.value) return
    tools = pickrTools.create(lyric_shadow_color_ref.value, color, defaultShadowColors, changed, reset)
  }
  const destroyLyricShadowColor = () => {
    if (!tools) return
    tools.destroy()
    tools = null
  }
  const setLyricShadowColor = (color) => {
    tools?.setColor(color)
  }

  return {
    lyric_shadow_color_ref,
    initLyricShadowColor,
    destroyLyricShadowColor,
    setLyricShadowColor,
  }
}

const useLyricColor = () => {
  const { lyric_unplay_color_ref, initLyricUnplayColor, destroyLyricUnplayColor, setLyricUnplayColor } = useLyricUnplayColor()
  const { lyric_played_color_ref, initLyricPlayedColor, destroyLyricPlayedColor, setLyricPlayedColor } = useLyricPlayedColor()
  const { lyric_shadow_color_ref, initLyricShadowColor, destroyLyricShadowColor, setLyricShadowColor } = useLyricShadowColor()

  const initColors = () => {
    initLyricUnplayColor(appSetting['desktopLyric.style.lyricUnplayColor'], (color) => {
      updateSetting({ 'desktopLyric.style.lyricUnplayColor': color })
    })
    initLyricPlayedColor(appSetting['desktopLyric.style.lyricPlayedColor'], (color) => {
      updateSetting({ 'desktopLyric.style.lyricPlayedColor': color })
    })
    initLyricShadowColor(appSetting['desktopLyric.style.lyricShadowColor'], (color) => {
      updateSetting({ 'desktopLyric.style.lyricShadowColor': color })
    })
  }

  const destroyColors = () => {
    destroyLyricUnplayColor()
    destroyLyricPlayedColor()
    destroyLyricShadowColor()
  }

  const resetColor = () => {
    const defaultSetting = {
      'desktopLyric.style.lyricUnplayColor': 'rgba(255, 255, 255, 1)',
      'desktopLyric.style.lyricPlayedColor': 'rgba(7, 197, 86, 1)',
      'desktopLyric.style.lyricShadowColor': 'rgba(0, 0, 0, 0.18)',
    }
    updateSetting(defaultSetting)
    setLyricUnplayColor(defaultSetting['desktopLyric.style.lyricUnplayColor'])
    setLyricPlayedColor(defaultSetting['desktopLyric.style.lyricPlayedColor'])
    setLyricShadowColor(defaultSetting['desktopLyric.style.lyricShadowColor'])
  }

  onMounted(() => {
    initColors()
  })
  onBeforeUnmount(() => {
    destroyColors()
  })

  return {
    lyric_unplay_color_ref,
    lyric_played_color_ref,
    lyric_shadow_color_ref,
    resetColor,
  }
}

export default {
  name: 'SettingDesktopLyric',
  components: {
    SettingGroup,
    SettingRow,
    SettingSwitch,
    SettingSegmented,
    SettingSelect,
    FeatureStatusRow,
  },
  setup() {
    const t = useI18n()

    const handleLineGapChange = value => {
      updateSetting({ 'desktopLyric.style.lineGap': normalizeLineGap(value?.target ? value.target.value : value) })
    }
    const handleLineHeightChange = value => {
      updateSetting({ 'desktopLyric.style.lineHeight': normalizeLineHeight(value?.target ? value.target.value : value) })
    }
    const handleExtendedLineGapChange = value => {
      updateSetting({ 'desktopLyric.style.extendedLineGap': normalizeExtendedLineGap(value?.target ? value.target.value : value) })
    }
    const handlePaddingTopChange = value => {
      updateSetting({ 'desktopLyric.style.paddingTop': normalizePadding(value?.target ? value.target.value : value) })
    }
    const handlePaddingBottomChange = value => {
      updateSetting({ 'desktopLyric.style.paddingBottom': normalizePadding(value?.target ? value.target.value : value) })
    }

    const {
      lyric_unplay_color_ref,
      lyric_played_color_ref,
      lyric_shadow_color_ref,
      resetColor,
    } = useLyricColor()

    const systemFontList = ref([])
    const fontList = computed(() => {
      return [{ id: '', label: t('setting__desktop_lyric_font_default') }, ...systemFontList.value]
    })
    void getSystemFonts().then(fonts => {
      systemFontList.value = fonts.map(f => ({ id: f, label: f.replace(/(^"|"$)/g, '') }))
    })

    const fontOptions = computed(() => fontList.value.map(item => ({ value: item.id, label: item.label })))

    const resetWindowSetting = () => {
      updateSetting({
        'desktopLyric.width': 450,
        'desktopLyric.height': 300,
        'desktopLyric.x': null,
        'desktopLyric.y': null,
      })
    }

    return {
      appSetting,
      updateSetting,
      handleLineGapChange,
      handleLineHeightChange,
      handleExtendedLineGapChange,
      handlePaddingTopChange,
      handlePaddingBottomChange,
      lyric_unplay_color_ref,
      lyric_played_color_ref,
      lyric_shadow_color_ref,
      resetColor,
      resetWindowSetting,

      fontList,
      fontOptions,
      isLinux,
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.colors {
  display: flex;
  flex-flow: row wrap;
  gap: 10px 24px;
  font-size: 13px;
}
.item {
  display: flex;
  align-items: center;
  gap: 8px;
}
.color {
  flex: none;
  width: 28px;
  height: 28px;
  border-radius: @radius-control;
  background-color: var(--pcr-color);
  box-shadow: 0 0 0 1px var(--color-line-strong);
  cursor: pointer;

  &:hover {
    box-shadow: 0 0 0 1px var(--color-font-label);
  }
}
</style>
