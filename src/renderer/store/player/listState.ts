import { LIST_IDS } from '@common/constants'
import { tempListMeta } from '@renderer/store/list/state'
import { isPlay, playInfo } from './state'

export type ListPlayState = 'none' | 'playing' | 'paused'

/** What the player does with a list of the user. */
export const getListPlayState = (listId: string): ListPlayState => {
  if (playInfo.playerListId != listId) return 'none'
  return isPlay.value ? 'playing' : 'paused'
}

/** The same for songs that play without being in a list of the user: a playlist of a platform, a board, the local files. */
export const getTempListPlayState = (id: string): ListPlayState => {
  return tempListMeta.id == id ? getListPlayState(LIST_IDS.TEMP) : 'none'
}
