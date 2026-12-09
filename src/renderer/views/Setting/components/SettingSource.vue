<template lang="pug">
dt#source {{ $t('setting__source') }}

SettingGroup(:title="$t('setting__basic_source')" title-id="basic_source_user_api")
  .setting-block
    h4(:class="$style.subTitle")
      | {{ $t('setting__basic_source_user_api_local') }}
      span(:class="$style.help" tabindex="0" role="note" :aria-label="$t('setting__basic_source_user_api_local_tip')") ?
    .p
      base-btn.btn(min @click="isShowUserApiModal = true") {{ $t('setting__basic_source_user_api_btn') }}
    h4(:class="$style.subTitle")
      | {{ $t('setting__basic_source_user_api_sync') }}
      span(:class="$style.help" tabindex="0" role="note" :aria-label="$t('setting__basic_source_user_api_sync_tip')") ?
    .p(:class="$style.userApiSync")
      base-btn.btn(min :disabled="isUserApiSyncing" @click="handleUserApiSync('user_api_pull', 'merge')") {{ $t('user_api_sync__pull_merge') }}
      base-btn.btn(min :disabled="isUserApiSyncing" @click="handleUserApiSync('user_api_pull', 'overwrite')") {{ $t('user_api_sync__pull_overwrite') }}
      base-btn.btn(min :disabled="isUserApiSyncing" @click="handleUserApiSync('user_api_push', 'merge')") {{ $t('user_api_sync__push_merge') }}
      base-btn.btn(min :disabled="isUserApiSyncing" @click="handleUserApiSync('user_api_push', 'overwrite')") {{ $t('user_api_sync__push_overwrite') }}
      span(v-if="userApiSyncStatus" :class="$style.syncStatus") {{ userApiSyncStatus }}

SettingGroup(:title="$t('setting__basic_source_primary')" title-id="basic_source")
  .setting-block
    div.gap-top(:class="$style.sourceGroups" role="group" :aria-label="$t('setting__basic_source_primary')")
      base-btn(
        v-for="group in sourceGroups" :key="group.id"
        min :outline="group.id != activeSourceGroup" :aria-pressed="group.id == activeSourceGroup"
        @click="selectSourceGroup(group.id)") {{ group.label }}
    p.gap-top(v-if="!visibleApiSources.length" :class="$style.platformHint") {{ $t('setting__basic_source_group_empty') }}
    template(v-for="section in visibleSourceSections" :key="section.key")
      button.gap-top(
        v-if="section.name" type="button" :class="$style.subGroupHeader"
        :aria-expanded="!collapsedSourceSections.has(section.key)" @click="toggleSourceSection(section.key)")
        svg(:class="[$style.subGroupIcon, { [$style.collapsed]: collapsedSourceSections.has(section.key) }]" version="1.1" xmlns="http://www.w3.org/2000/svg" xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1024 1024")
          use(xlink:href="#icon-down")
        span(:class="$style.subGroupName") {{ section.current ? `${section.name} ✓` : section.name }}
        span(:class="$style.subGroupCount") {{ section.items.length }}
      template(v-if="!section.name || !collapsedSourceSections.has(section.key)")
        .gap-top(v-for="item in section.items" :key="item.id" :class="{ [$style.subGroupItem]: section.name }")
          base-checkbox(
            :id="`setting_api_source_${item.id}`" name="setting_api_source"
            need :model-value="appSetting['common.apiSource']" :disabled="item.disabled" :value="item.id" :aria-label="item.label" @update:model-value="setApiSource($event)")
            span(:class="$style.sourceLabel")
              | {{ item.shortName }}
              span(v-if="item.desc" :class="$style.desc") {{ item.desc }}
              span(v-if="item.statusLabel" :class="$style.status") {{ item.statusLabel }}

SettingGroup(:title="$t('setting__basic_source_fallback')" title-id="basic_source_fallback")
  .setting-block
    ApiFallbackSources(
      :sources="apiSources"
      :source-groups="sourceGroups"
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
import { computed, ref, watch } from '@common/utils/vueTools'
import { GITHUB_USER_API_REPOS, formatGitHubUserApiName, formatUserApiName, getGitHubUserApiRepo } from '@common/utils/githubUserApi'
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
import { splitSourceSections } from './sourceSections'

const OTHER_SOURCE_GROUP = 'other'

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
          message: message.includes('user_api_push_not_allowed')
            ? t('user_api_sync__push_not_allowed')
            : message.includes('user_api_pull_not_allowed') ? t('user_api_sync__pull_not_allowed') : message,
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
          shortName: api.name,
          group: OTHER_SOURCE_GROUP,
          subGroup: '',
          label: api.name,
          disabled: api.disabled,
          desc: api.descriptionKey ? t(api.descriptionKey) : '',
        })),
        ...userApi.list.map(api => {
          const displayName = formatGitHubUserApiName(api.name, api.remote)
          const repo = getGitHubUserApiRepo(api.remote?.repository)
          return {
            id: api.id,
            name: displayName,
            shortName: formatUserApiName(api.name),
            group: repo?.key ?? OTHER_SOURCE_GROUP,
            // Folders inside a versioned repository, such as 一般 and 优质. In a 'latest' repository
            // every folder is a single source, so the list stays flat there.
            subGroup: repo && repo.layout != 'latest' ? api.remote.group ?? '' : '',
            label: `${displayName}${api.id == appSetting['common.apiSource'] ? `[${getApiStatus()}]` : ''}`,
            desc: [/^\d/.test(api.version) ? `v${api.version}` : api.version].filter(Boolean).join(', '),
            statusLabel: api.id == appSetting['common.apiSource'] ? `[${getApiStatus()}]` : '',
            status: api.status,
            message: api.message,
            disabled: false,
          }
        }),
      ]
    })

    // Group buttons above the primary list. The fallback and platform pickers keep the full,
    // suffixed list, so only the primary list is filtered.
    const currentSourceGroup = computed(() => {
      return apiSources.value.find(api => api.id == appSetting['common.apiSource'])?.group ?? OTHER_SOURCE_GROUP
    })
    // Follows the current source only while the user API list is still loading; once it has
    // loaded the group is fixed, so a source removed by an update or a deletion (which falls back
    // to another source) moves the tick, never the shown list. Only the buttons change it then.
    const selectedSourceGroup = ref(null)
    watch(() => userApi.listLoaded, loaded => {
      if (loaded && selectedSourceGroup.value == null) selectedSourceGroup.value = currentSourceGroup.value
    }, { immediate: true })
    const activeSourceGroup = computed(() => selectedSourceGroup.value ?? currentSourceGroup.value)
    const selectSourceGroup = id => {
      selectedSourceGroup.value = id
    }
    const sourceGroups = computed(() => {
      return [
        ...GITHUB_USER_API_REPOS.map(repo => ({ id: repo.key, name: repo.label })),
        { id: OTHER_SOURCE_GROUP, name: t('setting__basic_source_group_other') },
      ].map(({ id, name }) => {
        const current = id == currentSourceGroup.value
        return { id, name, label: current ? `${name} ✓` : name, current }
      })
    })
    const visibleApiSources = computed(() => apiSources.value.filter(api => api.group == activeSourceGroup.value))
    // The shown list split by folder; a section without a name has no header and cannot collapse.
    const visibleSourceSections = computed(() => splitSourceSections(
      visibleApiSources.value,
      activeSourceGroup.value,
      appSetting['common.apiSource'],
    ))
    const collapsedSourceSections = ref(new Set())
    const toggleSourceSection = key => {
      const next = new Set(collapsedSourceSections.value)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      collapsedSourceSections.value = next
    }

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
      sourceGroups,
      activeSourceGroup,
      selectSourceGroup,
      visibleApiSources,
      visibleSourceSections,
      collapsedSourceSections,
      toggleSourceSection,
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

.sourceGroups {
  display: flex;
  flex-flow: row wrap;
  gap: 8px;
}

.subGroupHeader {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  padding: 2px 6px 2px 0;
  border: 0;
  border-radius: 4px;
  color: var(--color-font);
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color .2s ease;

  &:hover,
  &:focus-visible {
    background-color: var(--color-primary-background-hover);
    outline: none;
  }
}

.subGroupIcon {
  width: 14px;
  height: 14px;
  flex: none;
  color: var(--color-font-label);
  fill: currentColor;
  transition: transform .2s ease;

  &.collapsed {
    transform: rotate(-90deg);
  }
}

.subGroupName {
  font-weight: bold;
}

.subGroupCount {
  color: var(--color-font-label);
  font-size: 12px;
}

.subGroupItem {
  padding-left: 20px;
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

.subTitle {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 14px 0 8px;
  font-size: 13px;
  font-weight: normal;
  color: var(--color-500);

  &:first-child {
    margin-top: 4px;
  }
}

.help {
  width: 16px;
  height: 16px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid currentColor;
  border-radius: 50%;
  font-size: 11px;
  line-height: 1;
  cursor: help;
  opacity: .8;

  &:hover,
  &:focus-visible {
    color: var(--color-primary);
    opacity: 1;
    outline: none;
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
