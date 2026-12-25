import { ref } from '@common/utils/vueTools'
import { togglePlay } from '@renderer/core/player'
import { dialog } from '@renderer/plugins/Dialog'
import { getTempListPlayState } from '@renderer/store/player/listState'
import { getTempListId, playSongListDetail } from './Detail/action'

// Of all cards and pages: a playlist can be in several places.
const loadingId = ref('')

/** Plays playlists of the platforms from their cards and from their pages. A second press pauses. */
export const usePlaylistPlayback = () => {
  const getPlayState = (id: string, source: LX.OnlineSource) => getTempListPlayState(getTempListId(id, source))

  /** Its first songs are on their way. The rest follows while they play. */
  const isLoading = (id: string, source: LX.OnlineSource) =>
    loadingId.value == getTempListId(id, source) && getPlayState(id, source) == 'none'

  /** `list` saves loading the songs that are on the page already. */
  const togglePlaylist = async(id: string, source: LX.OnlineSource, list?: LX.Music.MusicInfoOnline[]) => {
    if (getPlayState(id, source) != 'none') {
      togglePlay()
      return
    }
    if (isLoading(id, source)) return
    const listId = loadingId.value = getTempListId(id, source)
    try {
      await playSongListDetail(id, source, list)
    } catch (error) {
      console.log(error)
      if (getPlayState(id, source) == 'none') void dialog({ message: window.i18n.t('songlist__play_failed') })
    } finally {
      if (loadingId.value == listId) loadingId.value = ''
    }
  }

  return { getPlayState, isLoading, togglePlaylist }
}
