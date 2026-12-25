<template>
  <material-modal :show="modelValue" :title="$t('setting__sync_server_device_list_title')" width="32rem" bg-close teleport="#view" @close="$emit('update:modelValue', false)">
    <main class="modal-body scroll" :class="$style.main">
      <common-empty-state v-if="!historyDeviceList.length" compact icon="ui-computer" :message="$t('setting__sync_server_device_list_noitem')" />
      <template v-else>
        <ul>
          <li v-for="device in historyDeviceList" :key="device.id" :class="$style.item">
            <svg-icon :name="device.isMobile ? 'ui-phone' : 'ui-computer'" />
            <div :class="$style.text">
              <p :class="$style.name">{{ device.name }}</p>
              <p :class="$style.time">
                {{ device.lastConnectDate ? $t('setting__sync_server_device_list_time', { time: device.lastConnectDate }) : $t('setting__sync_server_device_list_never') }}
              </p>
            </div>
            <button type="button" class="icon-btn" :aria-label="$t('setting__sync_server_device_list_btn_remove')" @click="handleRemove(device.id)">
              <svg-icon name="ui-trash" />
            </button>
          </li>
        </ul>
        <p class="tip" :class="$style.tip">{{ $t('setting__sync_server_device_list_tips') }}</p>
      </template>
    </main>
  </material-modal>
</template>

<script>
import { watch, ref } from '@common/utils/vueTools'
import { sync } from '@renderer/store'
import { getSyncServerDevices, removeSyncServerDevice } from '@renderer/utils/ipc'
import { dateFormat } from '@common/utils/common'

export default {
  props: {
    modelValue: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['update:modelValue'],
  setup(props) {
    const historyDeviceList = ref([])

    const getList = () => {
      void getSyncServerDevices().then((list) => {
        historyDeviceList.value = list.map(d => {
          return {
            id: d.clientId,
            name: d.deviceName,
            lastConnectDate: d.lastConnectDate ? dateFormat(d.lastConnectDate) : '',
            isMobile: d.isMobile,
          }
        })
      })
    }

    watch(() => sync.server.status.devices.length, () => {
      if (!props.modelValue) return
      getList()
    })
    watch(() => props.modelValue, (val) => {
      if (!val) return
      getList()
    })

    const handleRemove = (id) => {
      void removeSyncServerDevice(id).then(getList)
    }

    return {
      historyDeviceList,
      handleRemove,
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.main {
  min-height: 60px;
}
.main > ul {
  margin: 0 -12px;
}

.item {
  display: flex;
  align-items: center;
  gap: 14px;
  min-height: 56px;
  padding: 0 8px 0 12px;
  border-radius: @radius-control;

  &:hover {
    background-color: var(--color-fill);
  }

  > :global(.svg-icon) {
    flex: none;
    width: 22px;
    height: 22px;
    color: var(--color-font-label);
  }
}

.text {
  flex: auto;
  min-width: 0;
  padding: 7px 0;
  line-height: 1.45;
}
.name {
  font-size: 14.5px;
  overflow-wrap: anywhere;
}
.time {
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  color: var(--color-font-label);
}

.tip {
  margin-top: 12px;
  font-size: 13px;
}
</style>
