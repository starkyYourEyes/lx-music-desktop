import { ref, onBeforeUnmount } from '@common/utils/vueTools'
import { calculateCenteredScrollOffset } from './utils'

export default ({ setSelectedIndex, handlePlayMusic, listRef, listItemHeight, onFocusFilter }) => {
  const isShowSearchBar = ref(false)
  const searchList = ref([])

  const handleShowSearchBar = () => {
    if (onFocusFilter?.()) return
    isShowSearchBar.value = true
  }

  const handleMusicSearchAction = ({ action, data: { index, isPlay } = {} }) => {
    isShowSearchBar.value = false
    switch (action) {
      case 'listClick':
        if (index < 0) return
        listRef.value.scrollToIndex(
          index,
          calculateCenteredScrollOffset(listRef.value?.getClientHeight?.(), listItemHeight?.value ?? 52),
          true,
          () => {
            setSelectedIndex(index)
            setTimeout(() => {
              setSelectedIndex(-1)
              if (isPlay) handlePlayMusic(index)
            }, 600)
          },
        )
        break
    }
  }

  window.key_event.on('key_mod+f_down', handleShowSearchBar)

  onBeforeUnmount(() => {
    window.key_event.off('key_mod+f_down', handleShowSearchBar)
  })

  return {
    isShowSearchBar,
    searchList,
    handleMusicSearchAction,
  }
}
