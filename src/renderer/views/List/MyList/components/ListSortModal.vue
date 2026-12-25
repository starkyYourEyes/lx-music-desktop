<template>
  <material-modal
    :show="visible" :title="$t('list_sort_modal__title', { name: listName })" teleport="#view" bg-close
    width="30rem" max-width="90%" max-height="90%" @close="closeModal" @after-leave="handleAfterLeave"
  >
    <main class="modal-body scroll">
      <section role="radiogroup" aria-labelledby="list_sort_modal_field">
        <h3 id="list_sort_modal_field" :class="$style.title">{{ $t('list_sort_modal_by_field') }}</h3>
        <div :class="$style.options">
          <base-checkbox
            v-for="field in fields" :id="`list_sort_modal_field_${field.id}`" :key="field.id" v-model="sortField" :class="$style.option"
            name="list_sort_modal_field" need :value="field.value" :label="$t(field.label)" :disabled="sortType == 'random'"
          />
        </div>
      </section>
      <section role="radiogroup" aria-labelledby="list_sort_modal_type">
        <h3 id="list_sort_modal_type" :class="$style.title">{{ $t('list_sort_modal_by_type') }}</h3>
        <div :class="$style.options">
          <base-checkbox
            v-for="type in types" :id="`list_sort_modal_type_${type.value}`" :key="type.value" v-model="sortType" :class="$style.option"
            name="list_sort_modal_type" need :value="type.value" :label="$t(type.label)"
          />
        </div>
      </section>
      <p class="tip" :class="$style.tip">{{ $t('list_sort_modal__tip') }}</p>
    </main>
    <template #footer>
      <button type="button" class="pill-btn" @click="closeModal">{{ $t('btn_cancel') }}</button>
      <button type="button" class="pill-btn primary" :disabled="!canSort" @click="handleSort">{{ $t('btn_confirm') }}</button>
    </template>
  </material-modal>
</template>

<script>
import { ref, computed, watch, onBeforeUnmount } from '@common/utils/vueTools'
import { retainMusicList } from '@renderer/store/list/listManage/state'
import { getListMusics, updateListMusicsPosition } from '@renderer/store/list/action'
import { useListName } from '../listName'

const fields = [
  { id: 'name', value: 'name', label: 'list_sort_modal_by_name' },
  { id: 'singer', value: 'singer', label: 'list_sort_modal_by_singer' },
  { id: 'album', value: 'albumName', label: 'list_sort_modal_by_album' },
  { id: 'time', value: 'interval', label: 'list_sort_modal_by_time' },
  { id: 'source', value: 'source', label: 'list_sort_modal_by_source' },
]
const types = [
  { value: 'up', label: 'list_sort_modal_by_up' },
  { value: 'down', label: 'list_sort_modal_by_down' },
  { value: 'random', label: 'list_sort_modal_by_random' },
]

export default {
  props: {
    visible: {
      type: Boolean,
      default: false,
    },
    listInfo: { // { id: '', name: '' }
      type: Object,
      required: true,
    },
  },
  emits: ['update:visible'],
  setup(props, { emit }) {
    let releaseList = () => {}
    watch(() => [props.visible, props.listInfo.id], ([visible, id]) => {
      releaseList()
      releaseList = visible ? retainMusicList(id) : () => {}
    }, { immediate: true, flush: 'sync' })
    onBeforeUnmount(() => { releaseList() })
    const sortField = ref('')
    const sortType = ref('')
    const canSort = computed(() => !!sortType.value && (!!sortField.value || sortType.value == 'random'))
    const closeModal = () => {
      emit('update:visible', false)
    }
    const handleAfterLeave = () => {
      sortField.value = ''
      sortType.value = ''
    }
    const handleSort = async() => {
      if (!canSort.value) return
      const release = retainMusicList(props.listInfo.id)
      try {
        let list = [...(await getListMusics(props.listInfo.id))]
        list = await window.lx.worker.main.sortListMusicInfo(list, sortType.value, sortField.value, window.i18n.locale)

        closeModal()
        await updateListMusicsPosition({ listId: props.listInfo.id, position: 0, ids: list.map(m => m.id) })
      } finally { release() }
    }

    return {
      fields,
      types,
      sortField,
      sortType,
      canSort,
      closeModal,
      handleSort,
      handleAfterLeave,
      listName: useListName(props),
    }
  },
}
</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.title {
  margin-bottom: 4px;
  font-size: 13px;
  font-weight: 550;
  color: var(--color-font-label);
}

.options {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin: 0 -10px 14px;
  font-size: 14px;
}

// The whole field of an option can be clicked, not only its text.
.option label {
  height: 36px;
  padding: 0 10px;
  border-radius: @radius-control;
  cursor: pointer;
}
.option input:not([disabled]) + label:hover {
  background-color: var(--color-fill);
}

.tip {
  font-size: 13px;
}
</style>
