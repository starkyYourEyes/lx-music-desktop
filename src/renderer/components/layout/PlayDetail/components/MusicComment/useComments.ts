import { ref, shallowReactive, shallowRef } from '@common/utils/vueTools'
import { toOldMusicInfo } from '@renderer/utils'
import musicSdk from '@renderer/utils/musicSdk'
import { requestMsg } from '@renderer/utils/message'

export interface Comment {
  id: string | number
  userName: string
  avatar?: string | null
  text: string
  timeStr?: string | null
  location?: string | null
  likedCount?: number | null
  images?: string[]
  reply?: Comment[]
}

export interface CommentList {
  comments: Comment[]
  total: number
  limit: number
  /** The page that is shown. */
  page: number
  /** The page that is being loaded, or that could not be loaded. */
  nextPage: number
  isLoading: boolean
  isLoadError: boolean
}

export type CommentType = 'hot' | 'new'

const METHODS = { hot: 'getHotComment', new: 'getComment' } as const
const LIMIT = 20
const MAX_RETRY = 2

const createList = (): CommentList => shallowReactive({
  comments: [],
  total: 0,
  limit: LIMIT,
  page: 1,
  nextPage: 1,
  isLoading: false,
  isLoadError: false,
})

export default () => {
  const song = shallowRef<LX.Music.MusicInfo | null>(null)
  const isAvailable = ref(false)
  const lists = { hot: createList(), new: createList() }
  const requestIds = { hot: 0, new: 0 }

  const load = async(type: CommentType, page: number) => {
    const musicInfo = song.value
    if (!musicInfo) return
    const list = lists[type]
    const requestId = ++requestIds[type]
    list.nextPage = page
    list.isLoadError = false
    list.isLoading = true
    for (let retry = 0; ; retry++) {
      try {
        const result = await (musicSdk as any)[musicInfo.source].comment[METHODS[type]](toOldMusicInfo(musicInfo), page, list.limit)
        if (requestId != requestIds[type]) return
        list.comments = result.comments
        list.total = result.total
        list.page = page
      } catch (error: any) {
        if (requestId != requestIds[type]) return
        if (error.message != requestMsg.cancelRequest && retry < MAX_RETRY) continue
        console.log(error)
        list.isLoadError = true
      }
      list.isLoading = false
      return
    }
  }

  /** Shows the comments on this song from the first page on. */
  const showComments = (musicInfo: LX.Music.MusicInfo | LX.Download.ListItem | null) => {
    const target = musicInfo && 'progress' in musicInfo ? musicInfo.metadata.musicInfo : musicInfo
    if (target?.id != song.value?.id) {
      for (const list of Object.values(lists)) Object.assign(list, { comments: [], total: 0, page: 1 })
    }
    song.value = target
    isAvailable.value = !!target && target.source != 'local' && !!(musicSdk as any)[target.source]?.comment
    if (!isAvailable.value) return
    void load('hot', 1)
    void load('new', 1)
  }

  return { song, isAvailable, lists, load, showComments }
}
