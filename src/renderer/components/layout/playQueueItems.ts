import type { PartyPlayer } from '@common/party/player'

export type PlayQueueGroup = 'party' | 'later' | 'next'

export interface PlayQueueHeading {
  type: 'heading'
  key: string
  group: PlayQueueGroup
}

export interface PlayQueueSong {
  type: 'song'
  key: string
  group: PlayQueueGroup
  /**
   * Position in the shared queue for `party`, in 稍后播放 for `later`, in the playing list for `next`.
   * It is -1 for the next song from the list of someone else in the room.
   */
  index: number
  listId: string | null
  musicInfo: LX.Music.MusicInfo
}

export type PlayQueueRow = PlayQueueHeading | PlayQueueSong

type QueueMusicInfo = LX.Music.MusicInfo | LX.Download.ListItem

export const toMusicInfo = (musicInfo: QueueMusicInfo): LX.Music.MusicInfo => {
  return 'progress' in musicInfo ? musicInfo.metadata.musicInfo : musicInfo
}

export const createMusicIdentity = (musicInfo: QueueMusicInfo | null | undefined) => {
  if (!musicInfo) return ''
  const { source, id } = toMusicInfo(musicInfo)
  return `${source}:${id}`
}

/** Rows below the current song, for a virtual list: every group starts with a heading row. */
export const buildPlayQueueItems = ({ party, current, laterList, listId, list, listIndex }: {
  /** What the room plays next. Null when the player is not following a room. */
  party: ReturnType<PartyPlayer['getUpcoming']>
  current: QueueMusicInfo | null
  laterList: readonly LX.Player.PlayMusicInfo[]
  listId: string | null
  list: readonly QueueMusicInfo[]
  /** Where the player stands in `list`. */
  listIndex: number
}): PlayQueueRow[] => {
  const rows: PlayQueueRow[] = []
  const addGroup = (group: PlayQueueGroup, songs: Array<Omit<PlayQueueSong, 'type' | 'group'>>) => {
    if (!songs.length) return
    rows.push({ type: 'heading', key: `heading-${group}`, group })
    for (const song of songs) rows.push({ type: 'song', group, ...song })
  }

  if (party) {
    addGroup('party', party.queue.map(({ id, index, musicInfo }) => ({ key: `party-${id}`, index, listId: null, musicInfo })))
    if (party.nextMusic) addGroup('next', [{ key: 'next-party', index: -1, listId: null, musicInfo: party.nextMusic }])
  }
  addGroup('later', laterList.map((item, index) => ({
    key: `later-${index}-${createMusicIdentity(item.musicInfo)}`,
    index,
    listId: item.listId,
    musicInfo: toMusicInfo(item.musicInfo),
  })))
  if (party && !party.isListOwner) return rows

  const songs = []
  const currentIdentity = createMusicIdentity(current)
  for (let index = Math.max(listIndex + 1, 0); index < list.length; index++) {
    const identity = createMusicIdentity(list[index])
    if (identity != currentIdentity) songs.push({ key: `next-${index}-${identity}`, index, listId, musicInfo: toMusicInfo(list[index]) })
  }
  addGroup('next', songs)
  return rows
}
