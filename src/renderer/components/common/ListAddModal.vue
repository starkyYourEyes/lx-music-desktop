<template>
  <material-modal :show="show" :title="$t(isMove ? 'list_add__title_move' : 'list_add__title_add')" width="26rem" max-height="96%" :bg-close="bgClose" :teleport="teleport" @close="handleClose">
    <common-list-picker :key="openCount" :songs="songs" :exclude-list-id="excludeListId" :from-list-id="fromListId" :is-move="isMove" @done="handleClose" />
  </material-modal>
</template>

<script>
import { ref, shallowRef, watch } from '@common/utils/vueTools'

export default {
  props: {
    show: {
      type: Boolean,
      default: false,
    },
    musicInfo: {
      type: [Object, null],
      required: true,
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
  emits: ['update:show'],
  setup(props, { emit }) {
    // The song it was opened for, even if the player goes on to the next one.
    const songs = shallowRef([])
    const openCount = ref(0)

    watch(() => props.show, show => {
      if (!show) return
      const { musicInfo } = props
      songs.value = musicInfo ? ['progress' in musicInfo ? musicInfo.metadata.musicInfo : musicInfo] : []
      openCount.value++
    }, { immediate: true })

    return {
      songs,
      openCount,
      handleClose() {
        emit('update:show', false)
      },
    }
  },
}
</script>
