import { LIST_IDS } from '@common/constants'
import { reactive } from '@common/utils/vueTools'
import { useI18n } from '@root/lang'
import { pause, play, playList } from '@renderer/core/player'
import { setTempList } from '@renderer/store/list/action'
import { tempListMeta } from '@renderer/store/list/state'
import { isPlay, playInfo, playMusicInfo } from '@renderer/store/player/state'
import { toCloneable } from '@renderer/views/Recommend/utils'
import { isRecommendationEnabled } from '@renderer/core/features/recommendationAccess'

type SectionName = 'public' | 'daily' | 'style' | 'fm'

const sectionTempListIds: Record<SectionName, string> = {
  public: 'kg__recommend_rank',
  daily: 'kg__daily_recommend',
  style: 'kg__style_recommend',
  fm: 'kg__private_fm',
}

const sectionNameKeys = {
  public: 'kugou_recommend_rank_title',
  daily: 'kugou_recommend_daily_title',
  style: 'kugou_recommend_style_title',
  fm: 'kugou_recommend_fm_title',
} as const

/** Which songs of a section the player got. Outlives the page, like what plays. */
const installedSignatures = reactive(new Map<SectionName, string>())

export const useKugouRecommendPlayback = ({
  publicSongs,
  dailySongs,
  styleSongs,
  fmSongs,
  setError,
}: {
  publicSongs: { value: LX.Music.MusicInfo_kg[] }
  dailySongs: { value: LX.Music.MusicInfo_kg[] }
  styleSongs: { value: LX.Music.MusicInfo_kg[] }
  fmSongs: { value: LX.Music.MusicInfo_kg[] }
  setError: (message: string) => void
}) => {
  const t = useI18n()
  const getSectionName = (name: SectionName) => t(sectionNameKeys[name])

  const getSongs = (name: SectionName) => {
    return ({ public: publicSongs, daily: dailySongs, style: styleSongs, fm: fmSongs })[name].value
  }
  const getSignature = (songs: LX.Music.MusicInfo_kg[]) => songs.map(song => `${song.id}:${song.meta.hash}`).join('|')
  const toggleCurrentPlayback = () => {
    if (isPlay.value) pause()
    else play()
  }
  const isSectionListActive = (name: SectionName) => {
    return playInfo.playerListId == LIST_IDS.TEMP && tempListMeta.id == sectionTempListIds[name]
  }
  const isVisibleSectionActive = (name: SectionName) => {
    return isSectionListActive(name) && installedSignatures.get(name) == getSignature(getSongs(name))
  }

  const installSection = async(name: SectionName) => {
    const songs = getSongs(name)
    const signature = getSignature(songs)
    if (isSectionListActive(name) && installedSignatures.get(name) == signature) return signature
    await setTempList(sectionTempListIds[name], toCloneable(songs))
    return signature
  }

  const playSection = async(name: SectionName) => {
    if (!isRecommendationEnabled('kugouRecommend') && !isSectionListActive(name)) return
    const songs = getSongs(name)
    if (!songs.length) return
    try {
      if (isVisibleSectionActive(name)) {
        toggleCurrentPlayback()
        return
      }
      const signature = await installSection(name)
      playList(LIST_IDS.TEMP, 0)
      installedSignatures.set(name, signature)
    } catch {
      setError(t('kugou_recommend_playback_section_error', { name: getSectionName(name) }))
    }
  }

  const playSong = async(name: SectionName, index: number) => {
    if (!isRecommendationEnabled('kugouRecommend') && !isSectionListActive(name)) return
    const songs = getSongs(name)
    const song = songs[index]
    if (!song) return
    try {
      if (isVisibleSectionActive(name) && playMusicInfo.musicInfo?.id == song.id) {
        toggleCurrentPlayback()
        return
      }
      const signature = await installSection(name)
      playList(LIST_IDS.TEMP, index)
      installedSignatures.set(name, signature)
    } catch {
      setError(t('kugou_recommend_playback_section_error', { name: getSectionName(name) }))
    }
  }

  const isSectionPlaying = (name: SectionName) => isVisibleSectionActive(name) && isPlay.value
  const createIsSongCurrent = (name: SectionName) => (song: LX.Music.MusicInfo_kg) => {
    return isVisibleSectionActive(name) && playMusicInfo.musicInfo?.id == song.id
  }
  /** Whether the player is on a song of a section. The same song can be in several of them. */
  const isSongCurrent = {
    public: createIsSongCurrent('public'),
    daily: createIsSongCurrent('daily'),
    style: createIsSongCurrent('style'),
  }

  const getSectionPlayLabel = (name: SectionName) => {
    return isSectionPlaying(name)
      ? t('kugou_recommend_pause_section', { name: getSectionName(name) })
      : t('kugou_recommend_play_section', { name: getSectionName(name) })
  }

  return {
    playSection,
    playSong,
    isSectionPlaying,
    isSongCurrent,
    getSectionPlayLabel,
  }
}
