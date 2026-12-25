<template lang="pug">
material-modal(:show="modelValue" :title="$t('user_api__title')" :bg-close="!githubAction" :close-btn="!githubAction" width="44rem" max-height="max(84%, min(94%, 28rem))" teleport="#view" @close="handleClose")
  main.modal-body.scroll(:class="$style.main")
    div.scroll(:class="$style.content")
      section(v-for="section in apiSections" :key="section.key" :class="$style.section")
        div(:class="$style.sectionHeader")
          button(type="button" :class="$style.sectionToggle" :aria-expanded="!collapsedGroups.has(section.key)" @click="toggleGroup(section.key)")
            svg-icon(name="ui-chevron-down" :class="[$style.groupIcon, { [$style.collapsed]: collapsedGroups.has(section.key) }]")
            span(:class="$style.groupName") {{ section.repo ? section.repo.label : $t('user_api__github_local_group') }}
            span(:class="$style.groupCount") {{ section.apis.length }}
            span(v-if="section.version" :class="$style.sectionVersion") {{ section.version }}
          div(v-if="section.repo" :class="$style.sectionActions")
            button.tool-btn(type="button" :disabled="!!githubAction" @click="handleGitHubTest(section.repo.repository)") {{ $t(githubAction == 'test:' + section.repo.repository ? 'user_api__github_testing' : 'user_api__github_repo_test') }}
            button.tool-btn(type="button" :disabled="!!githubAction" @click="handleGitHubImport(section.repo.repository)") {{ $t(githubAction == 'import:' + section.repo.repository ? 'user_api__github_importing' : 'user_api__github_repo_update') }}
        div(v-show="!collapsedGroups.has(section.key)")
          p.tip(v-if="section.repo && !section.apis.length" :class="$style.sectionEmpty") {{ $t('user_api__github_repo_empty') }}
          section(v-for="group in section.groups" :key="group.key")
            //- Every folder of a repository with the layout "latest" is one source: it needs no heading.
            button(v-if="section.repo && section.repo.layout != 'latest'" type="button" :class="$style.groupHeader" :aria-expanded="!collapsedGroups.has(group.key)" @click="toggleGroup(group.key)")
              svg-icon(name="ui-chevron-down" :class="[$style.groupIcon, { [$style.collapsed]: collapsedGroups.has(group.key) }]")
              span(:class="$style.groupName") {{ group.name }}
              span(:class="$style.groupCount") {{ group.apis.length }}
            ul(v-show="!section.repo || !collapsedGroups.has(group.key)")
              li(v-for="api in group.apis" :key="api.id" :class="$style.listItem" :aria-current="appSetting['common.apiSource'] == api.id || undefined")
                div(:class="$style.listLeft")
                  h3
                    span(:class="$style.name") {{ formatUserApiName(api.name) }}
                    span(v-if="appSetting['common.apiSource'] == api.id" :class="$style.current") {{ $t('user_api__in_use') }}
                    span(v-if="api.version") {{ /^\d/.test(api.version) ? `v${api.version}` : api.version }}
                    span(v-if="api.author") {{ api.author }}
                  p(v-if="api.description") {{ api.description }}
                base-checkbox(:id="`user_api_${api.id}`" v-model="api.allowShowUpdateAlert" :class="$style.checkbox" :disabled="!!githubAction" :label="$t('user_api__allow_show_update_alert')" @change="handleChangeAllowUpdateAlert(api, $event)")
                button.icon-btn(type="button" :disabled="!!githubAction" :aria-label="$t('user_api__btn_remove')" @click.stop="handleRemove(api)")
                  svg-icon(name="ui-trash")
    div(:class="$style.note")
      p {{ $t('user_api__note') }}
      p
        | {{ $t('user_api__readme') }}
        span.hover.underline(:aria-label="projectIdentity.repositoryUrl + '#readme'" @click="handleOpenUrl(projectIdentity.repositoryUrl + '#readme')") 项目说明
  template(#footer)
    p(v-if="githubStatus" :class="$style.githubStatus" role="status" aria-live="polite") {{ githubStatus }}
    button.pill-btn(type="button" :disabled="!!githubAction" @click="isShowOnlineImportModal = true")
      svg-icon(name="ui-link")
      span {{ $t('user_api__btn_import_online') }}
    button.pill-btn.primary(type="button" :disabled="!!githubAction" @click="handleImport")
      svg-icon(name="ui-folder")
      span {{ $t('user_api__btn_import') }}
  UserApiOnlineImportModal(v-model:show="isShowOnlineImportModal" @import="importUserApi")
</template>

<script>
import { importUserApi, removeUserApi, replaceUserApisFromGitHub, showSelectDialog, setAllowShowUserApiUpdateAlert } from '@renderer/utils/ipc'
import { GITHUB_USER_API_REPOS, formatUserApiName, getGitHubUserApiRepo } from '@common/utils/githubUserApi'
import { getGitHubUserApiSnapshot, downloadGitHubUserApiSnapshot } from '@renderer/utils/githubUserApi'
import { readFile } from '@common/utils/nodejs'
import { openUrl } from '@common/utils/electron'
import apiSourceInfo from '@renderer/utils/musicSdk/api-source-info'
import { userApi } from '@renderer/store'
import { appSetting, setApiSource } from '@renderer/store/setting'
import { computed, ref } from '@common/utils/vueTools'
import { dialog } from '@renderer/plugins/Dialog'
import { PROJECT_IDENTITY } from '@common/projectIdentity'

import UserApiOnlineImportModal from './UserApiOnlineImportModal.vue'

const skippedPathLimits = Object.freeze({ count: 20, path: 96, total: 2_000 })

export default {
  components: {
    UserApiOnlineImportModal,
  },
  props: {
    modelValue: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['update:modelValue'],
  setup() {
    const isShowOnlineImportModal = ref(false)
    const apiList = computed(() => userApi.list)

    return {
      userApi,
      apiList,
      appSetting,
      isShowOnlineImportModal,
      projectIdentity: PROJECT_IDENTITY,
    }
  },
  data() {
    return {
      githubAction: '',
      githubStatus: '',
      githubViewGeneration: 0,
      collapsedGroups: new Set(),
    }
  },
  computed: {
    apiSections() {
      const sections = GITHUB_USER_API_REPOS.map(repo => ({
        key: 'repo:' + repo.repository,
        repo,
        version: '',
        apis: [],
        groups: new Map(),
      }))
      const byRepository = new Map(sections.map(section => [section.repo.repository, section]))
      const localApis = []
      const local = { key: 'local:', repo: null, version: '', apis: localApis, groups: [{ key: 'local:', name: '', apis: localApis }] }
      for (const api of this.apiList) {
        const section = byRepository.get(api.remote?.repository)
        if (!section) {
          local.apis.push(api)
          continue
        }
        section.apis.push(api)
        if (!section.version && section.repo.layout != 'latest' && api.remote.version) section.version = api.remote.version
        const name = api.remote.group ?? ''
        const key = 'group:' + section.repo.repository + ':' + name
        if (!section.groups.has(key)) section.groups.set(key, { key, name, apis: [] })
        section.groups.get(key).apis.push(api)
      }
      for (const section of sections) section.groups = [...section.groups.values()]
      return local.apis.length ? [...sections, local] : sections
    },
  },
  watch: {
    modelValue(show) {
      this.githubViewGeneration++
      if (!show) return
      this.collapsedGroups = new Set()
      this.githubStatus = ''
    },
  },
  beforeUnmount() {
    this.githubViewGeneration++
  },
  methods: {
    formatUserApiName,
    async importUserApi(script) {
      return importUserApi(script).then(({ apiList }) => {
        userApi.list = apiList
      }).catch((err) => {
        void dialog(this.$t('user_api_import__failed', { message: err.message }))
      })
    },
    toggleGroup(name) {
      if (this.collapsedGroups.has(name)) this.collapsedGroups.delete(name)
      else this.collapsedGroups.add(name)
    },
    formatGitHubError(err) {
      const errorKeys = {
        GITHUB_RATE_LIMIT: 'user_api__github_error_rate_limit',
        GITHUB_HTTP_ERROR: 'user_api__github_error_http',
        GITHUB_INVALID_RESPONSE: 'user_api__github_error_tree',
        GITHUB_TREE_TRUNCATED: 'user_api__github_error_tree',
        GITHUB_VERSION_NOT_FOUND: 'user_api__github_error_version',
        GITHUB_SCRIPTS_NOT_FOUND: 'user_api__github_error_scripts',
        GITHUB_BATCH_LIMIT: 'user_api__github_error_limit',
        GITHUB_INVALID_SCRIPT: 'user_api__github_error_invalid_script',
      }
      const detail = String(err?.detail || err?.message || err || '')
        .split(/\r?\n/, 1)[0]
        .substring(0, 500)
      return this.$t(errorKeys[err?.code] ?? 'user_api__github_error_generic', {
        message: detail,
      })
    },
    formatSkippedGitHubScripts(paths) {
      return paths.slice(0, skippedPathLimits.count)
        .map(path => String(path).split(/\r?\n/, 1)[0].substring(0, skippedPathLimits.path))
        .join('\n')
        .substring(0, skippedPathLimits.total)
    },
    reconcileApiList(apiList, previousCustomIds) {
      userApi.list = apiList
      const selectedId = appSetting['common.apiSource']
      if (!previousCustomIds.has(selectedId) || apiList.some(api => api.id == selectedId)) return
      const fallback = apiSourceInfo.find(api => !api.disabled) ?? apiList[0]
      setApiSource(fallback?.id ?? '')
    },
    isGitHubViewCurrent(viewGeneration) {
      return this.modelValue && this.githubViewGeneration == viewGeneration
    },
    formatRepoStatus(repo, message) {
      return this.$t('user_api__github_repo_status', { repo: repo.label, message })
    },
    async handleGitHubTest(repository) {
      if (this.githubAction) return
      const repo = getGitHubUserApiRepo(repository)
      if (!repo) return
      const action = 'test:' + repository
      this.githubAction = action
      const viewGeneration = this.githubViewGeneration
      this.githubStatus = this.formatRepoStatus(repo, this.$t('user_api__github_testing'))
      try {
        const snapshot = await getGitHubUserApiSnapshot(repository)
        if (!this.isGitHubViewCurrent(viewGeneration)) return
        this.githubStatus = this.formatRepoStatus(repo, this.$t('user_api__github_test_success', {
          version: snapshot.version,
          count: snapshot.files.length,
          commit: snapshot.commitSha.substring(0, 7),
        }))
      } catch (err) {
        if (!this.isGitHubViewCurrent(viewGeneration)) return
        const message = this.formatGitHubError(err)
        this.githubStatus = this.formatRepoStatus(repo, message)
        void dialog(message)
      } finally {
        if (this.githubAction == action) this.githubAction = ''
      }
    },
    async handleGitHubImport(repository) {
      if (this.githubAction) return
      const repo = getGitHubUserApiRepo(repository)
      if (!repo) return
      const action = 'import:' + repository
      this.githubAction = action
      const viewGeneration = this.githubViewGeneration
      const oldCustomIds = new Set(this.apiList.map(api => api.id))
      this.githubStatus = this.formatRepoStatus(repo, this.$t('user_api__github_importing'))
      try {
        const snapshot = await getGitHubUserApiSnapshot(repository)
        if (!this.isGitHubViewCurrent(viewGeneration)) return
        const confirmed = await this.$dialog.confirm({
          message: this.$t('user_api__github_import_confirm', {
            repo: repo.label,
            localCount: this.apiList.filter(api => api.remote?.repository == repository).length,
            version: snapshot.version,
            remoteCount: snapshot.files.length,
          }),
          confirmButtonText: this.$t('confirm_button_text'),
          cancelButtonText: this.$t('cancel_button_text'),
        })
        if (!this.isGitHubViewCurrent(viewGeneration)) return
        if (!confirmed) {
          this.githubStatus = ''
          return
        }

        const items = await downloadGitHubUserApiSnapshot(snapshot)
        if (!this.isGitHubViewCurrent(viewGeneration)) return
        const { apiList, skipped } = await replaceUserApisFromGitHub(repository, items)
        this.reconcileApiList(apiList, oldCustomIds)
        if (!this.isGitHubViewCurrent(viewGeneration)) return
        this.githubStatus = this.formatRepoStatus(repo, this.$t('user_api__github_import_success', {
          version: snapshot.version,
          count: apiList.filter(api => api.remote?.repository == repository).length,
        }))
        if (skipped.length) {
          void dialog(this.$t('user_api__github_skipped_invalid_scripts', {
            count: skipped.length,
            paths: this.formatSkippedGitHubScripts(skipped),
          }))
        }
      } catch (err) {
        if (err instanceof Error && 'apiList' in err && Array.isArray(err.apiList)) {
          this.reconcileApiList(err.apiList, oldCustomIds)
        }
        if (!this.isGitHubViewCurrent(viewGeneration)) return
        const message = this.formatGitHubError(err)
        this.githubStatus = this.formatRepoStatus(repo, message)
        void dialog(message)
      } finally {
        if (this.githubAction == action) this.githubAction = ''
      }
    },
    handleImport() {
      void showSelectDialog({
        title: this.$t('user_api__import_file'),
        properties: ['openFile'],
        filters: [
          { name: 'LX API File', extensions: ['js'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      }).then(async result => {
        if (result.canceled) return
        return readFile(result.filePaths[0]).then(async data => {
          return this.importUserApi(data.toString())
        })
      })
    },
    async handleRemove(api) {
      if (this.githubAction) return
      if (appSetting['common.apiSource'] == api.id) {
        let backApi = apiSourceInfo.find(api => !api.disabled)
        if (!backApi) backApi = userApi.list.find(item => item.id != api.id)
        setApiSource(backApi?.id ?? '')
      }
      await removeUserApi([api.id], apiList => {
        userApi.list = apiList
      })
    },
    handleClose() {
      if (this.githubAction) return
      this.$emit('update:modelValue', false)
    },
    handleOpenUrl(url) {
      void openUrl(url)
    },
    handleChangeAllowUpdateAlert(api, enable) {
      if (this.githubAction) return
      void setAllowShowUserApiUpdateAlert(api.id, enable)
    },
  },
}
</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.main {
  display: flex;
  flex-flow: column nowrap;
}

.content {
  flex: auto;
  min-height: 80px;
  margin: 0 -12px;
}
// In a low window the list needs the room of the note, which then scrolls with it.
@media (max-height: 640px) {
  .main {
    display: block;
  }
  .main > .content {
    overflow: visible;
  }
}

.section + .section {
  margin-top: 8px;
}
// Stays at the top while its sources scroll by.
.sectionHeader {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 10px;
  padding-right: 12px;
  background-color: var(--color-raised-background);
}
// A heading that shows and hides what is below it
.mixin-toggle() {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 12px;
  border: 0;
  border-radius: @radius-control;
  text-align: left;
  color: var(--color-font);
  background-color: transparent;
  cursor: pointer;

  &:hover {
    background-color: var(--color-fill);
  }
  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: -2px;
  }
}
.sectionToggle {
  .mixin-toggle();
  flex: auto;
  min-width: 0;
  min-height: 44px;
  font-size: 15px;
}
.sectionVersion {
  margin-left: 4px;
  font-size: 12.5px;
  color: var(--color-font-label);
}
.sectionActions {
  flex: none;
  display: flex;
  gap: 6px;
}
.sectionEmpty {
  padding: 4px 12px 8px 36px;
  font-size: 13.5px;
}

.groupHeader {
  .mixin-toggle();
  width: 100%;
  min-width: 0;
  min-height: 34px;
  padding-left: 36px;
  font-size: 13.5px;
}
.groupName {
  min-width: 0;
  font-weight: 600;
  .mixin-ellipsis-1();
}
.groupCount {
  flex: none;
  font-size: 12px;
  color: var(--color-font-label);
}
.groupIcon {
  flex: none;
  width: 16px;
  height: 16px;
  color: var(--color-font-label);
  transition: transform @transition-fast;

  &.collapsed {
    transform: rotate(-90deg);
  }
}

.listItem {
  display: flex;
  align-items: center;
  gap: 12px;
  box-sizing: border-box;
  min-height: 48px;
  padding: 6px 8px 6px 36px;
  border-radius: @radius-control;

  &:hover {
    background-color: var(--color-fill);
  }

  .groupHeader + ul > & {
    padding-left: 60px;
  }
}
.listLeft {
  flex: auto;
  min-width: 0;
  overflow-wrap: anywhere;

  h3 {
    display: flex;
    flex-flow: row wrap;
    align-items: baseline;
    gap: 0 10px;
    font-size: 12.5px;
    font-weight: normal;
    color: var(--color-font-label);
  }
  p {
    font-size: 13px;
    line-height: 1.5;
    color: var(--color-font-label);
  }
}
.name {
  font-size: 14.5px;
  color: var(--color-font);
}
.current {
  align-self: center;
  padding: 0 8px;
  border-radius: 10px;
  font-size: 12px;
  color: var(--color-on-accent);
  background-color: var(--color-accent);
}
.checkbox {
  flex: none;
  font-size: 13px;
}

.note {
  flex: none;
  margin-top: 12px;
  font-size: 13px;
  color: var(--color-font-label);
}
.githubStatus {
  flex: 1 1 220px;
  min-width: 0;
  margin-right: 8px;
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
</style>
