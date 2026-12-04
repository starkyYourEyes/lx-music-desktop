import { computed, nextTick, onBeforeUnmount, ref, watch, type Ref } from '@common/utils/vueTools'
import { LIST_IDS } from '@common/constants'
import { playInfo, playMusicInfo } from '@renderer/store/player/state'
import { tempListMeta } from '@renderer/store/list/state'

const createMusicIdentity = (musicInfo: LX.Player.PlayMusicInfo['musicInfo'] | null) => {
  if (!musicInfo) return ''
  const song = 'progress' in musicInfo ? musicInfo.metadata.musicInfo : musicInfo
  return `${song.source}:${song.id}`
}

interface ListProps {
  list: LX.Music.MusicInfo[]
  listContextId: string
  page: number
  limit: number
  total: number
  noItem: string
  loadPageForLocate?: (page: number) => Promise<void>
}

interface ScrollList {
  $el: HTMLElement
  scrollToIndex: (index: number, offset: number, animate: boolean, onScrollEnd: (result: true | 'canceled') => void) => void
}

export default ({ props, listRef, listItemHeight }: {
  props: ListProps
  listRef: Ref<ScrollList | null>
  listItemHeight: Ref<number>
}) => {
  const currentIdentity = computed(() => createMusicIdentity(playMusicInfo.musicInfo))
  const currentIndex = computed(() => currentIdentity.value
    ? props.list.findIndex(song => createMusicIdentity(song) == currentIdentity.value)
    : -1)
  const targetPage = computed(() => {
    if (!currentIdentity.value || !props.listContextId) return null
    if (currentIndex.value >= 0) return props.page
    // A queue index is only useful for paging when this is the active playlist.
    // Match the actual song again after loading; never highlight by queue index.
    if (!props.loadPageForLocate || props.limit <= 0 || playMusicInfo.isTempPlay ||
      playMusicInfo.listId != LIST_IDS.TEMP || playInfo.playerListId != LIST_IDS.TEMP ||
      tempListMeta.id != props.listContextId || playInfo.playerPlayIndex < 0 ||
      playInfo.playerPlayIndex >= props.total) return null
    const page = Math.floor(playInfo.playerPlayIndex / props.limit) + 1
    return page == props.page ? null : page
  })
  const canLocateCurrent = computed(() => !props.noItem && targetPage.value != null)
  const isLocatingCurrent = ref(false)
  const locatingCurrentIndex = ref(-1)
  const request = { generation: 0, disposed: false }
  let highlightTimer: ReturnType<typeof setTimeout> | undefined

  const clearHighlight = () => {
    clearTimeout(highlightTimer)
    highlightTimer = undefined
    locatingCurrentIndex.value = -1
  }
  const cancelLocate = () => {
    request.generation++
    isLocatingCurrent.value = false
    clearHighlight()
  }

  watch([currentIdentity, () => props.listContextId], cancelLocate, { flush: 'sync' })
  watch(() => props.list, clearHighlight, { flush: 'sync' })
  onBeforeUnmount(() => {
    request.disposed = true
    cancelLocate()
  })

  const handleLocateCurrent = async() => {
    const page = targetPage.value
    if (!canLocateCurrent.value || page == null || isLocatingCurrent.value || request.disposed) return
    const generation = ++request.generation
    const isCurrentRequest = () => !request.disposed && generation == request.generation
    isLocatingCurrent.value = true
    clearHighlight()
    try {
      if (page != props.page) await props.loadPageForLocate?.(page)
      await nextTick()
      if (!isCurrentRequest() || props.noItem) return
      const index = currentIndex.value
      const scrollList = listRef.value
      if (index < 0 || !scrollList) return
      const list = props.list
      const offset = -Math.max(0, (scrollList.$el.clientHeight - listItemHeight.value) / 2)
      await new Promise<void>(resolve => {
        scrollList.scrollToIndex(index, offset, true, result => {
          if (result === true && isCurrentRequest() && props.list === list && props.page == page && currentIndex.value == index) {
            locatingCurrentIndex.value = index
            highlightTimer = setTimeout(clearHighlight, 1600)
          }
          resolve()
        })
      })
    } catch (error) {
      console.warn('Locate current song failed:', error)
    } finally {
      if (isCurrentRequest()) isLocatingCurrent.value = false
    }
  }

  return {
    canLocateCurrent,
    isLocatingCurrent,
    locatingCurrentIndex,
    handleLocateCurrent,
    isCurrentPlayingRow: (musicInfo: LX.Music.MusicInfo) => !!currentIdentity.value && createMusicIdentity(musicInfo) == currentIdentity.value,
  }
}
