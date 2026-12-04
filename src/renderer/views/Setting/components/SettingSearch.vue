<template lang="pug">
SettingGroup(:title="$t('setting__search')" title-id="search")
  SettingRow(:label="$t('setting__search_hot')" label-for="setting_search_showHot_enable")
    template(#control)
      SettingSwitch(id="setting_search_showHot_enable" :model-value="appSetting['search.isShowHotSearch']" @update:model-value="updateSetting({'search.isShowHotSearch': $event})")
  SettingRow(:label="$t('setting__search_history')" label-for="setting_search_showHistory_enable")
    template(#control)
      SettingSwitch(id="setting_search_showHistory_enable" :model-value="appSetting['search.isShowHistorySearch']" @update:model-value="updateSetting({'search.isShowHistorySearch': $event})")
  SettingRow(:label="$t('setting__search_focus_search_box')" label-for="setting_search_focusSearchBox_enable")
    template(#control)
      SettingSwitch(id="setting_search_focusSearchBox_enable" :model-value="appSetting['search.isFocusSearchBox']" @update:model-value="updateSetting({'search.isFocusSearchBox': $event})")
</template>

<script>
import { appSetting, updateSetting } from '@renderer/store/setting'
import SettingGroup from './common/SettingGroup.vue'
import SettingRow from './common/SettingRow.vue'
import SettingSwitch from './common/SettingSwitch.vue'

export default {
  name: 'SettingSearch',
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
