<template>
  <material-modal :show="sync.isShowAuthCodeModal" :title="$t('sync__auth_code_title')" width="28rem" @close="handleClose" @after-enter="$refs.input.focus()">
    <main class="modal-body" :class="$style.main">
      <p v-if="failure" :class="$style.failure" role="alert"><svg-icon name="ui-warning" />{{ failure }}</p>
      <p class="tip">{{ $t('sync__auth_code_tip') }}</p>
      <base-input ref="input" v-model="authCode" :class="$style.input" :placeholder="$t('sync__auth_code_input_tip')" @submit="handleSubmit" @blur="verify" />
    </main>
    <template #footer>
      <button type="button" class="pill-btn primary" :disabled="!authCode" @click="handleSubmit">{{ $t('btn_confirm') }}</button>
    </template>
  </material-modal>
</template>

<script>
import { computed, ref } from '@common/utils/vueTools'
import { SYNC_CODE } from '@common/constants_sync'
import { useI18n } from '@renderer/plugins/i18n'
import { sync } from '@renderer/store'
import { appSetting } from '@renderer/store/setting'
import { sendSyncAction } from '@renderer/utils/ipc'
import { getSyncClientStatusText } from '@renderer/views/Setting/components/SettingSync/clientStatus'

export default {
  setup() {
    const t = useI18n()
    const authCode = ref('')
    // Why it has to be entered again
    const failure = computed(() => {
      const { status } = sync.client
      return status.unavailableReason != null || status.message == SYNC_CODE.authFailed ? getSyncClientStatusText(status, t) : ''
    })
    const handleClose = () => {
      sync.isShowAuthCodeModal = false
    }
    const verify = () => {
      if (authCode.value.length > 100) authCode.value = authCode.value.substring(0, 100)
      return authCode.value
    }
    const handleSubmit = () => {
      let code = verify()
      if (code == '') return
      authCode.value = ''
      handleClose()
      sendSyncAction({
        action: 'enable_client',
        data: {
          enable: appSetting['sync.enable'],
          host: appSetting['sync.client.host'],
          authCode: code,
        },
      }).catch(err => {
        console.log(err)
      })
    }
    return {
      sync,
      authCode,
      failure,
      handleClose,
      verify,
      handleSubmit,
    }
  },
}
</script>

<style lang="less" module>
.main {
  font-size: 14px;
}

.failure {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;

  :global(.svg-icon) {
    flex: none;
    width: 18px;
    height: 18px;
  }
}

.input {
  box-sizing: border-box;
  width: 100%;
  height: 40px;
  margin-top: 14px;
  padding: 0 12px;
  font-size: 15px;
}
</style>
