<template lang="pug">
SettingGroup(:title="$t('setting__sync_server_mode')")
  SettingRow(:label="$t('setting__sync_server_auth_code')" :description="sync.server.status.message || undefined")
    template(#control)
      span.select(:class="$style.code") {{ sync.server.status.code || $t('setting__shown_when_on') }}
      base-btn(min :disabled="!sync.server.status.status" @click="refreshSyncCode") {{ $t('setting__sync_server_refresh_code') }}
  SettingRow(:label="$t('setting__sync_server_address')" :description="$t('setting__sync_server_address_tip')")
    template(#control)
      span.select {{ sync.server.status.address.join(', ') || $t('setting__shown_when_on') }}
  SettingRow(:label="$t('setting__sync_server_port')" label-id="sync_server_port")
    template(#control)
      base-input.setting-field(aria-labelledby="sync_server_port" :model-value="appSetting['sync.server.port']" :disabled="sync.enable" type="number" :placeholder="$t('setting__sync_server_port_tip')" @update:model-value="setSyncServerPort")
  SettingRow(:label="$t('setting__sync_server_device')" :description="syncDevices || $t('setting__sync_server_device_none')")
    template(#control)
      base-btn(min @click="isShowDeviceListModal = true") {{ $t('setting__sync_server_show_device_list') }}
  ServerDeviceListModal(v-model="isShowDeviceListModal")
</template>

<script>
import { computed, ref } from '@common/utils/vueTools'
import { sync } from '@renderer/store'
import { sendSyncAction } from '@renderer/utils/ipc'
import { appSetting, updateSetting } from '@renderer/store/setting'
import { debounce } from '@common/utils/common'
import ServerDeviceListModal from './ServerDeviceListModal.vue'
import SettingGroup from '../common/SettingGroup.vue'
import SettingRow from '../common/SettingRow.vue'

export default {
  name: 'SettingSyncServer',
  components: {
    ServerDeviceListModal,
    SettingGroup,
    SettingRow,
  },
  setup() {
    const isShowDeviceListModal = ref(false)

    const syncDevices = computed(() => {
      return sync.server.status.devices.length
        ? sync.server.status.devices.map(d => `${d.deviceName} (${d.clientId.substring(0, 5)})`).join(', ')
        : ''
    })

    const refreshSyncCode = () => {
      void sendSyncAction({ action: 'generate_code' })
    }

    const setSyncServerPort = debounce(port => {
      updateSetting({ 'sync.server.port': port.trim() })
    }, 500)

    return {
      appSetting,
      sync,
      setSyncServerPort,
      syncDevices,
      refreshSyncCode,
      isShowDeviceListModal,
    }
  },
}
</script>

<style lang="less" module>
.code {
  font-variant-numeric: tabular-nums;
}
</style>
