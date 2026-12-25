<template>
  <material-modal :show="modelValue" :title="$t('theme_selector_modal__title')" width="37rem" bg-close teleport="#view" @close="$emit('update:modelValue', false)">
    <main class="modal-body scroll" :class="$style.main">
      <p class="tip">{{ $t('theme_selector_modal__title_tip') }}</p>
      <section>
        <h3>{{ $t('theme_selector_modal__light_title') }}</h3>
        <ul :class="$style.themes">
          <ThemeOption
            v-for="theme in themeInfo.themeLights" :key="theme.id" :style="theme.styles"
            :name="theme.name" :active="appSetting['theme.lightId'] == theme.id" @select="setLightId(theme.id)"
          />
        </ul>
      </section>
      <section>
        <h3>{{ $t('theme_selector_modal__dark_title') }}</h3>
        <ul :class="$style.themes">
          <ThemeOption
            v-for="theme in themeInfo.themeDarks" :key="theme.id" :style="theme.styles"
            :name="theme.name" :active="appSetting['theme.darkId'] == theme.id" @select="setDarkId(theme.id)"
          />
        </ul>
      </section>
    </main>
  </material-modal>
</template>

<script>
import { shallowReactive, watch } from '@common/utils/vueTools'
import { appSetting, updateSetting } from '@renderer/store/setting'
import { applyTheme, getThemes, buildBgUrl } from '@renderer/store/utils'
import ThemeOption from './ThemeOption.vue'

export default {
  name: 'ThemeSelectorModal',
  components: {
    ThemeOption,
  },
  props: {
    modelValue: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['update:modelValue'],
  setup(props) {
    const themeInfo = shallowReactive({
      themeLights: [],
      themeDarks: [],
    })
    let dataPath = ''

    const toOption = theme => {
      const image = theme.config.extInfo['--background-image']
      return {
        id: theme.id,
        name: theme.isCustom ? theme.name : window.i18n.t('theme_' + theme.id),
        styles: {
          '--color-primary-theme': theme.config.themeColors['--color-theme'],
          '--background-image-theme': theme.isCustom && image != 'none' ? buildBgUrl(image, dataPath) : image,
        },
      }
    }

    watch(() => props.modelValue, (val) => {
      if (!val) return
      getThemes((info) => {
        dataPath = info.dataPath
        const themes = [...info.themes, ...info.userThemes]
        themeInfo.themeLights = themes.filter(theme => !theme.isDark).map(toOption)
        themeInfo.themeDarks = themes.filter(theme => theme.isDark).map(toOption)
      })
    })

    const setLightId = (id) => {
      if (appSetting['theme.lightId'] == id) return
      updateSetting({ 'theme.lightId': id })
      if (appSetting['theme.id'] == 'auto') applyTheme('auto', id, appSetting['theme.darkId'], dataPath)
    }
    const setDarkId = (id) => {
      if (appSetting['theme.darkId'] == id) return
      updateSetting({ 'theme.darkId': id })
      if (appSetting['theme.id'] == 'auto') applyTheme('auto', appSetting['theme.lightId'], id, dataPath)
    }
    return {
      appSetting,
      themeInfo,
      setLightId,
      setDarkId,
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.main {
  font-size: 14px;

  h3 {
    margin: 18px 0 10px;
    font-size: 14px;
    font-weight: 600;
  }
}

.themes {
  display: flex;
  flex-flow: row wrap;
  gap: 16px 14px;
  padding: 4px; // room for the ring around the chosen one
  margin: 0 -4px;
}
</style>
