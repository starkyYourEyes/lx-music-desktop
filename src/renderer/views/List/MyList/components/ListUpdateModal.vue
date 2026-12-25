<template>
  <material-modal
    :show="visible" :title="$t('list_update_modal__title')" bg-close teleport="#view"
    width="36rem" max-width="90%" max-height="min(90%, 42rem)" @close="$emit('update:visible', false)"
  >
    <main class="modal-body scroll">
      <template v-if="lists.length">
        <p class="tip" :class="$style.tip">{{ $t('list_update_modal__tips') }}</p>
        <ul :class="$style.list">
          <li v-for="list in lists" :key="list.id" :class="$style.row">
            <div :class="$style.text">
              <p :class="$style.name"><span>{{ list.name }}</span><span class="no-select badge badge-theme-tertiary">{{ list.source }}</span></p>
              <p :class="$style.detail" role="status">{{ getStatusText(list.id) }}</p>
            </div>
            <base-checkbox
              :id="`list_auto_update_${list.id}`" :model-value="updateInfo[list.id]?.isAutoUpdate == true"
              :label="$t('list_update_modal__auto_update')" @change="handleChangeAutoUpdate(list, $event)"
            />
            <button
              type="button" class="icon-btn" :disabled="fetchingListStatus[list.id]"
              :aria-label="$t('list_update_modal__update')" @click="handleUpdate(list)"
            >
              <svg-icon name="ui-sync" :class="{ turning: fetchingListStatus[list.id] }" />
            </button>
          </li>
        </ul>
      </template>
      <common-empty-state v-else compact :message="$t('list_update_modal__empty')" :detail="$t('list_update_modal__empty_detail')" />
    </main>
  </material-modal>
</template>

<script>
import { computed, ref, watch } from '@common/utils/vueTools'
import { userLists, fetchingListStatus, listUpdateTimes } from '@renderer/store/list/state'
import handleSyncSourceList from '@renderer/store/list/syncSourceList'
import musicSdk from '@renderer/utils/musicSdk'
import { getListUpdateInfo, setListAutoUpdate } from '@renderer/utils/data'
import { useI18n } from '@root/lang'

export default {
  props: {
    visible: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['update:visible'],
  setup(props) {
    const t = useI18n()
    const lists = computed(() => userLists.filter(l => !l.id.startsWith('platform:') && !!l.source && !!musicSdk[l.source]?.songList))
    const updateInfo = ref({})
    const failed = ref({})

    // Every change gives a new object, so ask for it again each time.
    watch(() => props.visible, visible => {
      if (!visible) return
      failed.value = {}
      void getListUpdateInfo().then((listUpdateInfo) => { updateInfo.value = listUpdateInfo })
    }, { immediate: true })

    const getStatusText = id => {
      if (fetchingListStatus[id]) return t('list_update_modal__updating')
      if (failed.value[id]) return t('list_update_modal__failed')
      return listUpdateTimes[id] ? t('list_update_modal__updated', { time: listUpdateTimes[id] }) : t('list_update_modal__never')
    }

    const handleUpdate = async(targetListInfo) => {
      failed.value[targetListInfo.id] = false
      try {
        await handleSyncSourceList(targetListInfo)
      } catch {
        failed.value[targetListInfo.id] = true
      }
    }

    const handleChangeAutoUpdate = (list, enable) => {
      void setListAutoUpdate(list.id, enable)
    }

    return {
      lists,
      updateInfo,
      fetchingListStatus,
      getStatusText,
      handleUpdate,
      handleChangeAutoUpdate,
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.tip {
  margin-bottom: 8px;
  font-size: 13px;
}

.list {
  margin: 0 -12px;
}

.row {
  display: flex;
  align-items: center;
  gap: 16px;
  min-height: 56px;
  padding: 0 8px 0 12px;
  border-radius: @radius-control;
  font-size: 13.5px;

  &:hover {
    background-color: var(--color-fill);
  }
}

.text {
  flex: auto;
  min-width: 0;
  line-height: 1.4;
}

.name {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 14.5px;

  > span:first-child {
    min-width: 0;
    .mixin-ellipsis-1();
  }
}

.detail {
  color: var(--color-font-label);
  font-size: 12.5px;
  .mixin-ellipsis-1();
}
</style>
