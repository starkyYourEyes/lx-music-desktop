<template>
  <material-modal :show="modelValue" :title="$t(themeId ? 'theme_edit_modal__title_edit' : 'theme_edit_modal__title_add')" width="40rem" max-height="90%" teleport="#view" @close="handleClose">
    <main class="modal-body scroll">
      <div :class="$style.head">
        <div :class="$style.image">
          <button type="button" :class="$style.imageBtn" :aria-label="$t(bgImg ? 'theme_edit_modal__bg_image_change' : 'theme_edit_modal__bg_image_add')" @click="selectBgImg">
            <img v-if="bgImg" loading="lazy" decoding="async" :src="bgImg" alt="">
            <template v-else>
              <svg-icon name="ui-image" />
              <span>{{ $t('theme_edit_modal__bg_image_add') }}</span>
            </template>
          </button>
          <button v-if="bgImg" type="button" class="icon-btn" :class="$style.removeImage" :aria-label="$t('theme_edit_modal__bg_image_remove')" @click="removeBgImg">
            <svg-icon name="ui-trash" />
          </button>
        </div>
        <div :class="$style.options">
          <label :class="$style.name">
            <span>{{ $t('theme_selector_modal__theme_name') }}</span>
            <base-input ref="dom_name" v-model="themeName" :trim="false" maxlength="20" :aria-invalid="isNameMissing || undefined" @submit="save(handleSubmit)" />
          </label>
          <p v-if="isNameMissing" :class="$style.missing" role="alert">
            <svg-icon name="ui-warning" />
            <span>{{ $t('theme_edit_modal__name_empty') }}</span>
          </p>
          <base-checkbox id="theme_edit_modal__dark" v-model="isDark" :label="$t('theme_edit_modal__dark')" @change="handleDark" />
          <base-checkbox id="theme_edit_modal__dark_font" v-model="isDarkFont" :label="$t('theme_edit_modal__dark_font')" @change="handleDarkFont" />
          <base-checkbox id="theme_edit_modal__preview" v-model="preview" :label="$t('theme_edit_modal__preview')" @change="handlePreview" />
        </div>
      </div>
      <section v-for="group in colorGroups" :key="group.title" :class="$style.group">
        <h3>{{ $t(group.title) }}</h3>
        <div :class="$style.colors">
          <!-- The colour picker writes the colour into the row as --pcr-color. -->
          <button v-for="color in group.colors" :key="color.label" :ref="el => { color.dom.value = el }" type="button" :class="$style.color">
            <span :class="[$style.swatch, { [$style.round]: group.round }]" />
            <span :class="$style.label">{{ $t(color.label) }}</span>
            <span v-if="color.tag" class="badge" :class="$style.tag">{{ color.tag.includes('__') ? $t(color.tag) : color.tag }}</span>
          </button>
        </div>
      </section>
    </main>
    <template #footer>
      <button v-if="themeId" type="button" class="pill-btn" :class="$style.remove" @click="handleRemove">{{ $t('theme_edit_modal__remove') }}</button>
      <button type="button" class="pill-btn" @click="handleCancel">{{ $t('btn_cancel') }}</button>
      <button v-if="themeId" type="button" class="pill-btn" @click="save(handleSaveNew)">{{ $t('theme_edit_modal__save_new') }}</button>
      <button type="button" class="pill-btn primary" @click="save(handleSubmit)">{{ $t('btn_save') }}</button>
    </template>
  </material-modal>
</template>

<script>
import { joinPath } from '@common/utils/nodejs'
import { nextTick, ref, watch } from '@common/utils/vueTools'
import { applyTheme, buildBgUrl, buildThemeColors, getThemes, copyTheme, setThemeDarkFlag } from '@renderer/store/utils'
import { isUrl, encodePath } from '@common/utils/common'
// import { appSetting, updateSetting } from '@renderer/store/setting'
// import { applyTheme, getThemes } from '@renderer/store/utils'
import { createThemeColors } from '@common/theme/utils'
import useMainColor from './useMainColor'
import useFontColor from './useFontColor'
import useAppBgColor from './useAppBgColor'
import useMainBgColor from './useMainBgColor'
import useAsideFontColor from './useAsideFontColor'
import useBadgePrimaryColor from './useBadgePrimaryColor'
import useBadgeSecondaryColor from './useBadgeSecondaryColor'
import useBadgeTertiaryColor from './useBadgeTertiaryColor'
import useCloseBtnColor from './useCloseBtnColor'
import useMinBtnColor from './useMinBtnColor'
import useHideBtnColor from './useHideBtnColor'
import { appSetting, updateSetting } from '@renderer/store/setting'
import { discardThemeImage, removeTheme, saveTheme, showSelectDialog, stageThemeImage } from '@renderer/utils/ipc'
import { dialog } from '@renderer/plugins/Dialog'
import { themeInfo } from '@renderer/store'


export default {
  name: 'ThemeSelectorModal',
  props: {
    modelValue: {
      type: Boolean,
      default: false,
    },
    themeId: {
      type: String,
      default: '',
    },
  },
  emits: ['update:modelValue', 'submit'],
  setup(props, { emit }) {
    const themeName = ref('')
    const dom_name = ref(null)
    const isNameMissing = ref(false)
    watch(() => themeName.value, () => { isNameMissing.value = false })
    const isDark = ref(false)
    const isDarkFont = ref(false)
    const preview = ref(false)
    const bgImg = ref('')
    let bgImgRaw = ''
    let currentBgStagingId = ''
    const takeCurrentBgStagingId = () => {
      const stagingId = currentBgStagingId
      currentBgStagingId = ''
      return stagingId
    }

    let theme

    const getColor = (color, theme) => {
      return color.startsWith('var')
        ? theme.config.themeColors[color.replace(/var\((.+)\)/, '$1')]
        : color
    }

    const createPreview = () => {
      if (!preview.value) return
      const colors = buildThemeColors(theme, themeInfo.dataPath)
      // A picture that was just chosen becomes part of the theme only when that is saved.
      if (currentBgStagingId) colors['--background-image'] = buildBgUrl(bgImgRaw, '')
      window.setTheme(colors)
      setThemeDarkFlag(!!theme.isDark)
    }

    // '--color-app-background': string
    // '--color-main-background': string
    // '--color-nav-font': string
    // '--background-image': string
    // '--background-image-position': string
    // '--background-image-size': string

    // // 关闭按钮颜色
    // '--color-btn-hide': string
    // '--color-btn-min': string
    // '--color-btn-close': string

    // // 徽章颜色
    // '--color-badge-primary': string
    // '--color-badge-secondary': string
    // '--color-badge-tertiary': string
    const { primary_color_ref, initMainColor, destroyMainColor } = useMainColor()
    const { font_color_ref, initFontColor, destroyFontColor } = useFontColor()
    const { app_bg_color_ref, initAppBgColor, destroyAppBgColor, setAppBgColor } = useAppBgColor()
    const { aside_font_color_ref, initAsideFontColor, destroyAsideFontColor, setAsideFontColor } = useAsideFontColor()
    const { main_bg_color_ref, initMainBgColor, destroyMainBgColor, setMainBgColor } = useMainBgColor()
    const { badge_primary_color_ref, initBadgePrimaryColor, destroyBadgePrimaryColor, setBadgePrimaryColor } = useBadgePrimaryColor()
    const { badge_secondary_color_ref, initBadgeSecondaryColor, destroyBadgeSecondaryColor, setBadgeSecondaryColor } = useBadgeSecondaryColor()
    const { badge_tertiary_color_ref, initBadgeTertiaryColor, destroyBadgeTertiaryColor, setBadgeTertiaryColor } = useBadgeTertiaryColor()
    const { close_btn_color_ref, initCloseBtnColor, destroyCloseBtnColor, setCloseBtnColor } = useCloseBtnColor()
    const { min_btn_color_ref, initMinBtnColor, destroyMinBtnColor, setMinBtnColor } = useMinBtnColor()
    const { hide_btn_color_ref, initHideBtnColor, destroyHideBtnColor, setHideBtnColor } = useHideBtnColor()

    const colorGroups = [
      {
        title: 'theme_edit_modal__colors',
        colors: [
          { label: 'theme_edit_modal__primary', dom: primary_color_ref },
          { label: 'theme_edit_modal__font', dom: font_color_ref },
          { label: 'theme_edit_modal__main_bg', dom: main_bg_color_ref },
          { label: 'theme_edit_modal__app_bg', dom: app_bg_color_ref },
          { label: 'theme_edit_modal__aside_color', dom: aside_font_color_ref },
        ],
      },
      {
        title: 'theme_edit_modal__badge',
        colors: [
          { label: 'theme_edit_modal__badge_primary', dom: badge_primary_color_ref, tag: 'tag__lossless' },
          { label: 'theme_edit_modal__badge_secondary', dom: badge_secondary_color_ref, tag: 'tag__high_quality' },
          { label: 'theme_edit_modal__badge_tertiary', dom: badge_tertiary_color_ref, tag: 'KW' },
        ],
      },
      {
        title: 'theme_edit_modal__control_btn',
        round: true,
        colors: [
          { label: 'theme_edit_modal__close_btn', dom: close_btn_color_ref },
          { label: 'theme_edit_modal__min_btn', dom: min_btn_color_ref },
          { label: 'theme_edit_modal__hide_btn', dom: hide_btn_color_ref },
        ],
      },
    ]

    let appBgColorOrigin
    let appBgColor
    let asideFontColorOrigin
    let asideFontColor
    let mainBgColorOrigin
    let mainBgColor
    let badgePrimaryColorOrigin
    let badgePrimaryColor
    let badgeSecondaryColorOrigin
    let badgeSecondaryColor
    let badgeTertiaryColorOrigin
    let badgeTertiaryColor
    let closeBtnColorOrigin
    let closeBtnColor
    let minBtnColorOrigin
    let minBtnColor
    let hideBtnColorOrigin
    let hideBtnColor

    const applyPrimaryColor = (color, fontColor, isDark, isDarkFont) => {
      theme.config.themeColors = createThemeColors(color, fontColor, isDark, isDarkFont)
      if (theme.config.extInfo['--color-app-background'].startsWith('var')) setAppBgColor(getColor(appBgColorOrigin, theme))
      if (theme.config.extInfo['--color-nav-font'].startsWith('var')) setAsideFontColor(getColor(asideFontColorOrigin, theme))
      if (theme.config.extInfo['--color-main-background'].startsWith('var')) setMainBgColor(getColor(mainBgColorOrigin, theme))
      if (theme.config.extInfo['--color-badge-primary'].startsWith('var')) setBadgePrimaryColor(getColor(badgePrimaryColorOrigin, theme))
      if (theme.config.extInfo['--color-badge-secondary'].startsWith('var')) setBadgeSecondaryColor(getColor(badgeSecondaryColorOrigin, theme))
      if (theme.config.extInfo['--color-badge-tertiary'].startsWith('var')) setBadgeTertiaryColor(getColor(badgeTertiaryColorOrigin, theme))
      if (theme.config.extInfo['--color-btn-close'].startsWith('var')) setCloseBtnColor(getColor(closeBtnColorOrigin, theme))
      if (theme.config.extInfo['--color-btn-min'].startsWith('var')) setMinBtnColor(getColor(minBtnColorOrigin, theme))
      if (theme.config.extInfo['--color-btn-hide'].startsWith('var')) setHideBtnColor(getColor(hideBtnColorOrigin, theme))

      createPreview()
    }

    // The picker is made anew so that its "reset" goes back to this colour.
    const setFontColor = (color) => {
      destroyFontColor()
      initFontColor(color, (color) => {
        applyPrimaryColor(theme.config.themeColors['--color-primary'], color, theme.isDark, theme.isDarkFont)
      })
    }
    // The picker names every row "choose a colour", but the row says itself which one it is for.
    const nameRows = () => {
      for (const { colors } of colorGroups) for (const { dom } of colors) dom.value?.removeAttribute('aria-label')
    }

    const initColors = (_theme) => {
      theme = _theme
      // console.log(theme)
      themeName.value = theme.name
      isNameMissing.value = false
      isDark.value = theme.isDark
      isDarkFont.value = theme.isDarkFont ?? false
      if (theme.config.extInfo['--background-image'] == 'none') {
        bgImg.value = ''
        bgImgRaw = ''
      } else {
        bgImgRaw = isUrl(theme.config.extInfo['--background-image'])
          ? theme.config.extInfo['--background-image']
          : joinPath(themeInfo.dataPath, theme.config.extInfo['--background-image'])
        bgImg.value = encodePath(bgImgRaw)
      }
      appBgColorOrigin = theme.config.extInfo['--color-app-background']
      appBgColor = getColor(appBgColorOrigin, theme)
      asideFontColorOrigin = theme.config.extInfo['--color-nav-font']
      asideFontColor = getColor(asideFontColorOrigin, theme)
      mainBgColorOrigin = theme.config.extInfo['--color-main-background']
      mainBgColor = getColor(mainBgColorOrigin, theme)
      badgePrimaryColorOrigin = theme.config.extInfo['--color-badge-primary']
      badgePrimaryColor = getColor(badgePrimaryColorOrigin, theme)
      badgeSecondaryColorOrigin = theme.config.extInfo['--color-badge-secondary']
      badgeSecondaryColor = getColor(badgeSecondaryColorOrigin, theme)
      badgeTertiaryColorOrigin = theme.config.extInfo['--color-badge-tertiary']
      badgeTertiaryColor = getColor(badgeTertiaryColorOrigin, theme)
      closeBtnColorOrigin = theme.config.extInfo['--color-btn-close']
      closeBtnColor = getColor(closeBtnColorOrigin, theme)
      minBtnColorOrigin = theme.config.extInfo['--color-btn-min']
      minBtnColor = getColor(minBtnColorOrigin, theme)
      hideBtnColorOrigin = theme.config.extInfo['--color-btn-hide']
      hideBtnColor = getColor(hideBtnColorOrigin, theme)

      initMainColor(theme.config.themeColors['--color-primary'], (color) => {
        applyPrimaryColor(color, theme.config.themeColors['--color-1000'], theme.isDark, theme.isDarkFont)
      })
      setFontColor(theme.config.themeColors['--color-1000'] ?? (theme.isDark ? 'rgb(229, 229, 229)' : 'rgb(33, 33, 33)'))
      initAppBgColor(appBgColor, (color) => {
        // console.log('appBgColor', color)
        theme.config.extInfo['--color-app-background'] = color == appBgColor ? appBgColorOrigin : color
        createPreview()
      }, () => { setAppBgColor(getColor(appBgColorOrigin, theme)) })
      initAsideFontColor(asideFontColor, (color) => {
        theme.config.extInfo['--color-nav-font'] = color == asideFontColor ? asideFontColorOrigin : color
        createPreview()
      }, () => { setAsideFontColor(getColor(asideFontColorOrigin, theme)) })
      initMainBgColor(mainBgColor, (color) => {
        theme.config.extInfo['--color-main-background'] = color == mainBgColor ? mainBgColorOrigin : color
        createPreview()
      }, () => { setMainBgColor(getColor(mainBgColorOrigin, theme)) })
      initBadgePrimaryColor(badgePrimaryColor, (color) => {
        theme.config.extInfo['--color-badge-primary'] = color == badgePrimaryColor ? badgePrimaryColorOrigin : color
        createPreview()
      }, () => { setBadgePrimaryColor(getColor(badgePrimaryColorOrigin, theme)) })
      initBadgeSecondaryColor(badgeSecondaryColor, (color) => {
        theme.config.extInfo['--color-badge-secondary'] = color == badgeSecondaryColor ? badgeSecondaryColorOrigin : color
        createPreview()
      }, () => { setBadgeSecondaryColor(getColor(badgeSecondaryColorOrigin, theme)) })
      initBadgeTertiaryColor(badgeTertiaryColor, (color) => {
        theme.config.extInfo['--color-badge-tertiary'] = color == badgeTertiaryColor ? badgeTertiaryColorOrigin : color
        createPreview()
      }, () => { setBadgeTertiaryColor(getColor(badgeTertiaryColorOrigin, theme)) })
      initCloseBtnColor(closeBtnColor, (color) => {
        theme.config.extInfo['--color-btn-close'] = color == closeBtnColor ? closeBtnColorOrigin : color
        createPreview()
      }, () => { setCloseBtnColor(getColor(closeBtnColorOrigin, theme)) })
      initMinBtnColor(minBtnColor, (color) => {
        theme.config.extInfo['--color-btn-min'] = color == minBtnColor ? minBtnColorOrigin : color
        createPreview()
      }, () => { setMinBtnColor(getColor(minBtnColorOrigin, theme)) })
      initHideBtnColor(hideBtnColor, (color) => {
        theme.config.extInfo['--color-btn-hide'] = color == hideBtnColor ? hideBtnColorOrigin : color
        createPreview()
      }, () => { setHideBtnColor(getColor(hideBtnColorOrigin, theme)) })
      nameRows()

      createPreview()
    }
    const destroyColors = () => {
      destroyMainColor()
      destroyFontColor()
      destroyAppBgColor()
      destroyAsideFontColor()
      destroyMainBgColor()
      destroyBadgePrimaryColor()
      destroyBadgeSecondaryColor()
      destroyBadgeTertiaryColor()
      destroyCloseBtnColor()
      destroyMinBtnColor()
      destroyHideBtnColor()
    }

    watch(() => props.modelValue, (visible) => {
      void nextTick(() => {
        getThemes(({ themes, userThemes }) => {
          if (visible) {
            if (props.themeId) {
              const theme = userThemes.find(t => t.id == props.themeId)
              if (theme) {
                initColors(copyTheme(theme))
                return
              }
            }
            const theme = copyTheme(themes[0])
            theme.id = 'user_theme_' + Date.now()
            theme.name = ''
            theme.isCustom = true
            initColors(theme)
          } else {
            destroyColors()
            // 移除临时保存的背景
            if (currentBgStagingId) void discardThemeImage(currentBgStagingId).catch(_ => _)
          }
        })
      })
    })

    const selectBgImg = async() => {
      const result = await showSelectDialog({
        title: window.i18n.t('theme_edit_modal__select_bg_file'),
        properties: ['openFile'],
        filters: [
          {
            name: 'Image File',
            extensions: [
              'jpg', 'jpeg', 'jfif', 'pjpeg',
              'pjp', 'png', 'apng', 'avif', 'gif', 'svg',
              'webp', 'bmp'],
          },
        ],
      })
      if (result.canceled) return
      const path = result.filePaths[0]
      const previousStagingId = takeCurrentBgStagingId()
      if (previousStagingId) await discardThemeImage(previousStagingId)
      const staged = await stageThemeImage(path)
      currentBgStagingId = staged.stagingId
      bgImgRaw = staged.previewPath
      bgImg.value = encodePath(bgImgRaw)
      theme.config.extInfo['--background-image'] = 'none'

      createPreview()
    }
    const removeBgImg = async() => {
      if (currentBgStagingId) {
        void discardThemeImage(currentBgStagingId)
        takeCurrentBgStagingId()
      }
      bgImg.value = ''
      bgImgRaw = ''
      theme.config.extInfo['--background-image'] = 'none'
      createPreview()
    }
    // The grey that a light and a dark theme start with, as long as nobody chose another colour.
    const toMode = (color, light, dark) => {
      const [, values = ''] = /^rgba?\((.+)\)$/.exec(color) ?? []
      const [r, g, b, alpha = 1] = values.split(',').map(Number)
      const [from, to] = theme.isDark ? [light, dark] : [dark, light]
      return [r, g, b].every(value => Math.round(value) == from) ? `rgba(${to}, ${to}, ${to}, ${alpha})` : color
    }
    // Black text on a dark background could not be read, not even here: both change with the mode.
    const handleDark = (val) => {
      theme.isDark = val
      const background = toMode(theme.config.extInfo['--color-main-background'], 255, 19)
      if (background != theme.config.extInfo['--color-main-background']) {
        theme.config.extInfo['--color-main-background'] = mainBgColorOrigin = mainBgColor = background
        setMainBgColor(background)
      }
      const font = toMode(theme.config.themeColors['--color-1000'], 33, 229)
      applyPrimaryColor(theme.config.themeColors['--color-primary'], font, theme.isDark, theme.isDarkFont)
      setFontColor(font)
      nameRows()
    }
    const handleDarkFont = (val) => {
      theme.isDarkFont = val
      applyPrimaryColor(theme.config.themeColors['--color-primary'], theme.config.themeColors['--color-1000'], theme.isDark, theme.isDarkFont)
    }
    /**
     * 预览主题
     * @param {*} val 是否预览当前编辑的主题
     */
    const handlePreview = (val) => {
      if (val) {
        createPreview()
      } else {
        applyTheme(appSetting['theme.id'], appSetting['theme.lightId'], appSetting['theme.darkId'], themeInfo.dataPath)
      }
    }
    const handleCancel = () => {
      if (currentBgStagingId) void discardThemeImage(currentBgStagingId)
      handlePreview(false)
      emit('update:modelValue', false)
    }
    // Escape first closes an open colour picker, which takes this as a click beside it.
    // The close button is only pressed after such a click.
    const handleClose = () => {
      if (document.querySelector('.color-picker.visible')) document.dispatchEvent(new MouseEvent('mousedown'))
      else handleCancel()
    }
    // 保存
    const commitTheme = async() => {
      const stagingId = currentBgStagingId || undefined
      const result = await saveTheme(theme, stagingId)
      themeInfo.userThemes.splice(0, themeInfo.userThemes.length, ...result.userThemes)
      if (stagingId != null && currentBgStagingId == stagingId) currentBgStagingId = ''
      handlePreview(false)
      emit('submit')
      emit('update:modelValue', false)
    }
    // A theme needs a name to be found again.
    const takeName = () => {
      const name = themeName.value.trim().substring(0, 20)
      isNameMissing.value = !name
      if (name) theme.name = name
      else dom_name.value?.focus()
      return !!name
    }
    const handleSubmit = async() => {
      if (!takeName()) return
      // 保存新背景
      await commitTheme()
    }
    // 删除
    const handleRemove = async() => {
      const confirm = await dialog.confirm({
        message: window.i18n.t('theme_edit_modal__remove_tip'),
        cancelButtonText: window.i18n.t('btn_cancel'),
        confirmButtonText: window.i18n.t('theme_edit_modal__remove'),
      })
      if (!confirm) return
      let isRequireUpdateSetting = false
      const newSetting = {}
      if (appSetting['theme.id'] == props.themeId) {
        newSetting['theme.id'] = 'green'
        isRequireUpdateSetting = true
      }
      if (theme.isDark) {
        if (appSetting['theme.darkId'] == props.themeId) {
          newSetting['theme.darkId'] = 'black'
          isRequireUpdateSetting = true
        }
      } else {
        if (appSetting['theme.lightId'] == props.themeId) {
          newSetting['theme.lightId'] = 'green'
          isRequireUpdateSetting = true
        }
      }
      if (isRequireUpdateSetting) updateSetting(newSetting)
      await removeTheme(props.themeId)
      const index = themeInfo.userThemes.findIndex(t => t.id == theme.id)
      if (index > -1) themeInfo.userThemes.splice(index, 1)
      handlePreview(false)
      emit('submit')
      emit('update:modelValue', false)
    }
    // 另存为
    const handleSaveNew = async() => {
      if (!takeName()) return
      theme.id = 'user_theme_' + Date.now()
      // 保存新背景
      await commitTheme()
    }
    const save = async(action) => {
      try {
        await action()
      } catch (err) {
        void dialog(window.i18n.t('theme_edit_modal__save_failed', { message: err.message }))
      }
    }

    return {
      themeName,
      dom_name,
      isNameMissing,
      colorGroups,
      bgImg,
      isDark,
      handleDark,
      isDarkFont,
      handleDarkFont,
      preview,
      handlePreview,
      handleCancel,
      handleClose,
      save,
      handleSubmit,
      handleRemove,
      handleSaveNew,
      selectBgImg,
      removeBgImg,
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.head {
  display: flex;
  flex-flow: row wrap;
  gap: 16px 24px;
}

// The picture of the theme, like the sleeve of a record
.image {
  position: relative;
  flex: none;
  width: 224px;
  height: 140px;
}
.imageBtn {
  display: flex;
  flex-flow: column nowrap;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  height: 100%;
  padding: 0;
  border: none;
  border-radius: @radius-control;
  overflow: hidden;
  font-size: 13px;
  color: var(--color-font-label);
  background-color: var(--color-fill);
  box-shadow: inset 0 0 0 1px var(--color-line);
  cursor: pointer;

  &:hover {
    background-color: var(--color-fill-strong);
  }
  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }

  :global(.svg-icon) {
    width: 26px;
    height: 26px;
  }
  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
}
.image .removeImage {
  position: absolute;
  top: 6px;
  right: 6px;
  width: 30px;
  height: 30px;
  background-color: var(--color-raised-background);
  box-shadow: 0 0 0 1px var(--color-line);

  :global(.svg-icon) {
    width: 18px;
    height: 18px;
  }
}

.options {
  flex: 1 1 220px;
  min-width: 0;
  display: flex;
  flex-flow: column nowrap;
  align-items: flex-start;
  gap: 6px;
  font-size: 14px;
}
.name {
  width: 100%;
  margin-bottom: 4px;

  span {
    display: block;
    margin-bottom: 4px;
    font-size: 13px;
    color: var(--color-font-label);
  }
  input {
    box-sizing: border-box;
    width: 100%;
    height: 34px;
    padding: 0 12px;
    font-size: 14px;
  }
}
.missing {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}

.group {
  margin-top: 14px;

  h3 {
    font-size: 13px;
    font-weight: normal;
    color: var(--color-font-label);
  }
}
.colors {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
  margin: 0 -12px;
}
.color {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  min-height: 44px;
  padding: 0 12px;
  border: none;
  border-radius: @radius-control;
  font-size: 14px;
  text-align: left;
  color: var(--color-font);
  background-color: transparent;
  cursor: pointer;

  &:hover {
    background-color: var(--color-fill);
  }
  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: -2px;
  }
}
.swatch {
  flex: none;
  width: 26px;
  height: 26px;
  border-radius: 7px;
  // Squares show through a colour that is not opaque.
  background:
    linear-gradient(var(--pcr-color, transparent), var(--pcr-color, transparent)),
    repeating-conic-gradient(var(--color-line-strong) 0 25%, transparent 0 50%) 0 0 / 10px 10px;
  box-shadow: 0 0 0 1px var(--color-line-strong);
}
.round {
  border-radius: 50%;
}
.label {
  min-width: 0;
  line-height: 1.3;
}
.tag {
  margin-left: -4px;
  color: var(--pcr-color);
}

.remove {
  margin-right: auto;
}
</style>
