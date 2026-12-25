<template lang="pug">
SettingGroup(:title="$t('setting__sync_client_mode')")
  SettingRow(:label="$t('setting__sync_client_status')")
    template(#control)
      span {{ clientStatus }}
  SettingRow(:label="$t('setting__sync_client_address')")
    template(#control)
      span.select {{ sync.client.status.address.join(', ') || $t('setting__shown_when_on') }}
  SettingRow(:label="$t('setting__sync_client_host')" label-id="sync_client_host")
    template(#control)
      base-input.setting-field(aria-labelledby="sync_client_host" :model-value="appSetting['sync.client.host']" :disabled="sync.enable" :placeholder="$t('setting__sync_client_host_tip')" @update:model-value="setSyncClientHost")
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
