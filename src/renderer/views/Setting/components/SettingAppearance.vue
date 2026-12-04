<template lang="pug">
dt#appearance {{ $t('setting__appearance') }}
SettingGroup(:title="$t('setting__basic_theme')" title-id="basic_theme")
  .setting-block
      ul(:class="$style.theme")
        li(v-for="theme in themeList" :key="theme.id" :aria-label="theme.name" :style="theme.styles" :class="[$style.themeItem, {[$style.active]: themeId == theme.id}]" @click="toggleTheme(theme)" @contextmenu="handleEditTheme(theme)")
          div(:class="$style.bg")
          span(:class="$style.label") {{ theme.name }}
        li(v-if="showAllTheme || themeId == 'auto'" :aria-label="$t('theme_auto_tip')" :style="autoTheme" :class="[$style.themeItem, $style.auto, {[$style.active]: themeId == 'auto'}]" @click="handleSetThemeAuto" @contextmenu="isShowThemeSelectorModal = true")
          div(:class="$style.bg")
            div(:class="$style.bgContent")
              div(:class="$style.light")
              div(:class="$style.dark")
          span(:class="$style.label") {{ $t('theme_auto') }}
        li(v-if="showAllTheme" :aria-label="$t('theme_add')" :class="[$style.themeItem, $style.add]" @click="handleEditTheme()")
          div(:class="$style.bg")
            div(:class="$style.bgContent")
              svg-icon(:class="$style.icon" name="plus")
          span(:class="$style.label") {{ $t('theme_add') }}
        li(v-if="!showAllTheme" :aria-label="$t('theme_more_btn_show')" :class="[$style.themeItem, $style.moreThme]" @click="showAllTheme = true")
          span(:class="$style.label") {{ $t('theme_more_btn_show') }}
          svg-icon(name="angle-right-solid" :class="$style.activeIcon")

SettingGroup
  SettingRow(:label="$t('setting__basic_background_transparency')" label-id="basic_background_transparency")
    template(#control)
      div(:class="$style.backgroundTransparencyControl")
        input(
          :class="$style.backgroundTransparencyRange" type="range" :min="BACKGROUND_TRANSPARENCY_MIN" :max="BACKGROUND_TRANSPARENCY_MAX" step="1"
          aria-labelledby="basic_background_transparency"
          :aria-valuetext="`${backgroundTransparencyInput}%`"
          :value="backgroundTransparencyInput"
          @input="handleBackgroundTransparencyChange")
        base-input(
          :class="$style.backgroundTransparencyInput" type="number" :min="BACKGROUND_TRANSPARENCY_MIN" :max="BACKGROUND_TRANSPARENCY_MAX" step="1"
          aria-labelledby="basic_background_transparency"
          :model-value="backgroundTransparencyInput"
          @change="handleBackgroundTransparencyChange")
        span(:class="$style.backgroundTransparencyUnit") %
    div(:class="$style.backgroundTransparencyActions")
      base-btn.btn(
        min
        :disabled="!hasPendingBackgroundTransparency"
        @click="handleApplyBackgroundTransparency"
      ) {{ $t('setting__basic_background_transparency_apply') }}

SettingGroup(:title="$t('setting__appearance_effects')" title-id="appearance_effects")
  SettingRow(:label="$t('setting__basic_show_animation')" label-for="setting_show_animate")
    template(#control)
      SettingSwitch(id="setting_show_animate" :model-value="appSetting['common.isShowAnimation']" @update:model-value="updateSetting({'common.isShowAnimation': $event})")
  SettingRow(indent :disabled="!appSetting['common.isShowAnimation']" :label="$t('setting__basic_animation')" label-for="setting_animate")
    template(#control)
      SettingSwitch(id="setting_animate" :disabled="!appSetting['common.isShowAnimation']" :model-value="appSetting['common.randomAnimate']" @update:model-value="updateSetting({'common.randomAnimate': $event})")
  SettingRow(:label="$t('setting__other_transparent_window')" :description="$t('setting__other_transparent_window_tip')" label-for="setting_transparent_window")
    template(#control)
      SettingSwitch(id="setting_transparent_window" :model-value="appSetting['common.transparentWindow']" @update:model-value="updateSetting({'common.transparentWindow': $event})")

SettingGroup
  SettingRow(:label="$t('setting__basic_window_size')" label-id="basic_window_size")
    template(#control)
      SettingSelect(
        id="setting_window_size" aria-labelledby="basic_window_size" :options="windowSizeOptions"
        :disabled="isFullscreen" :model-value="appSetting['common.windowSizeId']" @update:model-value="updateSetting({'common.windowSizeId': $event})")

SettingGroup
  SettingRow(:label="$t('setting__basic_font_size')" label-id="basic_font_size")
    template(#control)
      SettingSelect(
        id="setting_basic_font_size" aria-labelledby="basic_font_size" :options="fontSizeOptions"
        :disabled="isFullscreen" :model-value="appSetting['common.fontSize']" @update:model-value="updateSetting({'common.fontSize': $event})")

SettingGroup
  SettingRow(:label="$t('setting__basic_font')" label-id="basic_font")
    template(#control)
      SettingSelect(
        id="setting_basic_font_primary" aria-labelledby="basic_font" :options="fontOptions"
        :model-value="fonts[0]" @update:model-value="updateFonts($event, fonts[1])")
      SettingSelect(
        v-if="fonts[0]" id="setting_basic_font_secondary" aria-labelledby="basic_font" :options="fontOptions"
        :model-value="fonts[1]" @update:model-value="updateFonts(fonts[0], $event)")

SettingGroup
  SettingRow(:label="$t('setting__basic_control_btn_position')" label-id="basic_control_btn_position")
    template(#control)
      SettingSegmented(
        name="setting_basic_control_btn_position" aria-labelledby="basic_control_btn_position" :options="controlBtnPositionOptions"
        :model-value="appSetting['common.controlBtnPosition']" @update:model-value="updateSetting({'common.controlBtnPosition': $event})")

SettingGroup(:title="$t('setting__basic_sidebar')" title-id="basic_sidebar")
  SettingRow(:label="$t('setting__basic_sidebar_show_scrollbar')" label-for="setting_basic_sidebar_show_scrollbar")
    template(#control)
      SettingSwitch(
        id="setting_basic_sidebar_show_scrollbar"
        :model-value="appSetting['common.isShowSidebarScrollbar']"
        @update:model-value="updateSetting({ 'common.isShowSidebarScrollbar': $event })")
  SettingRow(:label="$t('setting__basic_sidebar_setting_location')" label-id="basic_sidebar_setting_location")
    template(#control)
      SettingSegmented(
        name="setting_basic_sidebar_setting_location" aria-labelledby="basic_sidebar_setting_location" :options="sidebarSettingLocationOptions"
        :model-value="appSetting['common.sidebarSettingLocation']"
        @update:model-value="updateSetting({ 'common.sidebarSettingLocation': $event })")
  .setting-block
    SidebarFontSettings

SettingGroup
  SettingRow(:label="$t('setting__list_my_list_sidebar_scale')" label-id="list_my_list_sidebar_scale")
    template(#control)
      div(:class="$style.scaleControl")
        input(
          :class="$style.scaleRange" type="range" min="70" max="130" step="5"
          :value="appSetting['list.myListSidebarScale']"
          @input="handleSidebarScaleChange")
        base-input(
          :class="$style.scaleInput" type="number"
          :model-value="appSetting['list.myListSidebarScale']"
          @change="handleSidebarScaleChange")
        span(:class="$style.scaleUnit") %

SettingGroup
  SettingRow(:label="$t('setting__list_playlist_profile_scale')" label-id="list_playlist_profile_scale")
    template(#control)
      div(:class="$style.scaleControl")
        input(
          :class="$style.scaleRange" type="range" min="60" max="140" step="5"
          :value="appSetting['list.playlistProfileScale']"
          @input="handlePlaylistProfileScaleChange")
        base-input(
          :class="$style.scaleInput" type="number"
          :model-value="appSetting['list.playlistProfileScale']"
          @change="handlePlaylistProfileScaleChange")
        span(:class="$style.scaleUnit") %

SettingGroup
  SettingRow(:label="$t('setting__basic_playbar_height')" label-id="basic_playbar_height")
    template(#control)
      div(:class="$style.playBarHeightControl")
        input(
          :class="$style.playBarHeightRange" type="range" :min="PLAY_BAR_HEIGHT_MIN" :max="PLAY_BAR_HEIGHT_MAX" step="1"
          aria-labelledby="basic_playbar_height"
          :value="appSetting['common.playBarHeight']"
          @input="handlePlayBarHeightChange")
        base-input(
          :class="$style.playBarHeightInput" type="number" :min="PLAY_BAR_HEIGHT_MIN" :max="PLAY_BAR_HEIGHT_MAX" step="1"
          aria-labelledby="basic_playbar_height"
          :model-value="playBarHeightInput"
          @change="handlePlayBarHeightChange")
        span(:class="$style.playBarHeightUnit") px

SettingGroup
  SettingRow(:label="$t('setting__basic_playbar_progress_style')" label-id="basic_playbar_progress_style")
    template(#control)
      SettingSegmented(
        name="setting_basic_playbar_progress_style" aria-labelledby="basic_playbar_progress_style" :options="playBarProgressStyleOptions"
        :model-value="appSetting['common.playBarProgressStyle']" @update:model-value="updateSetting({'common.playBarProgressStyle': $event})")

ThemeSelectorModal(v-model="isShowThemeSelectorModal")
ThemeEditModal(v-model="isShowThemeEditModal" :theme-id="editThemeId" @submit="handleRefreshTheme")
</template>

<script>
import { computed, ref, watch, reactive, shallowReactive } from '@common/utils/vueTools'
import { windowSizeList, isFullscreen, themeId } from '@renderer/store'
import { useI18n } from '@root/lang'
import { getSystemFonts } from '@renderer/utils/ipc'
import { dialog } from '@renderer/plugins/Dialog'

import ThemeSelectorModal from './ThemeSelectorModal.vue'
import ThemeEditModal from './ThemeEditModal/index.vue'
import SidebarFontSettings from './SidebarFontSettings.vue'
import SettingGroup from './common/SettingGroup.vue'
import SettingRow from './common/SettingRow.vue'
import SettingSwitch from './common/SettingSwitch.vue'
import SettingSegmented from './common/SettingSegmented.vue'
import SettingSelect from './common/SettingSelect.vue'
import { appSetting, mergeSetting, updateSetting } from '@renderer/store/setting'
import { getThemes, applyTheme, findTheme, buildBgUrl } from '@renderer/store/utils'
import {
  PLAY_BAR_HEIGHT_MAX,
  PLAY_BAR_HEIGHT_MIN,
  normalizePlayBarHeight,
} from '@common/utils/playBarLayout'
import {
  BACKGROUND_TRANSPARENCY_MAX,
  BACKGROUND_TRANSPARENCY_MIN,
  normalizeBackgroundTransparency,
} from '@common/utils/backgroundTransparency'

const normalizeSidebarScale = value => {
  const num = Math.round(Number(value) || 90)
  return Math.min(130, Math.max(70, num))
}
const normalizePlaylistProfileScale = value => {
  const num = Math.round(Number(value) || 85)
  return Math.min(140, Math.max(60, num))
}

export default {
  name: 'SettingAppearance',
  components: {
    ThemeSelectorModal,
    ThemeEditModal,
    SidebarFontSettings,
    SettingGroup,
    SettingRow,
    SettingSwitch,
    SettingSegmented,
    SettingSelect,
  },
  setup() {
    const t = useI18n()

    const showAllTheme = ref(false)
    const defaultThemesRaw = shallowReactive([])
    const defaultThemes = computed(() => {
      return defaultThemesRaw.map(theme => ({ ...theme, isDefault: true, name: t('theme_' + theme.id) }))
    })
    const userThemes = shallowReactive([])
    const allThemes = computed(() => {
      return [...defaultThemes.value, ...userThemes]
    })
    const themeList = computed(() => {
      if (!allThemes.value.length) return []
      return showAllTheme.value
        ? allThemes.value
        : themeId.value == 'auto'
          ? []
          : [allThemes.value.find(t => t.id == themeId.value) ?? allThemes.value[0]]
    })
    const autoTheme = reactive({})
    const updateAutoTheme = (info) => {
      let light = findTheme(info, appSetting['theme.lightId'])
      light ??= info.themes.find(theme => theme.id == 'green')
      let dark = findTheme(info, appSetting['theme.darkId'])
      dark ??= info.themes.find(theme => theme.id == 'black')
      autoTheme['--color-primary-theme-light'] = light.config.themeColors['--color-theme']
      autoTheme['--background-image-theme-light'] = light.isCustom
        ? light.config.extInfo['--background-image'] == 'none'
          ? 'none'
          : buildBgUrl(light.config.extInfo['--background-image'], info.dataPath)
        : light.config.extInfo['--background-image']
      autoTheme['--color-primary-theme-dark'] = dark.config.themeColors['--color-theme']
      autoTheme['--background-image-theme-dark'] = dark.isCustom
        ? dark.config.extInfo['--background-image'] == 'none'
          ? 'none'
          : buildBgUrl(dark.config.extInfo['--background-image'], info.dataPath)
        : dark.config.extInfo['--background-image']
    }

    let dataPath = ''
    const init = () => {
      getThemes((info) => {
        // console.log(info)
        dataPath = info.dataPath
        defaultThemesRaw.splice(0, defaultThemesRaw.length, ...info.themes.map(t => {
          return {
            id: t.id,
            styles: {
              '--color-primary-theme': t.config.themeColors['--color-theme'],
              '--background-image-theme': t.config.extInfo['--background-image'],
            },
          }
        }))
        userThemes.splice(0, userThemes.length, ...info.userThemes.map(t => {
          return {
            id: t.id,
            name: t.name,
            styles: {
              '--color-primary-theme': t.config.themeColors['--color-theme'],
              '--background-image-theme': t.config.extInfo['--background-image'] == 'none'
                ? 'none'
                : buildBgUrl(t.config.extInfo['--background-image'], info.dataPath),
            },
          }
        }))
        updateAutoTheme(info)
      })
    }
    const editThemeId = ref('')
    const handleEditTheme = (theme) => {
      // console.log(theme)
      if (theme?.isDefault) return
      if (!theme && userThemes.length >= 10) {
        void dialog({
          message: t('theme_max_tip'),
          confirmButtonText: t('alert_button_text'),
        })
        return
      }
      editThemeId.value = theme ? theme.id : ''
      isShowThemeEditModal.value = true
    }
    const handleRefreshTheme = () => {
      init()
    }
    init()
    const toggleTheme = (theme) => {
      if (themeId.value == theme.id) return
      themeId.value = theme.id
      applyTheme(theme.id, appSetting['theme.lightId'], appSetting['theme.darkId'], dataPath)
      updateSetting({ 'theme.id': theme.id })
    }

    watch(() => [appSetting['theme.lightId'], appSetting['theme.darkId']], () => {
      getThemes(updateAutoTheme)
    })
    const isShowThemeSelectorModal = ref(false)
    const handleSetThemeAuto = () => {
      if (themeId.value == 'auto') return
      if (window.localStorage.getItem('theme-auto-tip') != 'true') {
        window.localStorage.setItem('theme-auto-tip', 'true')
        void dialog({
          message: t('setting__basic_theme_auto_tip'),
          confirmButtonText: t('ok'),
        })
      }
      toggleTheme({ id: 'auto' })
    }
    const isShowThemeEditModal = ref(false)

    const handleSidebarScaleChange = value => {
      updateSetting({ 'list.myListSidebarScale': normalizeSidebarScale(value?.target ? value.target.value : value) })
    }
    const handlePlaylistProfileScaleChange = value => {
      updateSetting({ 'list.playlistProfileScale': normalizePlaylistProfileScale(value?.target ? value.target.value : value) })
    }

    const controlBtnPositionList = computed(() => {
      return [
        { id: 'left', name: t('setting__basic_control_btn_position_left') },
        { id: 'right', name: t('setting__basic_control_btn_position_right') },
      ]
    })

    const controlBtnPositionOptions = computed(() => controlBtnPositionList.value.map(item => ({
      value: item.id,
      label: item.name,
      id: `setting_basic_control_btn_position_${item.id}`,
    })))
    const sidebarSettingLocationOptions = computed(() => [
      { value: 'bottom', label: t('setting__basic_sidebar_setting_location_bottom'), id: 'setting_basic_sidebar_setting_location_bottom' },
      { value: 'accountMenu', label: t('setting__basic_sidebar_setting_location_account_menu'), id: 'setting_basic_sidebar_setting_location_account_menu' },
    ])
    const playBarProgressStyleOptions = computed(() => [
      { value: 'mini', label: t('setting__basic_playbar_progress_style_mini'), id: 'setting_basic_playbar_progress_style_mini' },
      { value: 'middle', label: t('setting__basic_playbar_progress_style_middle'), id: 'setting_basic_playbar_progress_style_middle' },
      { value: 'full', label: t('setting__basic_playbar_progress_style_full'), id: 'setting_basic_playbar_progress_style_full' },
    ])
    const windowSizeOptions = computed(() => windowSizeList.map(item => ({
      value: item.id,
      label: t('setting__basic_window_size_' + item.name),
      id: `setting_window_size_${item.id}`,
    })))

    const playBarHeightInput = ref(normalizePlayBarHeight(appSetting['common.playBarHeight']))
    const handlePlayBarHeightChange = value => {
      const nextValue = value?.target ? value.target.value : value
      const height = normalizePlayBarHeight(nextValue)
      playBarHeightInput.value = height
      updateSetting({ 'common.playBarHeight': height })
    }
    watch(() => appSetting['common.playBarHeight'], value => {
      playBarHeightInput.value = normalizePlayBarHeight(value)
    })

    const backgroundTransparencyInput = ref(normalizeBackgroundTransparency(appSetting['common.backgroundTransparency']))
    const hasPendingBackgroundTransparency = computed(() => (
      backgroundTransparencyInput.value != normalizeBackgroundTransparency(appSetting['common.backgroundTransparency'])
    ))
    const handleBackgroundTransparencyChange = value => {
      const nextValue = value?.target ? value.target.value : value
      backgroundTransparencyInput.value = normalizeBackgroundTransparency(nextValue)
    }
    const handleApplyBackgroundTransparency = () => {
      const transparency = normalizeBackgroundTransparency(backgroundTransparencyInput.value)
      const setting = { 'common.backgroundTransparency': transparency }
      backgroundTransparencyInput.value = transparency
      mergeSetting(setting)
      updateSetting(setting)
    }
    watch(() => appSetting['common.backgroundTransparency'], value => {
      const transparency = normalizeBackgroundTransparency(value)
      if (backgroundTransparencyInput.value != transparency) backgroundTransparencyInput.value = transparency
    })

    const systemFontList = ref([])
    const fontList = computed(() => {
      return [{ id: '', label: t('setting__desktop_lyric_font_default') }, ...systemFontList.value]
    })
    void getSystemFonts().then(fonts => {
      systemFontList.value = fonts.map(f => ({ id: f, label: f.replace(/(^"|"$)/g, '') }))
    })

    const fonts = computed(() => {
      if (!appSetting['common.font']) return ['', '']
      let [f1 = '', f2 = ''] = appSetting['common.font'].split(',')
      return [f1.trim(), f2.trim()]
    })
    const updateFonts = (font1, font2) => {
      let font = []
      if (font1) font.push(font1)
      if (font2) font.push(font2)
      updateSetting({ 'common.font': font.join(', ') })
    }
    const fontSizeList = computed(() => {
      return [
        { id: 14, label: t('setting__basic_font_size_14px') },
        { id: 15, label: t('setting__basic_font_size_15px') },
        { id: 16, label: t('setting__basic_font_size_16px') },
        { id: 17, label: t('setting__basic_font_size_17px') },
        { id: 18, label: t('setting__basic_font_size_18px') },
        { id: 19, label: t('setting__basic_font_size_19px') },
      ]
    })

    const fontOptions = computed(() => fontList.value.map(item => ({ value: item.id, label: item.label })))
    const fontSizeOptions = computed(() => fontSizeList.value.map(item => ({
      value: item.id,
      label: item.label,
      id: `setting_basic_font_size_${item.id}`,
    })))

    return {
      appSetting,
      updateSetting,
      userThemes,
      autoTheme,
      showAllTheme,
      themeList,
      fonts,
      updateFonts,
      // currentStting,
      // themes,
      // themeClassName,
      isShowThemeSelectorModal,
      isShowThemeEditModal,
      handleSetThemeAuto,
      windowSizeOptions,
      handleSidebarScaleChange,
      handlePlaylistProfileScaleChange,
      controlBtnPositionOptions,
      sidebarSettingLocationOptions,
      playBarProgressStyleOptions,
      PLAY_BAR_HEIGHT_MIN,
      PLAY_BAR_HEIGHT_MAX,
      playBarHeightInput,
      handlePlayBarHeightChange,
      BACKGROUND_TRANSPARENCY_MIN,
      BACKGROUND_TRANSPARENCY_MAX,
      backgroundTransparencyInput,
      hasPendingBackgroundTransparency,
      handleBackgroundTransparencyChange,
      handleApplyBackgroundTransparency,
      fontOptions,
      fontSizeOptions,
      isFullscreen,
      toggleTheme,
      themeId,
      handleRefreshTheme,
      editThemeId,
      handleEditTheme,
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.theme {
  display: flex;
  flex-flow: row wrap;
  // padding: 0 15px;
  margin-bottom: -20px;

  .themeItem {
    display: flex;
    flex-flow: column nowrap;
    align-items: center;
    cursor: pointer;
    // color: var(--color-primary);
    margin-right: 8px;
    transition: .3s ease;
    transition-property: color, opacity;
    margin-bottom: 18px;
    width: 86px;

    &:hover {
      opacity: .7;
    }

    &:last-child {
      margin-right: 0;
    }

    &.active {
      color: var(--color-primary-font-active);
      .bg {
        border-color: var(--color-primary-font-active);
      }

      &:hover {
        opacity: 1;
      }
    }

    .bg {
      display: block;
      width: 36px;
      height: 36px;
      margin-bottom: 5px;
      border: 2Px solid transparent;
      padding: 2Px;
      transition: border-color .3s ease;
      border-radius: 5px;
      &:after {
        display: block;
        content: ' ';
        width: 100%;
        height: 100%;
        border-radius: @radius-border;
        background-position: center;
        background-size: cover;
        background-repeat: no-repeat;
        background-color: var(--color-primary-theme);
        background-image: var(--background-image-theme);
      }
    }

    .label {
      width: 100%;
      text-align: center;
      height: 1.2em;
    }

    &.auto {

      &.active {
        color: var(--color-primary-font-active);
        .bg {
          border-color: var(--color-primary-font-active);
        }
      }

      >.bg {
        &:after {
          content: none;
        }
      }
      .bgContent {
        position: relative;
        height: 100%;
        overflow: hidden;
        border-radius: 5px;
      }
      .light, .dark {
        position: absolute;
        left: 0;
        top: 0;
        width: 100%;
        height: 100%;
        &:after {
          display: block;
          content: ' ';
          width: 100%;
          height: 100%;
          background-position: center;
          background-size: cover;
          background-repeat: no-repeat;
        }
      }
      .light {
        &:after {
          clip-path: polygon(0 0, 100% 0, 0 100%);
        }
        svg {
          fill: var(--color-primary-theme-light);
        }
        &:after {
          background-color: var(--color-primary-theme-light);
          background-image: var(--background-image-theme-light);
        }
      }
      .dark {
        &:after {
          clip-path: polygon(0 100%, 100% 0, 100% 100%);
        }
        svg {
          fill: var(--color-primary-theme-dark);
        }
        &:after {
          background-color: var(--color-primary-theme-dark);
          background-image: var(--background-image-theme-dark);
        }
      }
    }

    &.add {
      >.bg {
        &:after {
          content: none;
        }
        .bgContent {
          transition: .3s ease;
          transition-property: border, color;
          box-sizing: border-box;
          border: 1Px dashed var(--color-primary-light-100-alpha-300);
          color: var(--color-primary-light-100-alpha-300);
          position: relative;
          height: 100%;
          overflow: hidden;
          border-radius: 5px;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .icon {
          // position: absolute;
          // font-size: 16px;
          width: 66%;
          height: auto;
        }
      }
      .label {
        color: var(--color-primary-dark-100-alpha-300);
      }
    }

    &.moreThme {
      flex-direction: row;
      width: auto;
      gap: 5px;
      color: var(--color-primary-font-active);
      .label {
        height: auto;
      }
    }
  }
}

.playBarHeightControl,
.backgroundTransparencyControl,
.scaleControl {
  display: flex;
  align-items: center;
  gap: 8px;
}

.playBarHeightRange,
.backgroundTransparencyRange,
.scaleRange {
  width: 180px;
  max-width: 36vw;
  accent-color: var(--color-primary);
  cursor: pointer;
}

.playBarHeightInput,
.backgroundTransparencyInput,
.scaleInput {
  width: 62px;
  text-align: center;
}

.playBarHeightUnit,
.backgroundTransparencyUnit,
.scaleUnit {
  color: var(--color-label);
}

.backgroundTransparencyActions {
  display: flex;
  align-items: center;
}

</style>
