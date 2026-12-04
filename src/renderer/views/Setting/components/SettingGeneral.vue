<template lang="pug">
dt#general {{ $t('setting__general') }}
SettingGroup
  SettingRow(:label="$t('setting__basic_lang')" label-id="basic_lang")
    template(#control)
      SettingSegmented(
        name="setting_lang" aria-labelledby="basic_lang" :options="langOptions"
        :model-value="appSetting['common.langId']" @update:model-value="updateSetting({'common.langId': $event})")

SettingGroup(:title="$t('setting__general_startup')" title-id="general_startup")
  SettingRow(:label="$t('setting__basic_start_in_fullscreen')" label-for="setting_start_in_fullscreen")
    template(#control)
      SettingSwitch(id="setting_start_in_fullscreen" :model-value="appSetting['common.startInFullscreen']" @update:model-value="updateSetting({'common.startInFullscreen': $event})")
  SettingRow(:label="$t('setting__basic_to_tray')" label-for="setting_to_tray")
    template(#control)
      SettingSwitch(id="setting_to_tray" :model-value="appSetting['tray.enable']" @update:model-value="updateSetting({'tray.enable': $event})")

SettingGroup
  SettingRow(:label="$t('setting__other_tray_theme')" label-id="other_tray_theme")
    template(#control)
      SettingSegmented(
        name="setting_tray_theme" aria-labelledby="other_tray_theme" :options="trayThemeOptions"
        :model-value="appSetting['tray.themeId']" @update:model-value="updateSetting({'tray.themeId': $event})")

SettingGroup(:title="$t('setting__general_system_integration')" title-id="general_system_integration")
  SettingRow(:label="$t('setting__play_power_save_blocker')" label-for="setting_player_power_save_blocker")
    template(#control)
      SettingSwitch(id="setting_player_power_save_blocker" :model-value="appSetting['player.powerSaveBlocker']" @update:model-value="handleUpdatePowerSaveBlocker")
  SettingRow(:label="$t('setting__play_task_bar')" label-for="setting_player_showTaskProgess")
    template(#control)
      SettingSwitch(id="setting_player_showTaskProgess" :model-value="appSetting['player.isShowTaskProgess']" @update:model-value="updateSetting({'player.isShowTaskProgess': $event})")
  SettingRow(v-if="isMac" :label="$t('setting__play_statusbar_lyric')" :description="$t('setting__play_statusbar_lyric_tip')" label-for="setting_player_showStatusBarLyric")
    template(#control)
      SettingSwitch(id="setting_player_showStatusBarLyric" :model-value="appSetting['player.isShowStatusBarLyric']" @update:model-value="updateSetting({'player.isShowStatusBarLyric': $event})")
</template>

<script>
import { computed } from '@common/utils/vueTools'
import { langList } from '@root/lang'
import { useI18n } from '@renderer/plugins/i18n'
import { appSetting, updateSetting } from '@renderer/store/setting'
import { setPowerSaveBlocker } from '@renderer/core/player/utils'
import { isPlay } from '@renderer/store/player/state'
import { isMac } from '@common/utils'
import { TRAY_AUTO_ID } from '@common/constants'
import SettingGroup from './common/SettingGroup.vue'
import SettingRow from './common/SettingRow.vue'
import SettingSwitch from './common/SettingSwitch.vue'
import SettingSegmented from './common/SettingSegmented.vue'

export default {
  name: 'SettingGeneral',
  components: { SettingGroup, SettingRow, SettingSwitch, SettingSegmented },
  setup() {
    const t = useI18n()

    const trayThemeList = computed(() => {
      return [
        { id: 0, name: 'native', label: t('setting__other_tray_theme_native') },
        { id: 2, name: 'black', label: t('setting__other_tray_theme_black') },
        { id: 1, name: 'origin', label: t('setting__other_tray_theme_origin') },
        { id: TRAY_AUTO_ID, name: 'auto', label: t('setting__other_tray_theme_auto') },
      ]
    })

    const langOptions = computed(() => langList.map(item => ({ value: item.locale, label: item.name, id: `setting_lang_${item.locale}` })))
    const trayThemeOptions = computed(() => trayThemeList.value.map(item => ({ value: item.id, label: item.label, id: 'setting_tray_theme_' + item.id })))

    const handleUpdatePowerSaveBlocker = (enabled) => {
      if (enabled) {
        if (isPlay.value) setPowerSaveBlocker(true, true)
      } else {
        setPowerSaveBlocker(false, true)
      }
      updateSetting({ 'player.powerSaveBlocker': enabled })
    }

    return {
      appSetting,
      updateSetting,
      langOptions,
      trayThemeOptions,
      handleUpdatePowerSaveBlocker,
      isMac,
    }
  },
}
</script>
