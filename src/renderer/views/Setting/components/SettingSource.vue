<template lang="pug">
dt#source {{ $t('setting__source') }}

SettingGroup
  SettingRow(:label="$t('mf__framework')" :description="$t('mf__mode_' + framework)" label-id="source_framework")
    template(#control)
      SettingSegmented(
        name="setting_source_framework" aria-labelledby="source_framework" :options="frameworkOptions"
        :model-value="framework" @update:model-value="updateSetting({ 'common.sourceFramework': $event })")

SettingGroup(v-if="framework != 'lx'" :title="$t('mf__plugins')" title-id="mf_plugins")
  .setting-block
    MusicFreePlugins
    details(:class="$style.proxyHosts")
      summary {{ $t('mf__proxy_hosts') }}
      p {{ $t('mf__proxy_hosts_tip') }}
      base-input(
        :class="$style.hosts" maxlength="2048" placeholder="api.example.com, media.example.com"
        :aria-label="$t('mf__proxy_hosts')" :model-value="appSetting['common.mfFakeIpHosts']"
        @change="updateSetting({ 'common.mfFakeIpHosts': $event.trim() })")

SettingGroup(v-if="framework != 'mf'")
  SettingRow(:label="$t('setting__basic_source')" :description="$t('setting__basic_source_user_api_local_tip')" label-id="basic_source_user_api")
    template(#control)
      base-btn(min @click="isShowUserApiModal = true") {{ $t('setting__basic_source_user_api_btn') }}

SettingGroup(v-if="framework != 'mf'" :title="$t('setting__basic_source_primary')" title-id="basic_source")
  .setting-block
    div.gap-top(:class="$style.sourceGroups" role="group" :aria-label="$t('setting__basic_source_primary')")
      button(
        v-for="group in sourceGroups" :key="group.id" type="button"
        :class="$style.sourceGroup" :aria-pressed="group.id == activeSourceGroup"
        @click="selectSourceGroup(group.id)") {{ group.label }}
    p.gap-top.tip(v-if="!visibleApiSources.length") {{ $t('setting__basic_source_group_empty') }}
    template(v-for="section in visibleSourceSections" :key="section.key")
      button.gap-top(
        v-if="section.name" type="button" :class="$style.subGroupHeader"
        :aria-expanded="!collapsedSourceSections.has(section.key)" @click="toggleSourceSection(section.key)")
        svg-icon(name="ui-chevron-down" :class="[$style.subGroupIcon, { [$style.collapsed]: collapsedSourceSections.has(section.key) }]")
        span(:class="$style.subGroupName") {{ section.current ? `${section.name} ✓` : section.name }}
        span(:class="$style.subGroupCount") {{ section.items.length }}
      template(v-if="!section.name || !collapsedSourceSections.has(section.key)")
        ul(:class="[$style.sources, { [$style.nested]: section.name }]")
          li(v-for="item in section.items" :key="item.id")
            base-checkbox(
              :id="`setting_api_source_${item.id}`" name="setting_api_source" :class="$style.source"
              need :model-value="appSetting['common.apiSource']" :disabled="item.disabled" :value="item.id" :aria-label="item.label" @update:model-value="setApiSource($event)")
              span(:class="$style.sourceLabel")
                | {{ item.shortName }}
                span(v-if="item.desc" :class="$style.desc") {{ item.desc }}
              span(v-if="item.statusLabel" :class="$style.status") {{ item.statusLabel }}

SettingGroup(v-if="framework != 'mf'" :title="$t('setting__basic_source_fallback')" title-id="basic_source_fallback")
  .setting-block
    ApiFallbackSources(
      :sources="apiSources"
      :source-groups="sourceGroups"
      :primary-id="appSetting['common.apiSource']"
      :fallback-ids="appSetting['common.apiFallbackSources']"
      @update:fallback-ids="updateSetting({ 'common.apiFallbackSources': $event })"
    )

SettingGroup(v-if="framework != 'mf'" :title="$t('setting__source_platform')" title-id="basic_source_platform")
  p.tip(:class="$style.platformTip") {{ $t('setting__source_platform_tip') }}
  SettingRow(v-for="platform in playbackPlatforms" :key="platform" :label="sourceNames[platform]" :label-for="`setting_api_source_platform_${platform}`")
    template(#control)
      select.select-box(
        :id="`setting_api_source_platform_${platform}`" :class="$style.platformSelect"
        :value="appSetting['common.apiSourceByPlatform'][platform] || ''"
        @change="setPlatformSource(platform, $event.target.value)")
        option(value="") {{ $t('setting__source_platform_default') }}
        option(v-for="item in platformOptions(platform)" :key="item.id" :value="item.id") {{ item.label }}
user-api-modal(v-if="framework != 'mf'" v-model="isShowUserApiModal")
</template>

<script>
import { computed, ref, watch, defineAsyncComponent } from '@common/utils/vueTools'
import { GITHUB_USER_API_REPOS, formatGitHubUserApiName, formatUserApiName, getGitHubUserApiRepo } from '@common/utils/githubUserApi'
import { sourceNames, userApi } from '@renderer/store'
import { PLAYBACK_PLATFORMS } from '@common/utils/playbackSourceSetting'
import { useI18n } from '@renderer/plugins/i18n'
import apiSourceInfo from '@renderer/utils/musicSdk/api-source-info'
import { appSetting, updateSetting, setApiSource } from '@renderer/store/setting'
import UserApiModal from './UserApiModal.vue'
import ApiFallbackSources from './ApiFallbackSources.vue'
import SettingGroup from './common/SettingGroup.vue'
import SettingRow from './common/SettingRow.vue'
import SettingSegmented from './common/SettingSegmented.vue'
import { splitSourceSections } from './sourceSections'

const OTHER_SOURCE_GROUP = 'other'

export default {
  name: 'SettingSource',
  components: {
    MusicFreePlugins: defineAsyncComponent(async() => import(/* webpackChunkName: "music-free.settings" */ './MusicFreePlugins.vue')),
    UserApiModal,
    ApiFallbackSources,
    SettingGroup,
    SettingRow,
    SettingSegmented,
  },
  setup() {
    const t = useI18n()

    const isShowUserApiModal = ref(false)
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
            statusLabel: api.id == appSetting['common.apiSource'] ? getApiStatus() : '',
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

    const frameworkOptions = computed(() => ['lx', 'mf', 'dual'].map(mode => ({
      id: `setting_source_framework_${mode}`,
      value: mode,
      label: mode == 'dual' ? t('mf__dual') : mode.toUpperCase(),
    })))

    return {
      framework: computed(() => appSetting['common.sourceFramework'] || 'lx'),
      frameworkOptions,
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
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.proxyHosts {
  margin-top: 14px;
  color: var(--color-font-label);
  line-height: 1.5;

  summary {
    cursor: pointer;
  }
  p {
    margin: 4px 0 8px;
    font-size: 12.5px;
  }
}
.hosts {
  width: 100%;
  max-width: 520px;
  box-sizing: border-box;
}

.platformTip {
  padding: 2px 20px 10px;
  font-size: 12.5px;
  line-height: 1.5;
}

.platformSelect {
  width: 260px;
  max-width: 100%;
}

// Looks like the segmented control. Here it only changes which list is shown, it chooses no source.
.sourceGroups {
  display: inline-flex;
  flex-flow: row wrap;
  gap: 2px;
  padding: 3px;
  border-radius: @radius-control;
  background-color: var(--color-fill);
}
.sourceGroup {
  min-height: 26px;
  padding: 3px 12px;
  border: none;
  border-radius: 6px;
  font-size: 13px;
  line-height: 20px;
  color: var(--color-font-label);
  background: none;
  cursor: pointer;

  &:hover {
    color: var(--color-font);
  }
  &[aria-pressed="true"] {
    font-weight: 550;
    color: var(--color-font);
    background-color: var(--color-raised-background);
    box-shadow: 0 0 0 1px var(--color-line-strong);
    cursor: default;
  }
  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 0;
  }
}

.subGroupHeader {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 30px;
  margin-left: -4px;
  padding: 2px 8px 2px 4px;
  border: 0;
  border-radius: @radius-control;
  background: transparent;
  text-align: left;
  cursor: pointer;

  &:hover {
    background-color: var(--color-fill);
  }
  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: -2px;
  }
}
.subGroupIcon {
  width: 16px;
  height: 16px;
  flex: none;
  color: var(--color-font-label);
  transition: transform @transition-fast;

  &.collapsed {
    transform: rotate(-90deg);
  }
}
.subGroupName {
  font-weight: 600;
}
.subGroupCount {
  color: var(--color-font-label);
  font-size: 12px;
}

.sources {
  margin: 8px -10px 0;

  &.nested {
    margin-top: 2px;
    padding-left: 18px;
  }

  + .subGroupHeader {
    margin-top: 8px;
  }
}
.sources .source {
  display: block;
  border-radius: @radius-control;

  &:hover {
    background-color: var(--color-fill);
  }

  > label {
    min-height: 34px;
    padding: 0 10px;
    cursor: pointer;
  }
}
.sourceLabel {
  flex: auto;
  margin-left: 10px;
  line-height: 1.5;
}
.desc {
  margin-left: 8px;
  color: var(--color-font-label);
  font-size: 12px;
}
.status {
  flex: none;
  color: var(--color-font-label);
  font-size: 12.5px;
}
</style>
