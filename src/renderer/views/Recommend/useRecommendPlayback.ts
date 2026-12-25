import { LIST_IDS } from '@common/constants'
import { useRoute, useRouter } from '@common/utils/vueRouter'
import { isPlay, playInfo, playMusicInfo } from '@renderer/store/player/state'
import { tempListMeta } from '@renderer/store/list/state'
import { setTempList } from '@renderer/store/list/action'
import { enterPrivateFmMode } from '@renderer/store/privateFm/action'
import { isLoadingPrivateFm, isPrivateFmMode } from '@renderer/store/privateFm/state'
import { playDailyRecommend } from '@renderer/store/dailyRecommend/action'
import { isDailyRecommendPlayingList, isLoadingDailyRecommend } from '@renderer/store/dailyRecommend/state'
import { pause, play, playList } from '@renderer/core/player'
import { usePlaylistPlayback } from '@renderer/views/songList/usePlaylistPlayback'
import { HOME_SIMILAR_SONGS_TEMP_LIST_ID, HOME_STYLE_SONGS_TEMP_LIST_ID } from './constants'
import { toCloneable } from './utils'
import type { RecommendCard } from './types'

export const useRecommendPlayback = ({
  homeStyleSongs,
  homeSimilarSongs,
  setError,
}: {
  homeStyleSongs: { value: LX.Music.MusicInfoOnline[] }
  homeSimilarSongs: { value: LX.Music.MusicInfoOnline[] }
  /** Takes a sentence for the listener. What went wrong exactly goes to the log. */
  setError: (message: string) => void
}) => {
  const route = useRoute()
  const router = useRouter()
  const { getPlayState, isLoading, togglePlaylist } = usePlaylistPlayback()

  const isPrivateFmPlaying = () => isPrivateFmMode.value && isPlay.value
  const isDailyRecommendPlaying = () => isDailyRecommendPlayingList.value && isPlay.value
  const isSongSectionPlayingList = (tempListId: string) => playInfo.playerListId == LIST_IDS.TEMP && tempListMeta.id == tempListId
  const isStyleSongsPlaying = () => isSongSectionPlayingList(HOME_STYLE_SONGS_TEMP_LIST_ID) && isPlay.value
  const isHomeSongsPlaying = () => isSongSectionPlayingList(HOME_SIMILAR_SONGS_TEMP_LIST_ID) && isPlay.value

  const isSongSectionSongCurrent = (tempListId: string, song: LX.Music.MusicInfoOnline) => {
    return isSongSectionPlayingList(tempListId) && playMusicInfo.musicInfo?.id == song.id
  }
  const isStyleSongCurrent = (song: LX.Music.MusicInfoOnline) => isSongSectionSongCurrent(HOME_STYLE_SONGS_TEMP_LIST_ID, song)
  const isHomeSongCurrent = (song: LX.Music.MusicInfoOnline) => isSongSectionSongCurrent(HOME_SIMILAR_SONGS_TEMP_LIST_ID, song)

  const handleToggleDailyRecommend = async() => {
    if (isDailyRecommendPlaying()) {
      pause()
      return
    }
    if (isDailyRecommendPlayingList.value) {
      play()
      return
    }
    if (isLoadingDailyRecommend.value) return
    try {
      await playDailyRecommend()
    } catch (error) {
      console.warn('Play daily recommend failed:', error)
      setError('每日推荐播放失败，请稍后重试')
    }
  }

  const handleTogglePrivateFm = async() => {
    if (isPrivateFmPlaying()) {
      pause()
      return
    }
    if (isPrivateFmMode.value) {
      play()
      return
    }
    if (isLoadingPrivateFm.value) return
    try {
      await enterPrivateFmMode()
    } catch (error) {
      console.warn('Play private FM failed:', error)
      setError('私人 FM 播放失败，请稍后重试')
    }
  }

  const handleToggleSongSection = async(tempListId: string, songs: { value: LX.Music.MusicInfoOnline[] }) => {
    if (!songs.value.length) return
    if (isSongSectionPlayingList(tempListId)) {
      if (isPlay.value) pause()
      else play()
      return
    }

    await setTempList(tempListId, toCloneable(songs.value))
    playList(LIST_IDS.TEMP, 0)
  }

  const handlePlaySongSection = async(tempListId: string, songs: { value: LX.Music.MusicInfoOnline[] }, index = 0) => {
    if (!songs.value.length) return
    if (isSongSectionPlayingList(tempListId) && playMusicInfo.musicInfo?.id == songs.value[index]?.id) {
      if (isPlay.value) pause()
      else play()
      return
    }

    await setTempList(tempListId, toCloneable(songs.value))
    playList(LIST_IDS.TEMP, Math.max(0, Math.min(index, songs.value.length - 1)))
  }

  const handleToggleStyleSongs = async() => handleToggleSongSection(HOME_STYLE_SONGS_TEMP_LIST_ID, homeStyleSongs)
  const handleToggleHomeSongs = async() => handleToggleSongSection(HOME_SIMILAR_SONGS_TEMP_LIST_ID, homeSimilarSongs)
  const handlePlayStyleSongs = async(index = 0) => handlePlaySongSection(HOME_STYLE_SONGS_TEMP_LIST_ID, homeStyleSongs, index)
  const handlePlayHomeSongs = async(index = 0) => handlePlaySongSection(HOME_SIMILAR_SONGS_TEMP_LIST_ID, homeSimilarSongs, index)

  const openDetail = async({ source, id, name, img }: Pick<RecommendCard, 'source' | 'id' | 'name' | 'img'>) => router.push({
    path: '/songList/detail',
    query: {
      source,
      id,
      name,
      picUrl: img,
      fromName: route.name as string,
    },
  })

  const handleOpenCard = async(card: RecommendCard) => {
    // There is no page with its songs: they come one after the other.
    if (card.isPrivateFm) await handleTogglePrivateFm()
    else await openDetail(card)
  }

  const handleOpenChart = (chart: LX.Netease.HomeChart) => {
    if (!chart.isSales) void openDetail(chart)
  }

  const isCardPlaying = (card: RecommendCard) => {
    if (card.isPrivateFm) return isPrivateFmPlaying()
    if (card.isDailyRecommend) return isDailyRecommendPlaying()
    return getPlayState(card.id, card.source) == 'playing'
  }

  const isCardLoading = (card: RecommendCard) => {
    return !card.isPrivateFm && !card.isDailyRecommend && isLoading(card.id, card.source)
  }

  const getCardPlayLabel = (card: RecommendCard) => `${isCardPlaying(card) ? '暂停' : '播放'}${card.name}`

  const handleToggleCardPlay = async(card: RecommendCard) => {
    if (card.isPrivateFm) await handleTogglePrivateFm()
    else if (card.isDailyRecommend) await handleToggleDailyRecommend()
    else await togglePlaylist(card.id, card.source)
  }

  const handleShowAll = () => {
    void router.push({
      path: '/recommend',
      query: {
        category: 'playlists',
      },
    })
  }

  return {
    isStyleSongsPlaying,
    isHomeSongsPlaying,
    isStyleSongCurrent,
    isHomeSongCurrent,
    isCardPlaying,
    isCardLoading,
    getCardPlayLabel,
    handleToggleCardPlay,
    handleToggleStyleSongs,
    handleToggleHomeSongs,
    handlePlayStyleSongs,
    handlePlayHomeSongs,
    handleOpenCard,
    handleOpenChart,
    handleShowAll,
  }
}
