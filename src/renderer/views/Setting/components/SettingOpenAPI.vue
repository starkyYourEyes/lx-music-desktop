<template lang="pug">
SettingGroup(:title="$t('setting__open_api')" title-id="open_api")
  SettingRow(:label="$t('setting__open_api_enable')" label-for="setting_open_api_enable")
    template(#control)
      SettingSwitch(id="setting_open_api_enable" :model-value="appSetting['openAPI.enable']" @update:model-value="updateSetting({ 'openAPI.enable': $event })")
  SettingRow(:label="$t('setting__open_api_bind_lan')" :description="$t('setting__open_api_bind_lan_tip')" label-for="setting_open_api_bind_lan")
    template(#control)
      SettingSwitch(id="setting_open_api_bind_lan" :model-value="appSetting['openAPI.bindLan']" @update:model-value="updateSetting({ 'openAPI.bindLan': $event })")
  SettingRow(:label="$t('setting__open_api_address')" :description="openAPI.message || undefined")
    template(#control)
      span.select {{ openAPI.address }}
  SettingRow(:label="$t('setting__open_api_port')" label-id="open_api_port")
    template(#control)
      base-input(:class="$style.portInput" aria-labelledby="open_api_port" :model-value="appSetting['openAPI.port']" type="number" :placeholder="$t('setting__open_api_port_tip')" @update:model-value="setPort")
  .setting-block
    .p
      | {{ $t('setting__open_api_tip') }}
      strong.hover.underline(:aria-label="projectIdentity.repositoryUrl + '#readme'" @click="openUrl(projectIdentity.repositoryUrl + '#readme')") {{ $t('setting__open_api_tip_link') }}
</template>

<script>
// import { computed } from '@common/utils/vueTools'
import { openAPI } from '@renderer/store'
import { openUrl } from '@common/utils/electron'
import { appSetting, updateSetting } from '@renderer/store/setting'
import { debounce } from '@common/utils'
import { PROJECT_IDENTITY } from '@common/projectIdentity'
import SettingGroup from './common/SettingGroup.vue'
import SettingRow from './common/SettingRow.vue'
import SettingSwitch from './common/SettingSwitch.vue'

export default {
  name: 'SettingOpenAPI',
  components: {
    SettingGroup,
    SettingRow,
    SettingSwitch,
  },
  setup() {
    const setPort = debounce(port => {
      updateSetting({ 'openAPI.port': port.trim() })
    }, 500)

    return {
      appSetting,
      updateSetting,
      openAPI,
      openUrl,
      setPort,
      projectIdentity: PROJECT_IDENTITY,
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';
.portInput[disabled], .hostInput[disabled] {
  opacity: .8 !important;
}
</style>
