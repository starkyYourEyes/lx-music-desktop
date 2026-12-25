<template>
  <material-modal :show="show" :title="$t('user_api_import_online__title')" width="30rem" teleport="#view" @close="handleClose" @after-enter="$refs.input.focus()">
    <main class="modal-body">
      <base-input
        ref="input"
        v-model="url"
        :class="$style.input"
        type="url"
        :disabled="disabled"
        :placeholder="$t('user_api_import_online__input_tip')"
        :aria-label="$t('user_api_import_online__input_tip')"
        ignore-tip
        :aria-invalid="isInvalid || undefined"
        @submit="handleSubmit"
      />
      <p v-if="isInvalid" :class="$style.invalid" role="alert">
        <svg-icon name="ui-warning" />
        <span>{{ $t('user_api_import_online__invalid') }}</span>
      </p>
    </main>
    <template #footer>
      <button type="button" class="pill-btn" @click="handleClose">{{ $t('btn_cancel') }}</button>
      <button type="button" class="pill-btn primary" :disabled="disabled" @click="handleSubmit">
        {{ $t(disabled ? 'user_api_import_online__input_loading' : 'user_api_import_online__input_confirm') }}
      </button>
    </template>
  </material-modal>
</template>

<script>
import { dialog } from '@renderer/plugins/Dialog'
import { httpFetch } from '@renderer/utils/request'

export default {
  props: {
    show: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['update:show', 'import'],
  data() {
    return {
      url: '',
      isInvalid: false,
      disabled: false,
      requestId: 0,
    }
  },
  watch: {
    show(n) {
      // Closing the dialog also drops the script that is still on its way.
      this.requestId++
      if (n) {
        this.url = ''
        this.isInvalid = false
        this.disabled = false
      }
    },
    url() {
      this.isInvalid = false
    },
  },
  methods: {
    handleClose() {
      this.$emit('update:show', false)
    },
    async handleSubmit() {
      if (this.disabled) return
      if (!/^https?:\/\/./.test(this.url)) {
        this.isInvalid = true
        return
      }
      const requestId = ++this.requestId
      this.disabled = true
      let script
      try {
        script = await httpFetch(this.url, { follow_max: 3 }).promise.then(resp => resp.body)
      } catch (err) {
        if (requestId == this.requestId) void dialog(this.$t('user_api_import__failed', { message: err.message }))
        return
      } finally {
        if (requestId == this.requestId) this.disabled = false
      }
      if (requestId != this.requestId) return
      if (script.length > 9_000_000) {
        void dialog(this.$t('user_api_import__failed', { message: this.$t('user_api_import__too_large') }))
        return
      }
      this.$emit('import', script)
      this.handleClose()
    },
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.input {
  box-sizing: border-box;
  width: 100%;
  height: 38px;
  padding: 0 12px;
  font-size: 14px;
}

.invalid {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
  font-size: 13px;
}
</style>
