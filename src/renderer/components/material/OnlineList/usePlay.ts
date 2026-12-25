// import { useCommit } from '@common/utils/vueTools'
import { defaultList } from '@renderer/store/list/state'
import { getListMusics, addListMusics } from '@renderer/store/list/action'
import { addTempPlayList } from '@renderer/store/player/action'
import { appSetting, updateSetting } from '@renderer/store/setting'
import { onBeforeUnmount, type Ref } from '@common/utils/vueTools'
import { dialog } from '@renderer/plugins/Dialog'
import { playList, playMusicByInfo } from '@renderer/core/player'
import { addToPartyQueue } from '@renderer/core/party'
import { partyPlayer } from '@renderer/store/party'
import { LIST_IDS } from '@common/constants'
import { retainMusicList } from '@renderer/store/list/listManage/state'

const wait = async(ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export default ({ selectedList, props, removeAllSelect, emit }: {
  selectedList: Ref<LX.Music.MusicInfo[]>
  props: {
    list: LX.Music.MusicInfo[]
    directListPlay?: boolean
    confirmListPlay?: boolean
    listContextId?: string
  }
  removeAllSelect: () => void
  emit: (event: 'show-menu' | 'play-list' | 'togglePage', ...args: any[]) => void
}) => {
  let clickTime = 0
  let clickIndex = -1
  const confirmation = { pending: false }
  let disposed = false
  onBeforeUnmount(() => { disposed = true })

  const handlePlayMusic = async(index: number, single: boolean) => {
    let targetSong = props.list[index]
    if (!targetSong) return
    if (props.directListPlay) {
      emit('play-list', index)
      return
    }
    // 放不了就不用加到试听列表
    if (partyPlayer.handleSelect()) return
    const release = retainMusicList(defaultList.id)
    try {
      if (selectedList.value.length && !single) {
        await addListMusics(defaultList.id, [...selectedList.value])
        removeAllSelect()
      } else {
        await addListMusics(defaultList.id, [targetSong])
      }

      for (let i = 0; i < 5; i++) {
        const defaultListMusics = await getListMusics(defaultList.id)
        const targetIndex = defaultListMusics.findIndex(s => s.id === targetSong.id)
        if (targetIndex > -1) {
          playList(defaultList.id, targetIndex)
          return
        }
        await wait(20)
      }

      playMusicByInfo(targetSong)
    } finally { release() }
  }

  const handlePlayMusicLater = (index: number, single: boolean) => {
    if (selectedList.value.length && !single) {
      addTempPlayList(selectedList.value.map(s => ({ listId: LIST_IDS.PLAY_LATER, musicInfo: s })))
      removeAllSelect()
    } else {
      addTempPlayList([{ listId: LIST_IDS.PLAY_LATER, musicInfo: props.list[index] }])
    }
  }

  const handlePlayMusicNext = (index: number, single: boolean) => {
    const musicInfos = selectedList.value.length && !single ? selectedList.value : [props.list[index]]
    addTempPlayList(musicInfos.map(musicInfo => ({ listId: LIST_IDS.PLAY_LATER, musicInfo, isTop: true })))
    if (musicInfos === selectedList.value) removeAllSelect()
  }

  const handleAddToPartyQueue = (index: number) => {
    void addToPartyQueue(selectedList.value.length ? selectedList.value : [props.list[index]])
    removeAllSelect()
  }

  const handleDoubleClickPlay = async(index: number) => {
    const targetSong = props.list[index]
    if (!targetSong || confirmation.pending || disposed) return
    if (!props.confirmListPlay) {
      if (props.directListPlay === true || appSetting['list.isClickPlayList']) emit('play-list', index)
      else await handlePlayMusic(index, true)
      return
    }

    let switchList = appSetting['list.isClickPlayList']
    if (appSetting['list.isShowPlayListConfirm'] !== false) {
      const list = props.list
      const contextId = props.listContextId
      confirmation.pending = true
      try {
        const result = await dialog.confirmWithCheckbox({
          message: window.i18n.t('list_play_confirm_message'),
          confirmButtonText: window.i18n.t('list_play_confirm_yes'),
          cancelButtonText: window.i18n.t('list_play_confirm_no'),
          checkboxLabel: window.i18n.t('list_play_confirm_remember'),
        })
        // A delayed answer must not start playback after leaving or changing the list.
        if (disposed || props.list !== list || props.listContextId != contextId ||
          props.list[index]?.id != targetSong.id || props.list[index]?.source != targetSong.source) return
        switchList = result.confirmed
        if (result.checked) {
          updateSetting({
            'list.isShowPlayListConfirm': false,
            'list.isClickPlayList': switchList,
          })
        }
      } finally { confirmation.pending = false }
    }

    if (switchList) emit('play-list', index)
    else playMusicByInfo(targetSong, { clearTempList: false })
  }

  const doubleClickPlay = async(index: number) => {
    if (
      window.performance.now() - clickTime > 400 ||
      clickIndex !== index
    ) {
      clickTime = window.performance.now()
      clickIndex = index
      return
    }
    clickTime = 0
    clickIndex = -1
    return handleDoubleClickPlay(index)
  }

  return {
    handlePlayMusic,
    handlePlayMusicLater,
    handlePlayMusicNext,
    handleAddToPartyQueue,
    doubleClickPlay,
  }
}
