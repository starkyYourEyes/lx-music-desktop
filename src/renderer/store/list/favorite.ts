import { shallowReactive } from '@common/utils/vueTools'
import { playMusicInfo } from '@renderer/store/player/state'
import { loveList } from './state'
import { addListMusics, checkListExistMusic, removeListMusics } from './action'

// Whether a song is in 我喜欢, asked of the database song by song when a row needs it. That keeps the
// list itself, which can hold thousands of songs, out of the memory of this process.
const favorites = shallowReactive(new Map<string, boolean>())
const MAX_ENTRIES = 100
let isListening = false

const updateState = async(id: string) => {
  const isFavorite = await checkListExistMusic(loveList.id, id).catch(() => false)
  if (favorites.has(id)) favorites.set(id, isFavorite)
}

const handleListUpdate = (ids: string[]) => {
  if (!ids.includes(loveList.id)) return
  for (const id of favorites.keys()) void updateState(id)
}

/** False until `lookUpFavoriteSong` has found the answer. */
export const isFavoriteSong = (id: string) => favorites.get(id) === true

export const lookUpFavoriteSong = (id: string) => {
  if (!isListening) {
    isListening = true
    window.app_event.on('myListUpdate', handleListUpdate)
  }
  if (favorites.has(id)) return
  if (favorites.size >= MAX_ENTRIES) favorites.delete([...favorites.keys()][0])
  favorites.set(id, false)
  void updateState(id)
}

export const toggleFavoriteSong = async(musicInfo: LX.Music.MusicInfo) => {
  const { id } = musicInfo
  const isFavorite = isFavoriteSong(id)
  favorites.set(id, !isFavorite)
  try {
    if (isFavorite) {
      // The song is playing from 我喜欢 and leaves it: the next one is then found from its old place.
      if (playMusicInfo.listId == loveList.id && playMusicInfo.musicInfo?.id == id) playMusicInfo.isTempPlay = true
      await removeListMusics({ listId: loveList.id, ids: [id] })
    } else {
      await addListMusics(loveList.id, [musicInfo])
    }
  } catch (err) {
    favorites.set(id, isFavorite)
    console.warn('Toggle favorite song failed:', err)
  }
}
