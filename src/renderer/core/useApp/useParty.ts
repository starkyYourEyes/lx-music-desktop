import type { PartyNotice } from '@common/party/player'
import type { PlaybackErrorIntent, PlaybackPauseReason, PlaybackSeekOrigin, PlaybackSelectionIntent } from '@common/storage/playback'
import { onBeforeUnmount } from '@common/utils/vueTools'
import { applyPartyState, clearPartyNotice, loadPartyState, showPartyNotice, syncPartyPlayback, updatePartyMember } from '@renderer/core/party'
import { getNextPlayMusicInfo, pause, play, playNext, playPartyMusic } from '@renderer/core/player'
import { getCurrentTime, getDuration, isEmpty, onTimeupdate, pausing } from '@renderer/plugins/player'
import { partyPlayer } from '@renderer/store/party'
import { playbackRate } from '@renderer/store/player/playbackRate'
import { playProgress, setProgress } from '@renderer/store/player/playProgress'
import { isPlay, playMusicInfo } from '@renderer/store/player/state'
import { appSetting } from '@renderer/store/setting'
import { onPartyAction } from '@renderer/utils/ipc'

const notices: Record<PartyNotice, string> = {
  host_only: '只有房主能控制播放',
  song_failed: '这首歌在本机放不出来或者不完整，会等大家一起放下一首',
  too_many_failed: '接连几首歌都放不出来，先暂停了',
  sync_failed: '刚才的操作没有同步到房间，已经回到房间的进度',
  away: '本机停下了，房间里的其他人还在听。按播放可以接着一起听',
  still_in_room: '你还在一起听的房间里，点播放栏上的耳机按钮可以接着听',
  dismissed: '房主解散了一起听的房间',
  removed: '你被房主移出了一起听的房间',
  closed: '你已经不在一起听的房间里了',
}
/** 说的是刚才的操作，看过就行 */
const BRIEF_NOTICES: PartyNotice[] = ['host_only', 'sync_failed']

const isUserSeek = (origin: PlaybackSeekOrigin) => origin == 'bar' || origin == 'hotkey' || origin == 'media_session' || origin == 'lyric'

export default () => {
  partyPlayer.bind({
    getMusic() {
      const { musicInfo } = playMusicInfo
      return musicInfo && 'progress' in musicInfo ? musicInfo.metadata.musicInfo : musicInfo
    },
    getTime: () => isEmpty() ? playProgress.nowPlayTime : getCurrentTime(),
    getDuration,
    getRate: () => playbackRate.value,
    isPlaying: () => isPlay.value && !pausing(),
    isStopped: () => window.lx.isPlayedStop,
    clearStop() { window.lx.isPlayedStop = false },
    load(musicInfo, { time, duration, isPlaying, track }) {
      playPartyMusic(musicInfo, { track, startTime: time, shouldPlay: isPlaying })
      setProgress(time, duration)
    },
    play() { play('remote') },
    pause() { pause('remote') },
    seek(time) { window.app_event.setProgress(time, 'party') },
    setRate(rate) { window.app_event.setPlaybackRate(rate ?? appSetting['player.playbackRate']) },
    playNext(reason) {
      if (reason == 'user') void playNext()
      else if (reason == 'ended') void playNext({ automatic: true, reason: 'natural_end', startReason: 'auto' })
      else if (appSetting['player.autoSkipOnError']) void playNext({ automatic: true, reason: 'error', startReason: 'auto' })
    },
    getNext: async() => getNextPlayMusicInfo(),
    send: syncPartyPlayback,
    report(input) {
      // 又跟着房间了。房间停着的话不会出声，说本机停下了的提示要在这里去掉。重新连上时补发的不算
      if (input.isAway === false && input.failedSongVersion == null) clearPartyNotice()
      updatePartyMember(input).catch(() => {})
    },
    notify(notice) { showPartyNotice(notices[notice], BRIEF_NOTICES.includes(notice)) },
    delay(callback, ms) {
      const timer = setTimeout(() => { callback() }, ms)
      return () => { clearTimeout(timer) }
    },
  })

  const handleMusicToggled = ({ startReason }: PlaybackSelectionIntent) => {
    switch (startReason) {
      case 'select':
      case 'next':
      case 'previous':
      case 'auto':
        partyPlayer.onSelect(startReason)
    }
  }
  const handlePlaying = () => {
    // 又出声了，停下、放不出来这些提示就过时了
    clearPartyNotice()
    partyPlayer.onPlaying()
  }
  const handlePause = (reason: PlaybackPauseReason) => {
    if (reason != 'remote') partyPlayer.onPause(reason == 'user' && !window.lx.isPlayedStop)
  }
  const handleStop = () => {
    partyPlayer.onPause(!window.lx.isPlayedStop)
  }
  const handleSetProgress = (time: number, origin: PlaybackSeekOrigin) => {
    if (isUserSeek(origin)) partyPlayer.onSeek(time)
  }
  const handleError = ({ recoverable }: PlaybackErrorIntent) => {
    if (!recoverable) partyPlayer.onFailed()
  }

  const removePartyAction = onPartyAction(({ params }) => {
    if (params.action == 'state') applyPartyState(params.data)
  })
  const removeTimeupdate = onTimeupdate(() => { partyPlayer.onProgress() })
  window.app_event.on('musicToggled', handleMusicToggled)
  // usePlayer 先收到这个事件，这时 isPlay 已经是真的
  window.app_event.on('play', handlePlaying)
  window.app_event.on('playbackPauseRequested', handlePause)
  window.app_event.on('stop', handleStop)
  window.app_event.on('setProgress', handleSetProgress)
  window.app_event.on('playbackError', handleError)

  onBeforeUnmount(() => {
    removePartyAction()
    removeTimeupdate()
    window.app_event.off('musicToggled', handleMusicToggled)
    window.app_event.off('play', handlePlaying)
    window.app_event.off('playbackPauseRequested', handlePause)
    window.app_event.off('stop', handleStop)
    window.app_event.off('setProgress', handleSetProgress)
    window.app_event.off('playbackError', handleError)
  })

  return loadPartyState
}
