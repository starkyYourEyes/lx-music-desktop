import { onMounted, onBeforeUnmount } from '@common/utils/vueTools'
import { useRoute, useRouter } from '@common/utils/vueRouter'
import { setListPosition, getListPosition } from '@renderer/utils/data'
import { appSetting } from '@renderer/store/setting'
import { calculateCenteredScrollOffset } from './utils'

export default ({ props, listRef, list, listItemHeight, handleRestoreScroll }) => {
  const route = useRoute()
  const router = useRouter()
  let savePositionTimer = null

  const clearSavePositionTimer = () => {
    if (!savePositionTimer) return
    clearTimeout(savePositionTimer)
    savePositionTimer = null
  }

  const saveListPosition = () => {
    clearSavePositionTimer()
    setListPosition(props.listId, listRef.value?.getScrollTop() || 0)
  }

  const scheduleSaveListPosition = () => {
    clearSavePositionTimer()
    savePositionTimer = setTimeout(() => {
      savePositionTimer = null
      setListPosition(props.listId, listRef.value?.getScrollTop() || 0)
    }, 180)
  }

  const scrollToListIndex = (index, isAnimation, callback = () => {}) => {
    const offset = calculateCenteredScrollOffset(
      listRef.value?.getClientHeight?.(),
      listItemHeight?.value ?? 52,
    )
    const scrollPromise = listRef.value?.scrollToIndex(index, offset, isAnimation)
    if (!scrollPromise) {
      callback()
      return Promise.resolve()
    }
    return scrollPromise.then(callback).catch(() => {})
  }

  const restoreScroll = async(index, isAnimation) => {
    // console.log(index, isAnimation)
    if (!list.value.length) return
    if (index == null) {
      let location = await getListPosition(props.listId) || 0
      if (appSetting['list.isSaveScrollLocation'] && location != null) {
        listRef.value?.scrollTo(location)
      }
      return
    }

    scrollToListIndex(index, isAnimation)
  }

  onMounted(() => {
    handleRestoreScroll(route.query.scrollIndex, false)
    if (route.query.scrollIndex != null) {
      router.replace({
        path: '/list',
        query: {
          id: props.listId,
          updated: true,
        },
      })
    }
  })
  onBeforeUnmount(() => {
    saveListPosition()
  })

  return {
    saveListPosition,
    scheduleSaveListPosition,
    restoreScroll,
    scrollToListIndex,
  }
}
