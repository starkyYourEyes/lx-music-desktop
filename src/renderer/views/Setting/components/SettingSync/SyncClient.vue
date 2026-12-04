<template lang="pug">
SettingGroup(:title="$t('setting__sync_client_mode')")
  .setting-block
    .p.small {{ $t('setting__sync_client_status', { status: clientStatus }) }}
    .p.small {{ $t('setting__sync_client_address', { address: sync.client.status.address.join(', ') || '' }) }}
  SettingRow(:label="$t('setting__sync_client_host')" label-id="sync_client_host")
    template(#control)
      base-input(:class="$style.hostInput" aria-labelledby="sync_client_host" :model-value="appSetting['sync.client.host']" :disabled="sync.enable" :placeholder="$t('setting__sync_client_host_tip')" @update:model-value="setSyncClientHost")
</template>

<script>
import { computed } from '@common/utils/vueTools'
import { sync } from '@renderer/store'
import { useI18n } from '@renderer/plugins/i18n'
import { appSetting, updateSetting } from '@renderer/store/setting'
import { debounce } from '@common/utils/common'
import { getSyncClientStatusText } from './clientStatus'
import SettingGroup from '../common/SettingGroup.vue'
import SettingRow from '../common/SettingRow.vue'

export default {
  name: 'SettingSyncClient',
  components: {
    SettingGroup,
    SettingRow,
  },
  setup() {
    const t = useI18n()

    const clientStatus = computed(() => getSyncClientStatusText(sync.client.status, t))

    const setSyncClientHost = debounce(host => {
      updateSetting({ 'sync.client.host': host.trim() })
    }, 500)


    return {
      appSetting,
      sync,
      setSyncClientHost,
      clientStatus,
    }
  },
}
</script>

<style lang="less" module>
.hostInput[disabled] {
  opacity: .8 !important;
}

.hostInput {
  min-width: 380px;
}
</style>
