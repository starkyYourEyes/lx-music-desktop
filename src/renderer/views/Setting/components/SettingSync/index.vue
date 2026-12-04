<template lang="pug">
dt#sync
  | {{ $t('setting__sync') }}
  button(class="help-btn" :aria-label="$t('setting__sync_tip')" @click="openUrl(projectIdentity.repositoryUrl + '#readme')")
    svg-icon(name="help-circle-outline")
SettingGroup
  SettingRow(:label="$t('setting__sync_enable')" label-for="setting_sync_enable")
    template(#control)
      SettingSwitch(id="setting_sync_enable" :model-value="appSetting['sync.enable']" @update:model-value="updateSetting({ 'sync.enable': $event })")
SettingGroup
  SettingRow(:label="$t('setting__sync_mode')" label-id="sync_mode")
    template(#control)
      SettingSegmented(
        name="setting_sync_mode" aria-labelledby="sync_mode" :disabled="sync.enable" :options="syncModeOptions"
        :model-value="appSetting['sync.mode']" @update:model-value="updateSetting({ 'sync.mode': $event })")

SyncClient(v-if="sync.mode == 'client'")
SyncServer(v-else)

</template>

<script>
import { sync } from '@renderer/store'
import { openUrl } from '@common/utils/electron'
import { appSetting, updateSetting } from '@renderer/store/setting'
import { PROJECT_IDENTITY } from '@common/projectIdentity'
import SyncServer from './SyncServer.vue'
import SyncClient from './SyncClient.vue'
import SettingGroup from '../common/SettingGroup.vue'
import SettingRow from '../common/SettingRow.vue'
import SettingSwitch from '../common/SettingSwitch.vue'
import SettingSegmented from '../common/SettingSegmented.vue'
import { computed } from '@common/utils/vueTools'
import { useI18n } from '@renderer/plugins/i18n'

export default {
  name: 'SettingSync',
  components: {
    SyncServer,
    SyncClient,
    SettingGroup,
    SettingRow,
    SettingSwitch,
    SettingSegmented,
  },
  setup() {
    const t = useI18n()
    const syncModeOptions = computed(() => [
      { id: 'setting_sync_mode_server', value: 'server', label: t('setting__sync_mode_server') },
      { id: 'setting_sync_mode_client', value: 'client', label: t('setting__sync_mode_client') },
    ])

    return {
      appSetting,
      updateSetting,
      sync,
      syncModeOptions,
      openUrl,
      projectIdentity: PROJECT_IDENTITY,
    }
  },
}
</script>
