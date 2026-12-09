<template lang="pug">
SettingGroup(title="WebDAV 音乐" title-id="local_music_webdav_connection")
  SettingRow(label="服务器地址" label-for="setting_webdav_url")
    template(#control)
      base-input(id="setting_webdav_url" :class="$style.field" :model-value="appSetting['webdav.url']" :placeholder="PROJECT_IDENTITY.defaultWebdavUrl" @blur="handleWebDAVUrlCommit" @submit="handleWebDAVUrlCommit")
  SettingRow(label="用户名" label-for="setting_webdav_username")
    template(#control)
      base-input(id="setting_webdav_username" v-model="webDAVUsername" :class="$style.field" placeholder="name@example.com")
  SettingRow(label="密码" label-for="setting_webdav_password")
    template(#control)
      base-input(id="setting_webdav_password" v-model="webDAVPassword" :class="$style.field" type="password" :trim="false" placeholder="WebDAV 应用密码")
  SettingRow(label="账号凭据" :description="webDAVCredentialStatus.configured ? `已保存：${webDAVCredentialStatus.usernameHint}` : '尚未保存'")
    template(#control)
      base-btn(min :disabled="isTestingWebDAV" @click="handleTestWebDAV") 测试连接
      base-btn(min :disabled="isUpdatingWebDAVCredentials" @click="handleSaveWebDAVCredentials") 保存
      base-btn(min :disabled="isUpdatingWebDAVCredentials || !webDAVCredentialStatus.configured" @click="handleRemoveWebDAVCredentials") 清除
  SettingRow(label="启动时自动更新我的云盘" label-for="setting_webdav_auto_refresh")
    template(#control)
      SettingSwitch(id="setting_webdav_auto_refresh" :model-value="appSetting['webdav.autoRefresh']" @update:model-value="updateSetting({'webdav.autoRefresh': $event})")
</template>

<script>
import { ref } from '@common/utils/vueTools'
import {
  testWebDAV,
  getWebDAVCredentialStatus,
  setWebDAVCredentials,
  removeWebDAVCredentials,
} from '@renderer/utils/ipc'
import { dialog } from '@renderer/plugins/Dialog'
import { appSetting, updateSetting } from '@renderer/store/setting'
import { PROJECT_IDENTITY } from '@common/projectIdentity'
import SettingGroup from './common/SettingGroup.vue'
import SettingRow from './common/SettingRow.vue'
import SettingSwitch from './common/SettingSwitch.vue'

export default {
  name: 'SettingWebDAV',
  components: {
    SettingGroup,
    SettingRow,
    SettingSwitch,
  },
  setup() {
    const isTestingWebDAV = ref(false)
    const isUpdatingWebDAVCredentials = ref(false)
    const webDAVUsername = ref('')
    const webDAVPassword = ref('')
    const webDAVCredentialStatus = ref({
      configured: false,
      usernameHint: null,
      persistence: 'missing',
    })
    const refreshWebDAVCredentialStatus = async() => {
      webDAVCredentialStatus.value = await getWebDAVCredentialStatus()
    }
    // Saved on blur or Enter, not per keystroke: a half-typed URL fails validation.
    // Blur also catches base-input's right-click paste, which fires no change event.
    const handleWebDAVUrlCommit = (eventOrValue) => {
      const url = (typeof eventOrValue == 'string' ? eventOrValue : eventOrValue.target.value).trim()
      if (url === appSetting['webdav.url']) return
      updateSetting({ 'webdav.url': url })
    }
    const handleTestWebDAV = async() => {
      isTestingWebDAV.value = true
      try {
        await testWebDAV({
          url: appSetting['webdav.url'],
          username: webDAVUsername.value.trim(),
          password: webDAVPassword.value,
        })
        void dialog('WebDAV 连接成功')
      } catch (err) {
        void dialog(`WebDAV 连接失败：${err.message}`)
      } finally {
        isTestingWebDAV.value = false
      }
    }
    const handleSaveWebDAVCredentials = async() => {
      isUpdatingWebDAVCredentials.value = true
      try {
        await setWebDAVCredentials({
          username: webDAVUsername.value.trim(),
          password: webDAVPassword.value,
        })
        webDAVUsername.value = ''
        webDAVPassword.value = ''
        await refreshWebDAVCredentialStatus()
        void dialog('WebDAV 凭据已保存')
      } catch (err) {
        void dialog(`WebDAV 凭据保存失败：${err.message}`)
      } finally {
        isUpdatingWebDAVCredentials.value = false
      }
    }
    const handleRemoveWebDAVCredentials = async() => {
      isUpdatingWebDAVCredentials.value = true
      try {
        await removeWebDAVCredentials()
        webDAVUsername.value = ''
        webDAVPassword.value = ''
        await refreshWebDAVCredentialStatus()
      } catch (err) {
        void dialog(`WebDAV 凭据清除失败：${err.message}`)
      } finally {
        isUpdatingWebDAVCredentials.value = false
      }
    }
    void refreshWebDAVCredentialStatus().catch(() => {})

    return {
      PROJECT_IDENTITY,
      appSetting,
      updateSetting,
      isTestingWebDAV,
      isUpdatingWebDAVCredentials,
      webDAVUsername,
      webDAVPassword,
      webDAVCredentialStatus,
      handleWebDAVUrlCommit,
      handleTestWebDAV,
      handleSaveWebDAVCredentials,
      handleRemoveWebDAVCredentials,
    }
  },
}
</script>

<style lang="less" module>
.field {
  width: 320px;
  max-width: 100%;
  box-sizing: border-box;
}
</style>
