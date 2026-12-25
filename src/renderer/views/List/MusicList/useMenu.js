import { computed, ref, shallowReactive, reactive, nextTick } from '@common/utils/vueTools'
import { getMFDetailPage } from '@common/musicFree'
import musicSdk from '@renderer/utils/musicSdk'
import { useI18n } from '@renderer/plugins/i18n'
import { hasDislike } from '@renderer/core/dislikeList'
import { canAddToPartyQueue, party } from '@renderer/store/party'
import { LIST_IDS } from '@common/constants'

// What a list or a song can never do is left out of the menu. `disabled` alone is for what it cannot do now.
const offer = isPossible => ({ disabled: !isPossible, hide: !isPossible })

export default ({
  props,
  likedCopyProvider, // 当前账号的平台"我喜欢"复制返回平台，其他列表为 null
  canStartPlayback,
  canOpenPrimaryDownload,
  emit,

  handleShowDownloadModal,
  handlePlayMusic,
  handlePlayMusicLater,
  handlePlayMusicNext,
  handleAddToPartyQueue,
  handleSearch,
  handleShowMusicToggleModal,
  handleShowMusicAddModal,
  handleShowMusicMoveModal,
  handleShowSortModal,
  handleOpenMusicDetail,
  handleCopyName,
  handleDislikeMusic,
  handleRemoveMusic,
}) => {
  const itemMenuControl = reactive({
    play: true,
    playLater: true,
    copyName: true,
    addTo: true,
    moveTo: true,
    sort: true,
    toggleSource: true,
    download: true,
    search: true,
    dislike: true,
    remove: true,
    sourceDetail: true,
  })
  const t = useI18n()
  const menuLocation = shallowReactive({ x: 0, y: 0 })
  const isShowItemMenu = ref(false)

  const menus = computed(() => {
    return [
      { name: t('list__play'), action: 'play', disabled: !itemMenuControl.play },
      { name: t('list__play_next'), action: 'playNext', disabled: !itemMenuControl.play },
      { name: t('list__play_later'), action: 'playLater', disabled: !itemMenuControl.playLater },
      { name: t('list__party_queue'), action: 'partyQueue', disabled: !itemMenuControl.playLater || !canAddToPartyQueue.value, hide: !party.room },

      { name: t('list__add_to'), action: 'addTo', disabled: !itemMenuControl.addTo },
      { name: t('list__move_to'), action: 'moveTo', ...offer(itemMenuControl.moveTo) },
      { name: t('list__sort'), action: 'sort', ...offer(itemMenuControl.sort) },
      { name: t('list__download'), action: 'download', disabled: !itemMenuControl.download },

      { name: t('list__toggle_source'), action: 'toggleSource', ...offer(itemMenuControl.toggleSource) },
      { name: t('list__copy_name'), action: 'copyName', disabled: !itemMenuControl.copyName },
      { name: t('list__search'), action: 'search', disabled: !itemMenuControl.search },
      { name: t('list__source_detail'), action: 'sourceDetail', ...offer(itemMenuControl.sourceDetail) },

      { name: t('list__dislike'), action: 'dislike', disabled: !itemMenuControl.dislike },
      { name: t('list__remove'), action: 'remove', ...offer(itemMenuControl.remove) },
    ]
  })

  const showMenu = (event, musicInfo) => {
    const isWebDAVList = props.listId == LIST_IDS.WEBDAV
    const isReadOnly = isWebDAVList || props.listId.startsWith('platform:')
    // 平台"我喜欢"复制只开放删除，其他写操作仍然禁用
    const canRemove = !isReadOnly || !!likedCopyProvider?.value
    itemMenuControl.sourceDetail = musicInfo.source == 'mf'
      ? !!getMFDetailPage(musicInfo)
      : !!musicSdk[musicInfo.source]?.getMusicDetailPageUrl
    // itemMenuControl.play =
    //   itemMenuControl.playLater =
    itemMenuControl.download = !isWebDAVList && canOpenPrimaryDownload(musicInfo.source)
    itemMenuControl.play = itemMenuControl.playLater = canStartPlayback(musicInfo.source)
    itemMenuControl.moveTo = !isReadOnly
    itemMenuControl.sort = !isReadOnly
    itemMenuControl.toggleSource = !isReadOnly && musicInfo.source != 'mf'
    itemMenuControl.remove = canRemove

    itemMenuControl.dislike = !hasDislike(musicInfo)

    menuLocation.x = event.pageX
    menuLocation.y = event.pageY

    if (isShowItemMenu.value) return

    emit('show-menu')
    nextTick(() => {
      isShowItemMenu.value = true
    })
  }

  const hideMenu = () => {
    isShowItemMenu.value = false
  }

  const menuClick = (action, index) => {
    // console.log(action)
    hideMenu()
    if (!action) return
    if (props.listId.startsWith('platform:') && ['moveTo', 'sort', 'toggleSource', 'remove'].includes(action.action)) {
      if (action.action != 'remove' || !likedCopyProvider?.value) return
    }
    switch (action.action) {
      case 'play':
        handlePlayMusic(index)
        break
      case 'playNext':
        handlePlayMusicNext(index)
        break
      case 'playLater':
        handlePlayMusicLater(index)
        break
      case 'partyQueue':
        handleAddToPartyQueue(index)
        break
      case 'copyName':
        handleCopyName(index)
        break
      case 'addTo':
        handleShowMusicAddModal(index)
        break
      case 'moveTo':
        handleShowMusicMoveModal(index)
        break
      case 'sort':
        handleShowSortModal(index)
        break
      case 'toggleSource':
        handleShowMusicToggleModal(index)
        break
      case 'download':
        handleShowDownloadModal(index)
        break
      case 'search':
        handleSearch(index)
        break
      case 'dislike':
        handleDislikeMusic(index)
        break
      case 'remove':
        handleRemoveMusic(index)
        break
      case 'sourceDetail':
        handleOpenMusicDetail(index)
    }
  }

  return {
    menus,
    menuLocation,
    isShowItemMenu,
    showMenu,
    menuClick,
  }
}
