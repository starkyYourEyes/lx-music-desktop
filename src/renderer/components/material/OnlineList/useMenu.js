import { computed, ref, reactive, nextTick } from '@common/utils/vueTools'
import { getMFDetailPage } from '@common/musicFree'
import musicSdk from '@renderer/utils/musicSdk'
import { useI18n } from '@renderer/plugins/i18n'
import { hasDislike } from '@renderer/core/dislikeList'
import { canAddToPartyQueue, party } from '@renderer/store/party'

// What a list or a song can never do is left out of the menu. `disabled` alone is for what it cannot do now.
const offer = isPossible => ({ disabled: !isPossible, hide: !isPossible })

export default ({
  props,
  canStartPlayback,
  canOpenPrimaryDownload,
  emit,

  handleShowDownloadModal,
  handlePlayMusic,
  handlePlayMusicLater,
  handlePlayMusicNext,
  handleAddToPartyQueue,
  handleSearch,
  handleShowMusicAddModal,
  handleOpenMusicDetail,
  handleDislikeMusic,
}) => {
  const itemMenuControl = reactive({
    play: true,
    addTo: true,
    playLater: true,
    download: true,
    search: true,
    sourceDetail: true,
    dislike: true,
    uploadToWebDAV: false,
  })
  const t = useI18n()
  const menuLocation = reactive({ x: 0, y: 0 })
  const isShowItemMenu = ref(false)

  const menus = computed(() => {
    return [
      { name: t('list__play'), action: 'play', disabled: !itemMenuControl.play },
      { name: t('list__play_next'), action: 'playNext', disabled: !itemMenuControl.play },
      { name: t('list__play_later'), action: 'playLater', disabled: !itemMenuControl.playLater },
      { name: t('list__party_queue'), action: 'partyQueue', disabled: !itemMenuControl.playLater || !canAddToPartyQueue.value, hide: !party.room },

      { name: t('list__add_to'), action: 'addTo', disabled: !itemMenuControl.addTo },
      { name: t('list__download'), action: 'download', disabled: !itemMenuControl.download },
      { name: t('local_music__upload_action'), action: 'uploadToWebDAV', ...offer(itemMenuControl.uploadToWebDAV) },

      { name: t('list__search'), action: 'search', disabled: !itemMenuControl.search },
      { name: t('list__source_detail'), action: 'sourceDetail', ...offer(itemMenuControl.sourceDetail) },

      { name: t('list__dislike'), action: 'dislike', disabled: !itemMenuControl.dislike },
    ]
  })

  const showMenu = (event, musicInfo) => {
    itemMenuControl.sourceDetail = musicInfo.source == 'mf'
      ? !!getMFDetailPage(musicInfo)
      : !!musicSdk[musicInfo.source]?.getMusicDetailPageUrl
    // this.listMenu.itemMenuControl.play =
    //   this.listMenu.itemMenuControl.playLater =
    itemMenuControl.download = canOpenPrimaryDownload(musicInfo.source)
    itemMenuControl.uploadToWebDAV = props.localMusicUpload && musicInfo.source == 'local'

    itemMenuControl.dislike = !hasDislike(musicInfo)

    if (props.checkApiSource) {
      itemMenuControl.playLater =
      itemMenuControl.play =
        canStartPlayback(musicInfo.source)
    }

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

    switch (action.action) {
      case 'download':
        handleShowDownloadModal(index)
        break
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
      case 'search':
        handleSearch(index)
        break
      case 'addTo':
        handleShowMusicAddModal(index)
        break
      case 'uploadToWebDAV':
        emit('upload-webdav', index)
        break
      case 'sourceDetail':
        handleOpenMusicDetail(index)
        break
      case 'dislike':
        handleDislikeMusic(index)
        break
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
