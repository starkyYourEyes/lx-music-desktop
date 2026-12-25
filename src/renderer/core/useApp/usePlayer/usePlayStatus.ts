import { onBeforeUnmount, watch } from '@common/utils/vueTools'
import { sendPlayerStatus, onPlayerAction } from '@renderer/utils/ipc'
// import store from '@renderer/store'

import { loveList } from '@renderer/store/list/state'
import { addListMusics, removeListMusics, checkListExistMusic } from '@renderer/store/list/action'
import { playMusicInfo, musicInfo } from '@renderer/store/player/state'
import { throttle } from '@common/utils'
import { pause, play, playNext, playPrev } from '@renderer/core/player'
import { playProgress } from '@renderer/store/player/playProgress'
import { playbackRate } from '@renderer/store/player/playbackRate'
import { lyric } from '@renderer/store/player/lyric'

export default () => {
  // const setVisibleDesktopLyric = useCommit('setVisibleDesktopLyric')
  // const setLockDesktopLyric = useCommit('setLockDesktopLyric')
  let collect = false
  let lastStatus: LX.Player.Status['status'] = 'stoped'

  const updateCollectStatus = async() => {
    const id = playMusicInfo.musicInfo?.id
    let status = id != null && await checkListExistMusic(loveList.id, id)
    // The answer is about a song that is gone by now
    if (id != playMusicInfo.musicInfo?.id) return false
    if (collect == status) return false
    collect = status
    return true
  }

  const sendStatus = (status: LX.Player.Status['status']) => {
    lastStatus = status
    sendPlayerStatus({ status })
  }
  const handlePlay = () => {
    sendStatus('playing')
  }
  const handlePause = () => {
    sendStatus('paused')
  }
  const handleStop = () => {
    // 'stoped' takes the buttons away outside, but a song that is still there can be played again
    if (playMusicInfo.musicInfo == null) sendStatus('stoped')
    else if (lastStatus == 'playing') sendStatus('paused')
  }
  const handleError = () => {
    sendStatus('error')
  }
  const handleSetPlayInfo = async() => {
    await updateCollectStatus()
    sendPlayerStatus({
      collect,
      name: musicInfo.name,
      singer: musicInfo.singer,
      albumName: musicInfo.album,
      picUrl: musicInfo.pic ?? '',
      lyric: musicInfo.lrc ?? '',
      lyricLineText: '',
      lyricLineAllText: '',
    })
  }
  const handleSetLyric = () => {
    sendPlayerStatus({
      lyric: musicInfo.lrc ?? '',
      tlyric: musicInfo.tlrc ?? '',
      rlyric: musicInfo.rlrc ?? '',
      lxlyric: musicInfo.lxlrc ?? '',
      lyricLineText: '',
      lyricLineAllText: '',
    })
  }
  const handleSetPic = () => {
    sendPlayerStatus({
      picUrl: musicInfo.pic ?? '',
    })
  }
  const handleSetLyricLine = (text: string, line: number) => {
    let curLine = lyric.lines[line]?.extendedLyrics.join('\n') ?? ''
    sendPlayerStatus({
      lyricLineText: text,
      lyricLineAllText: curLine ? text + '\n' + curLine : text,
    })
  }
  // const handleSetTaskbarThumbnailClip = (clip) => {
  //   setTaskbarThumbnailClip(clip)
  // }
  const throttleListChange = throttle(async listIds => {
    if (!listIds.includes(loveList.id)) return
    if (await updateCollectStatus()) sendPlayerStatus({ collect })
  })
  // const updateSetting = () => {
  //   const setting = store.getters.setting
  //   buttons.lrc = setting.desktopLyric.enable
  //   buttons.lockLrc = setting.desktopLyric.isLock
  //   setButtons()
  // }
  const rTaskbarThumbarClick = onPlayerAction(async({ params: { action, data } }) => {
    switch (action) {
      case 'play':
        play()
        break
      case 'pause':
        pause()
        break
      case 'prev':
        void playPrev()
        break
      case 'next':
        void playNext()
        break
      case 'collect':
        if (!playMusicInfo.musicInfo) return
        void addListMusics(loveList.id, ['progress' in playMusicInfo.musicInfo ? playMusicInfo.musicInfo.metadata.musicInfo : playMusicInfo.musicInfo])
        if (await updateCollectStatus()) sendPlayerStatus({ collect })
        break
      case 'unCollect':
        if (!playMusicInfo.musicInfo) return
        void removeListMusics({ listId: loveList.id, ids: ['progress' in playMusicInfo.musicInfo ? playMusicInfo.musicInfo.metadata.musicInfo.id : playMusicInfo.musicInfo.id] })
        if (await updateCollectStatus()) sendPlayerStatus({ collect })
        break
      case 'seek': {
        let progress = data as number
        if (progress < 0) progress = 0
        else if (progress > playProgress.maxPlayTime) progress = playProgress.maxPlayTime
        window.app_event.setProgress(progress, 'media_session')
        break
      }
      case 'mute':
        window.app_event.setVolumeIsMute(data as boolean)
        break
      case 'volume':
        window.app_event.setVolume(data as number)
        break
      // case 'lrc':
      //   setVisibleDesktopLyric(true)
      //   updateSetting()
      //   break
      // case 'unLrc':
      //   setVisibleDesktopLyric(false)
      //   updateSetting()
      //   break
      // case 'lockLrc':
      //   setLockDesktopLyric(true)
      //   updateSetting()
      //   break
      // case 'unlockLrc':
      //   setLockDesktopLyric(false)
      //   updateSetting()
      //   break
    }
  })
  // The player lets go of its song after it has stopped, and no event tells about that
  watch(() => playMusicInfo.musicInfo, song => {
    if (song) return
    handleStop()
    void handleSetPlayInfo()
    handleSetLyric()
  })
  watch(() => playProgress.nowPlayTime, (newValue, oldValue) => {
    // console.log(playProgress.nowPlayTime, newValue, oldValue)
    // if (newValue.toFixed(2) === oldValue.toFixed(2)) return
    // console.log(playProgress.nowPlayTime)
    sendPlayerStatus({ progress: newValue })
  })
  watch(() => playProgress.maxPlayTime, (newValue) => {
    sendPlayerStatus({ duration: newValue })
  })
  watch(playbackRate, rate => {
    sendPlayerStatus({ playbackRate: rate })
  })

  window.app_event.on('play', handlePlay)
  window.app_event.on('pause', handlePause)
  window.app_event.on('stop', handleStop)
  window.app_event.on('error', handleError)
  window.app_event.on('musicToggled', handleSetPlayInfo)
  window.app_event.on('lyricUpdated', handleSetLyric)
  window.app_event.on('picUpdated', handleSetPic)
  window.app_event.on('lyricLinePlay', handleSetLyricLine)
  // window.app_event.on(eventTaskbarNames.setTaskbarThumbnailClip, handleSetTaskbarThumbnailClip)
  window.app_event.on('myListUpdate', throttleListChange)

  onBeforeUnmount(() => {
    rTaskbarThumbarClick()
    window.app_event.off('play', handlePlay)
    window.app_event.off('pause', handlePause)
    window.app_event.off('stop', handleStop)
    window.app_event.off('error', handleError)
    window.app_event.off('musicToggled', handleSetPlayInfo)
    window.app_event.off('lyricUpdated', handleSetLyric)
    window.app_event.off('picUpdated', handleSetPic)
    window.app_event.off('lyricLinePlay', handleSetLyricLine)
    // window.app_event.off(eventTaskbarNames.setTaskbarThumbnailClip, handleSetTaskbarThumbnailClip)
    window.app_event.off('myListUpdate', throttleListChange)
  })

  return async() => {
    // const setting = store.getters.setting
    // buttons.lrc = setting.desktopLyric.enable
    // buttons.lockLrc = setting.desktopLyric.isLock
    await updateCollectStatus()
    if (playMusicInfo.musicInfo == null) return
    sendPlayerStatus({
      collect,
      name: musicInfo.name,
      singer: musicInfo.singer,
      albumName: musicInfo.album,
      playbackRate: playbackRate.value,
      picUrl: musicInfo.pic ?? '',
      lyric: musicInfo.lrc ?? '',
      tlyric: musicInfo.tlrc ?? '',
      rlyric: musicInfo.rlrc ?? '',
      lxlyric: musicInfo.lxlrc ?? '',
    })
  }
}
