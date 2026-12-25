<template>
  <material-modal :show="show" :title="$t(isMove ? 'list_add__title_move' : 'list_add__title_add')" width="26rem" max-height="96%" :bg-close="bgClose" :teleport="teleport" @close="handleClose">
    <common-list-picker :key="openCount" :songs="songs" :exclude-list-id="excludeListId" :from-list-id="fromListId" :is-move="isMove" @done="handleDone" />
  </material-modal>
</template>

<script>
import { ref, shallowRef, toRaw, watch } from '@common/utils/vueTools'

export default {
  props: {
    show: {
      type: Boolean,
      default: false,
    },
    musicList: {
      type: Array,
      default() {
        return []
      },
    },
    bgClose: {
      type: Boolean,
      default: true,
    },
    excludeListId: {
      type: Array,
      default() {
        return []
      },
    },
    fromListId: {
      type: String,
      default: null,
    },
    isMove: {
      type: Boolean,
      default: false,
    },
    teleport: {
      type: String,
      default: '#root',
    },
  },
  emits: ['update:show', 'confirm'],
  setup(props, { emit }) {
    const songs = shallowRef([])
    const openCount = ref(0)

    watch(() => props.show, show => {
      if (!show) return
      songs.value = toRaw(props.musicList).map(item => 'progress' in item ? item.metadata.musicInfo : item)
      openCount.value++
    }, { immediate: true })

    const handleClose = () => {
      emit('update:show', false)
    }
    return {
      songs,
      openCount,
      handleClose,
      handleDone() {
        handleClose()
        emit('confirm')
      },
    }
  },
}
</script>
