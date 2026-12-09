import { watch, shallowRef, computed, onBeforeUnmount } from '@common/utils/vueTools'
import { useMusicRowMetrics } from '@renderer/components/material/useMusicRowMetrics'

const useKeyEvent = ({ handleSelectAllData, listRef }) => {
  const keyEvent = {
    isShiftDown: false,
    isModDown: false,
  }

  const handle_key_shift_down = () => {
    keyEvent.isShiftDown ||= true
  }
  const handle_key_shift_up = () => {
    keyEvent.isShiftDown &&= false
  }
  const handle_key_mod_down = () => {
    keyEvent.isModDown ||= true
  }
  const handle_key_mod_up = () => {
    keyEvent.isModDown &&= false
  }
  const handle_key_mod_a_down = ({ event }) => {
    if (event.target.tagName == 'INPUT' || document.activeElement != listRef.value?.$el) return
    event.preventDefault()
    if (event.repeat) return
    keyEvent.isModDown = false
    handleSelectAllData()
  }

  onBeforeUnmount(() => {
    window.key_event.off('key_shift_down', handle_key_shift_down)
    window.key_event.off('key_shift_up', handle_key_shift_up)
    window.key_event.off('key_mod_down', handle_key_mod_down)
    window.key_event.off('key_mod_up', handle_key_mod_up)
    window.key_event.off('key_mod+a_down', handle_key_mod_a_down)
  })
  window.key_event.on('key_shift_down', handle_key_shift_down)
  window.key_event.on('key_shift_up', handle_key_shift_up)
  window.key_event.on('key_mod_down', handle_key_mod_down)
  window.key_event.on('key_mod_up', handle_key_mod_up)
  window.key_event.on('key_mod+a_down', handle_key_mod_a_down)

  return keyEvent
}

export default ({ listRef, list }) => {
  const selectedList = shallowRef([])
  const selectedIdSet = computed(() => new Set(selectedList.value.map(item => item.id)))

  let lastSelectIndex = -1
  const { listItemHeight, artworkSize } = useMusicRowMetrics()

  const removeAllSelect = () => {
    if (!selectedList.value.length) return
    selectedList.value = []
  }
  const handleSelectAllData = () => {
    selectedList.value = [...list.value]
  }
  const keyEvent = useKeyEvent({ listRef, handleSelectAllData })

  const handleSelectData = clickIndex => {
    if (clickIndex < 0 || clickIndex >= list.value.length) return
    if (keyEvent.isShiftDown) {
      if (selectedList.value.length && lastSelectIndex > -1) {
        if (lastSelectIndex != clickIndex) {
          let _lastSelectIndex = lastSelectIndex
          let isNeedReverse = false
          if (clickIndex < _lastSelectIndex) {
            let temp = _lastSelectIndex
            _lastSelectIndex = clickIndex
            clickIndex = temp
            isNeedReverse = true
          }
          const nextSelection = list.value.slice(_lastSelectIndex, clickIndex + 1)
          if (isNeedReverse) nextSelection.reverse()
          selectedList.value = nextSelection
        } else {
          removeAllSelect()
        }
      } else {
        selectedList.value = [list.value[clickIndex]]
        lastSelectIndex = clickIndex
      }
    } else if (keyEvent.isModDown) {
      lastSelectIndex = clickIndex
      const item = list.value[clickIndex]
      const index = selectedList.value.indexOf(item)
      if (index < 0) {
        selectedList.value = [...selectedList.value, item]
      } else {
        const nextSelection = [...selectedList.value]
        nextSelection.splice(index, 1)
        selectedList.value = nextSelection
      }
    } else if (selectedList.value.length) {
      removeAllSelect()
    }
  }

  watch(list, removeAllSelect)

  return {
    selectedList,
    selectedIdSet,
    listItemHeight,
    artworkSize,
    removeAllSelect,
    handleSelectData,
  }
}
