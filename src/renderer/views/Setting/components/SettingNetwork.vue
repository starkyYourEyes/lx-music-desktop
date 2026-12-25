<template lang="pug">
dt#network {{ $t('setting__network_and_open_api') }}
SettingGroup(:title="$t('setting__network_proxy_title')" title-id="network_proxy_title")
  SettingRow(:label="$t('setting__is_enable')" :description="$t('setting__network_proxy_tip')" label-for="setting_network_proxy_enable")
    template(#control)
      SettingSwitch(id="setting_network_proxy_enable" :model-value="appSetting['network.proxy.enable']" @update:model-value="updateSetting({'network.proxy.enable': $event})")
  SettingRow(:label="$t('setting__network_proxy_host')" label-id="network_proxy_host")
    template(#control)
      base-input.setting-field(aria-labelledby="network_proxy_host" :model-value="appSetting['network.proxy.host']" :placeholder="proxy.envProxy ? proxy.envProxy.host : $t('setting__network_proxy_host')" @update:model-value="setHost")
  SettingRow(:label="$t('setting__network_proxy_port')" label-id="network_proxy_port")
    template(#control)
      base-input.setting-field(aria-labelledby="network_proxy_port" :model-value="appSetting['network.proxy.port']" :placeholder="proxy.envProxy ? proxy.envProxy.port : $t('setting__network_proxy_port')" @update:model-value="setPort")
SettingOpenAPI
</template>

<script>
import { onBeforeUnmount } from '@common/utils/vueTools'
import { proxy } from '@renderer/store'
import { debounce } from '@common/utils'

import { appSetting, updateSetting } from '@renderer/store/setting'
import SettingOpenAPI from './SettingOpenAPI.vue'
import SettingGroup from './common/SettingGroup.vue'
import SettingRow from './common/SettingRow.vue'
import SettingSwitch from './common/SettingSwitch.vue'

export default {
  name: 'SettingNetwork',
  components: {
    SettingOpenAPI,
    SettingGroup,
    SettingRow,
    SettingSwitch,
  },
  setup() {
    const setHost = debounce(host => {
      updateSetting({ 'network.proxy.host': host.trim() })
    }, 500)
    const setPort = debounce(port => {
      updateSetting({ 'network.proxy.port': port.trim() })
    }, 500)

    onBeforeUnmount(() => {
      if (appSetting['network.proxy.enable'] && !appSetting['network.proxy.host']) proxy.enable = false
    })

    return {
      appSetting,
      updateSetting,
      setHost,
      setPort,
      proxy,
    }
  },
}
</script>
