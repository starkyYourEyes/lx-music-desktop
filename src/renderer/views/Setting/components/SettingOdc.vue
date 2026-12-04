<template lang="pug">
SettingGroup(:title="$t('setting__odc')" title-id="odc")
  SettingRow(:label="$t('setting__odc_clear_search_input')" label-for="setting_odc_isAutoClearSearchInput")
    template(#control)
      SettingSwitch(id="setting_odc_isAutoClearSearchInput" :model-value="appSetting['odc.isAutoClearSearchInput']" @update:model-value="updateSetting({'odc.isAutoClearSearchInput': $event})")
  SettingRow(:label="$t('setting__odc_clear_search_list')" label-for="setting_odc_isAutoClearSearchList")
    template(#control)
      SettingSwitch(id="setting_odc_isAutoClearSearchList" :model-value="appSetting['odc.isAutoClearSearchList']" @update:model-value="updateSetting({'odc.isAutoClearSearchList': $event})")
</template>

<script>
import { appSetting, updateSetting } from '@renderer/store/setting'
import SettingGroup from './common/SettingGroup.vue'
import SettingRow from './common/SettingRow.vue'
import SettingSwitch from './common/SettingSwitch.vue'

export default {
  name: 'SettingOdc',
  components: {
    SettingGroup,
    SettingRow,
    SettingSwitch,
  },
  setup() {
    return {
      appSetting,
      updateSetting,
    }
  },
}
</script>
