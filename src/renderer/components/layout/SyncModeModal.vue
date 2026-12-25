<template>
  <material-modal :show="sync.isShowSyncMode" :title="$t(`sync__${sync.type}_title`, { name: sync.deviceName })" :close-btn="false" width="34rem" max-height="92%">
    <main class="modal-body scroll" :class="$style.main">
      <section v-for="mode in ['merge', 'overwrite']" :key="mode">
        <h3>{{ $t(`sync__${mode}_label`) }}</h3>
        <p class="tip">{{ $t(`sync__${sync.type}_${mode}_tip_desc`) }}</p>
        <base-checkbox v-if="mode == 'overwrite' && sync.type == 'list'" id="sync_mode_modal_isOverwrite" v-model="isOverwrite" :label="$t('sync__overwrite')" />
        <div :class="$style.buttons">
          <button v-for="direction in ['local_remote', 'remote_local']" :key="direction" type="button" class="pill-btn" @click="handleSelectMode(`${mode}_${direction}`)">
            {{ $t(`sync__${mode}_btn_${direction}`) }}
          </button>
        </div>
      </section>
    </main>
    <template #footer>
      <p class="tip" :class="$style.cancelTip">{{ $t('sync__cancel_tip') }}</p>
      <button type="button" class="pill-btn" @click="handleSelectMode('cancel')">{{ $t('sync__overwrite_btn_cancel') }}</button>
    </template>
  </material-modal>
</template>

<script>
import { ref } from '@common/utils/vueTools'
import { sync } from '@renderer/store'
import { sendSyncAction } from '@renderer/utils/ipc'

export default {
  setup() {
    const isOverwrite = ref(false)
    const handleSelectMode = (mode) => {
      if (sync.type == 'list') {
        if (mode.startsWith('overwrite') && isOverwrite.value) mode += '_full'
      }
      void sendSyncAction({ action: 'select_mode', data: { type: sync.type, mode } })
      sync.isShowSyncMode = false
    }
    return {
      sync,
      isOverwrite,
      handleSelectMode,
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.main > section {
  padding: 14px 16px 16px;
  font-size: 14px;
  .mixin-panel();

  + section {
    margin-top: 12px;
  }

  h3 {
    margin-bottom: 4px;
    font-size: 15px;
    font-weight: 600;
  }
  > p {
    margin-bottom: 12px;
  }
}

.buttons {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  gap: 8px;
  margin-top: 12px;
}

.cancelTip {
  flex: auto;
  width: 0;
  font-size: 13px;
}
</style>
