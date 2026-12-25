import { LIST_IDS } from '@common/constants'
import { ref } from '@common/utils/vueTools'
import { pause, play, playList } from '@renderer/core/player'
import { setTempList } from '@renderer/store/list/action'
import { tempListMeta } from '@renderer/store/list/state'
import { isPlay, playInfo, playMusicInfo } from '@renderer/store/player/state'
import { toCloneable } from '@renderer/views/Recommend/utils'

export const QQ_HOME_RELATED_TEMP_LIST_ID = 'tx__qq_home_related'

/** Which of the related songs the player got. Outlives the page, like what plays. */
const installedRelatedSignature = ref('')

export const useQQHomeRecommendPlayback = ({
  relatedSongs,
  setError,
}: {
  relatedSongs: { value: LX.Music.MusicInfo_tx[] }
  setError: (message: string) => void
}) => {
  const getRelatedSignature = () => relatedSongs.value.map(song => song.id).join('|')

  const toggleCurrentPlayback = () => {
    if (isPlay.value) pause()
    else play()
  }

  const isRelatedListActive = () => {
    return playInfo.playerListId == LIST_IDS.TEMP && tempListMeta.id == QQ_HOME_RELATED_TEMP_LIST_ID
  }

  const isVisibleRelatedListActive = () => {
    return isRelatedListActive() && installedRelatedSignature.value == getRelatedSignature()
  }

  const isRelatedSongCurrent = (song: LX.Music.MusicInfo_tx) => {
    return isVisibleRelatedListActive() && playMusicInfo.musicInfo?.id == song.id
  }

  const playRelatedSong = async(index: number) => {
    const songs = relatedSongs.value
    const song = songs[index]
    if (!song) return
    try {
      if (isRelatedSongCurrent(song)) {
        toggleCurrentPlayback()
        return
      }
      const signature = getRelatedSignature()
      if (!isRelatedListActive() || installedRelatedSignature.value != signature) {
        installedRelatedSignature.value = signature
        await setTempList(QQ_HOME_RELATED_TEMP_LIST_ID, toCloneable(songs))
      }
      playList(LIST_IDS.TEMP, index)
    } catch {
      setError('播放推荐歌曲失败，请稍后重试')
    }
  }

  const toggleRelatedSongs = async() => {
    if (isVisibleRelatedListActive()) {
      toggleCurrentPlayback()
      return
    }
    await playRelatedSong(0)
  }

  return {
    playRelatedSong,
    toggleRelatedSongs,
    isRelatedSongCurrent,
    isRelatedSongsPlaying: () => isVisibleRelatedListActive() && isPlay.value,
  }
}
