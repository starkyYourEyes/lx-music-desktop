<template>
  <Modal :show="visible" :close-btn="false" esc-close :teleport="teleport" min-width="20rem" max-width="min(34rem, 92%)" @close="handleCancel" @after-leave="afterLeave">
    <main class="modal-body scroll" :class="[$style.main, { 'select': selection }]">{{ message }}</main>
    <div v-if="checkboxLabel" :class="$style.checkbox">
      <Checkbox :id="checkboxId" v-model="checkboxChecked" :label="checkboxLabel" />
    </div>
    <template #footer>
      <button v-if="showCancel" type="button" class="pill-btn" :class="$style.cancel" @click="handleCancel">{{ cancelBtnText }}</button>
      <button type="button" class="pill-btn primary" @click="handleComfirm">{{ confirmBtnText }}</button>
    </template>
  </Modal>
</template>

<script>
import Modal from '@renderer/components/material/Modal.vue'
import Checkbox from '@renderer/components/base/Checkbox.vue'
import { useI18n } from '@renderer/plugins/i18n'
export default {
  components: {
    Modal,
    Checkbox,
  },
  props: {
    afterLeave: {
      type: Function,
      default: () => {},
    },
  },
  setup() {
    return {
      t: useI18n(),
    }
  },
  data() {
    return {
      visible: false,
      message: '',
      showCancel: false,
      cancelButtonText: '',
      confirmButtonText: '',
      teleport: '#root',
      selection: false,
      checkboxLabel: '',
      checkboxChecked: false,
      checkboxId: '',
    }
  },
  computed: {
    cancelBtnText() {
      return this.cancelButtonText || this.t('btn_cancel')
    },
    confirmBtnText() {
      return this.confirmButtonText || this.t(this.showCancel ? 'btn_confirm' : 'ok')
    },
  },
  beforeUnmount() {
    const el = this.$el
    el.parentNode.removeChild(el)
  },
  methods: {
    handleCancel() {
    },
    handleComfirm() {
    },
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/variables.less';

.main {
  font-size: 15px;
  white-space: pre-line;
  overflow-wrap: anywhere;

  // There is no title above it.
  &:global(.modal-body) {
    padding-top: 12px;
  }
}

.checkbox {
  flex: none;
  padding: 14px @modal-padding 0;
  font-size: 15px;
}

// Some answers have only one character.
.cancel {
  min-width: 80px;
}
</style>
