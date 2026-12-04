<template lang="pug">
dt#source {{ $t('setting__source') }}

SettingGroup(:title="$t('setting__basic_source')" title-id="basic_source_user_api")
  .setting-block
    .p.gap-top
      base-btn.btn(min @click="isShowUserApiModal = true") {{ $t('setting__basic_source_user_api_btn') }}
    .p.gap-top(:class="$style.userApiSync")
      base-btn.btn(min :disabled="isUserApiSyncing" @click="handleUserApiSync('user_api_pull', 'merge')") {{ $t('user_api_sync__pull_merge') }}
      base-btn.btn(min :disabled="isUserApiSyncing" @click="handleUserApiSync('user_api_pull', 'overwrite')") {{ $t('user_api_sync__pull_overwrite') }}
      base-btn.btn(min :disabled="isUserApiSyncing" @click="handleUserApiSync('user_api_push', 'merge')") {{ $t('user_api_sync__push_merge') }}
      base-btn.btn(min :disabled="isUserApiSyncing" @click="handleUserApiSync('user_api_push', 'overwrite')") {{ $t('user_api_sync__push_overwrite') }}
      span(v-if="userApiSyncStatus" :class="$style.syncStatus") {{ userApiSyncStatus }}

SettingGroup(:title="$t('setting__basic_source_primary')" title-id="basic_source")
  .setting-block
    .gap-top(v-for="item in apiSources" :key="item.id")
      base-checkbox(
        :id="`setting_api_source_${item.id}`" name="setting_api_source"
        need :model-value="appSetting['common.apiSource']" :disabled="item.disabled" :value="item.id" :aria-label="item.label" @update:model-value="setApiSource($event)")
        span(:class="$style.sourceLabel")
          | {{ item.name }}
          span(v-if="item.desc" :class="$style.desc") {{ item.desc }}
          span(v-if="item.statusLabel" :class="$style.status") {{ item.statusLabel }}

SettingGroup(:title="$t('setting__basic_source_fallback')" title-id="basic_source_fallback")
  .setting-block
    ApiFallbackSources(
      :sources="apiSources"
      :primary-id="appSetting['common.apiSource']"
      :fallback-ids="appSetting['common.apiFallbackSources']"
      @update:fallback-ids="updateSetting({ 'common.apiFallbackSources': $event })"
    )

SettingGroup(:title="$t('setting__source_platform')" title-id="basic_source_platform")
  .setting-block
    p(:class="$style.platformHint") {{ $t('setting__source_platform_tip') }}
    div(:class="$style.platformList")
      div(v-for="platform in playbackPlatforms" :key="platform" :class="$style.platformRow")
        label(:for="`setting_api_source_platform_${platform}`") {{ sourceNames[platform] }}
        select(
          :id="`setting_api_source_platform_${platform}`"
          :value="appSetting['common.apiSourceByPlatform'][platform] || ''"
          @change="setPlatformSource(platform, $event.target.value)")
          option(value="") {{ $t('setting__source_platform_default') }}
          option(v-for="item in platformOptions(platform)" :key="item.id" :value="item.id") {{ item.label }}
user-api-modal(v-model="isShowUserApiModal")
</template>

<script>
import { computed, ref } from '@common/utils/vueTools'
import { sourceNames, userApi } from '@renderer/store'
import { PLAYBACK_PLATFORMS } from '@common/utils/playbackSourceSetting'
import { useI18n } from '@renderer/plugins/i18n'
import { getUserApiList, sendSyncAction } from '@renderer/utils/ipc'
import apiSourceInfo from '@renderer/utils/musicSdk/api-source-info'
import { dialog } from '@renderer/plugins/Dialog'
import { appSetting, updateSetting, setApiSource } from '@renderer/store/setting'
import UserApiModal from './UserApiModal.vue'
import ApiFallbackSources from './ApiFallbackSources.vue'
import SettingGroup from './common/SettingGroup.vue'

export default {
  name: 'SettingSource',
  components: {
    UserApiModal,
    ApiFallbackSources,
    SettingGroup,
  },
  setup() {
    const t = useI18n()

    const isShowUserApiModal = ref(false)
    const isUserApiSyncing = ref(false)
    const userApiSyncStatus = ref('')
    const formatUserApiMeta = meta => {
      return t('user_api_sync__meta', {
        count: meta.count,
        date: new Date(meta.updatedAt).toLocaleString(),
      })
    }
    const refreshUserApiList = async() => {
      userApi.list.splice(0, userApi.list.length, ...await getUserApiList())
    }
    const handleUserApiSync = async(action, mode) => {
      if (isUserApiSyncing.value) return
      if (mode == 'overwrite') {
        const confirm = await dialog.confirm({
          message: action == 'user_api_pull'
            ? t('user_api_sync__confirm_pull_overwrite')
            : t('user_api_sync__confirm_push_overwrite'),
          cancelButtonText: t('cancel_button_text'),
          confirmButtonText: t('confirm_button_text'),
        })
        if (!confirm) return
      }

      isUserApiSyncing.value = true
      userApiSyncStatus.value = t('user_api_sync__syncing')
      try {
        const meta = await sendSyncAction({ action, data: { mode } })
        if (action == 'user_api_pull') await refreshUserApiList()
        userApiSyncStatus.value = t('user_api_sync__complete', { meta: formatUserApiMeta(meta) })
      } catch (err) {
        const message = err?.message ?? String(err)
        userApiSyncStatus.value = t('user_api_sync__failed', {
          message: message.includes('user_api_push_not_allowed') ? t('user_api_sync__push_not_allowed') : message,
        })
        void dialog({
          message: userApiSyncStatus.value,
          confirmButtonText: t('alert_button_text'),
        })
      } finally {
        isUserApiSyncing.value = false
      }
    }
    const getApiStatus = () => {
      let status
      if (userApi.status) status = t('setting__basic_source_status_success')
      else if (userApi.message == 'initing') status = t('setting__basic_source_status_initing')
      else status = `${t('setting__basic_source_status_failed')}`

      return status
    }
    const apiSources = computed(() => {
      return [
        ...apiSourceInfo.map(api => ({
          id: api.id,
          name: api.name,
          label: api.name,
          disabled: api.disabled,
          desc: api.descriptionKey ? t(api.descriptionKey) : '',
        })),
        ...userApi.list.map(api => ({
          id: api.id,
          name: api.name,
          label: `${api.name}${api.id == appSetting['common.apiSource'] ? `[${getApiStatus()}]` : ''}`,
          desc: [/^\d/.test(api.version) ? `v${api.version}` : api.version].filter(Boolean).join(', '),
          statusLabel: api.id == appSetting['common.apiSource'] ? `[${getApiStatus()}]` : '',
          status: api.status,
          message: api.message,
          disabled: false,
        })),
      ]
    })

    const platformOptions = platform => apiSources.value.filter(api => {
      if (api.disabled) return false
      // Keep a saved choice visible even if its script stops supporting the platform.
      if (appSetting['common.apiSourceByPlatform'][platform] == api.id) return true
      const builtin = apiSourceInfo.find(item => item.id == api.id)
      if (builtin) return builtin.supportQualitys[platform]?.length > 0
      const capabilities = userApi.capabilities[api.id]
      if (!capabilities) return true
      const info = capabilities.sources[platform]
      return info?.actions.includes('musicUrl') && info.qualitys.length > 0
    })
    const setPlatformSource = (platform, apiId) => {
      const sources = { ...appSetting['common.apiSourceByPlatform'] }
      if (apiId) sources[platform] = apiId
      else Reflect.deleteProperty(sources, platform)
      updateSetting({ 'common.apiSourceByPlatform': sources })
    }

    return {
      sourceNames,
      playbackPlatforms: PLAYBACK_PLATFORMS,
      platformOptions,
      setPlatformSource,
      appSetting,
      updateSetting,
      setApiSource,
      apiSources,
      isShowUserApiModal,
      isUserApiSyncing,
      userApiSyncStatus,
      handleUserApiSync,
    }
  },
}
</script>

<style lang="less" module>
.platformHint {
  color: var(--color-500);
  line-height: 1.5;
  margin-bottom: 12px;
}

.platformList {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-width: 520px;
}

.platformRow {
  display: flex;
  align-items: center;
  gap: 12px;

  label {
    flex: 0 0 90px;
  }

  select {
    flex: 1;
    min-width: 0;
    height: 32px;
    padding: 0 8px;
    border: 1px solid var(--color-300);
    border-radius: 3px;
    background: var(--color-button-background);
    color: var(--color-font);
    font: inherit;

    &:focus-visible {
      outline: 2px solid var(--color-primary);
      outline-offset: 2px;
    }
  }
}

.sourceLabel {
  flex: auto;
  margin-left: 5px;
  line-height: 1.5;
  cursor: pointer;

  .desc {
    color: var(--color-500);
    font-size: 12px;
    margin-left: 5px;
  }

  .status {
    margin-left: 5px;
  }
}

.userApiSync {
  display: flex;
  flex-flow: row wrap;
  align-items: center;
  gap: 8px;
}

.syncStatus {
  color: var(--color-500);
  font-size: 12px;
  line-height: 1.4;
}
</style>
