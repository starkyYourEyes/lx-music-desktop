import { WIN_MAIN_RENDERER_EVENT_NAME } from '@common/ipcNames'
import { LIST_IDS } from '@common/constants'
import { errorMessage } from '@common/platform-api/liked/errorMessage'
import { likedProvider } from '@common/platform-api/liked/keys'
import { createNeteaseLiked } from '@common/platform-api/liked/netease'
import { createQQLiked } from '@common/platform-api/liked/qq'
import { createLikedSync, indexSongs, isStaleAccount } from '@common/platform-api/liked/sync'
import type { LikedService, Provider } from '@common/platform-api/liked/types'
import { log } from '@common/utils'
import { sendEvent } from '@main/modules/winMain/main'
import {
  getNeteaseAccountIdentity,
  getNeteaseAccountKey,
  isNeteaseLoginExpired,
  getNeteasePlaylistPage,
  getNeteasePlaylistTrackIds,
  getNeteaseUserPlaylists,
  likeNeteaseSong,
  removeNeteasePlaylistTracks,
} from '../netease'
import {
  getQQMusicAccountIdentity,
  getQQMusicLikedRequests,
  isQQMusicAuthError,
  runQQMusicAuthenticatedRequest,
} from '../qqMusic'
import { createAccountRun, StaleAccountError } from './accountRun'

type Service = LikedService<LX.Music.MusicInfo>
type AuthWrapper = <T>(task: () => Promise<T>) => Promise<T>

// 每个操作整体放进平台的认证包装：QQ 登录失效时刷新凭据后整体重试一次
const withAuth = (service: Service, run: AuthWrapper): Service => ({
  locate: async() => run(async() => service.locate()),
  list: async() => run(async() => service.list()),
  add: async songs => run(async() => service.add(songs)),
  remove: async songs => run(async() => service.remove(songs)),
})

// 网易云的认证就是账号 cookie：每个请求取当前 cookie，未登录直接报错
const createNetease = () => createNeteaseLiked<LX.Music.MusicInfo>({
  // liked 标记只在自建歌单上
  getUserPlaylists: async() => getNeteaseUserPlaylists(['created']),
  getPlaylistDetail: async(id, page, limit) => getNeteasePlaylistPage(id, page, limit),
  getPlaylistTrackIds: async id => getNeteasePlaylistTrackIds(id),
  like: async song => likeNeteaseSong(song),
  removeFromPlaylist: async(pid, ids) => removeNeteasePlaylistTracks(pid, ids),
})

const createQQ = () => withAuth(createQQLiked<LX.Music.MusicInfo>({
  getUserPlaylists: async() => getQQMusicLikedRequests().getUserPlaylists(['created']),
  getLikedSongs: async() => getQQMusicLikedRequests().getLikedSongs(),
  resolveSongIds: async mids => getQQMusicLikedRequests().resolveSongIds(mids),
  addLiked: async items => getQQMusicLikedRequests().addLiked(items),
  removeLiked: async items => getQQMusicLikedRequests().removeLiked(items),
}), runQQMusicAuthenticatedRequest)

const factories: Partial<Record<Provider, () => Service>> = {
  netease: createNetease,
  qq_music: createQQ,
}
const services: Partial<Record<Provider, Service>> = {}

// 酷狗这一轮暂缓
export const likedService = (provider: Provider): Service => {
  const factory = factories[provider]
  if (!factory) throw new Error(`Liked songs sync is not supported for ${provider}`)
  return services[provider] ??= factory()
}

// 当前登录账号在平台歌单里的 accountKey（网易云用户 id、QQ uin），不知道时返回空字符串
const accountKeyOf = (provider: Provider): string => {
  switch (provider) {
    case 'netease': return getNeteaseAccountKey()
    case 'qq_music': return getQQMusicAccountIdentity()
    default: return ''
  }
}

// 当前登录账号的标识，没登录返回空字符串；酷狗这一轮不同步
const accountIdentity = (provider: Provider): string => {
  switch (provider) {
    case 'netease': return getNeteaseAccountIdentity()
    case 'qq_music': return getQQMusicAccountIdentity()
    default: return ''
  }
}

// 账号因登录失效被清掉时要报错：QQ 刷新凭据失败会清掉账号再抛 QQMusicAuthError；
// 网易云的登录状态刷新发现失效会清掉账号，并记下是哪个账号标识
const accountRun = createAccountRun({
  identity: accountIdentity,
  isAuthExpiry: (provider, error, before) => provider == 'qq_music'
    ? isQQMusicAuthError(error)
    : provider == 'netease' && isNeteaseLoginExpired(before),
})

const report = (reports: LX.PlatformLiked.Report[]) => {
  sendEvent<LX.PlatformLiked.Report[]>(WIN_MAIN_RENDERER_EVENT_NAME.platform_liked_sync_failed, reports)
}

// 平台"我喜欢"变了，主窗口据此重新导入侧栏里的那份复制
const notifyChanged = (provider: Provider) => {
  sendEvent<Provider>(WIN_MAIN_RENDERER_EVENT_NAME.platform_liked_changed, provider)
}

// 本地"我喜欢"的变化同步到平台；失败交给主窗口弹框
export const likedSync = createLikedSync<LX.Music.MusicInfo>({
  isLoggedIn: provider => !!accountIdentity(provider),
  service: likedService,
  run: accountRun,
  accountToken: accountIdentity,
  report,
  onSynced: notifyChanged,
  onError: error => { console.log(error) },
})

// 删掉本地"我喜欢"里与这些歌平台键相同的所有条目；这一步不再同步到平台
const removeFromLove = async(songs: LX.Music.MusicInfo[]) => {
  const matches = indexSongs(songs)
  const ids = (await global.lx.worker.dbService.getListMusics(LIST_IDS.LOVE)).filter(matches).map(song => song.id)
  if (ids.length) await global.lx.event_list.list_music_remove(LIST_IDS.LOVE, ids, false, { platformSync: false })
}

// 从侧栏的平台"我喜欢"复制里删歌：先调一次平台移除；平台上已删掉或本来就没有的歌，
// 再从本地"我喜欢"删掉；失败的歌两边都不删，并弹一次报错框。
// accountKey 是复制所属的账号：和主进程当前登录的账号不同（或还不知道当前账号）时按切换账号处理，
// 和账号中途切换一样静默，平台和本地都不改。别的平台的歌直接忽略
export const removeFromPlatformLiked = async(provider: Provider, accountKey: string, songs: LX.Music.MusicInfo[]): Promise<LX.PlatformLiked.Result> => {
  // 酷狗这一轮不同步，likedService 会直接抛错
  likedService(provider)
  const own = songs.filter(song => likedProvider(song) == provider)
  if (!own.length) return { done: [], skipped: [], failed: [] }
  let result: LX.PlatformLiked.Result
  try {
    result = await accountRun(provider, async() => {
      if (!accountKey || accountKeyOf(provider) != accountKey) throw new StaleAccountError()
      return likedService(provider).remove(own)
    })
  } catch (error) {
    if (isStaleAccount(error)) return { done: [], skipped: [], failed: [] }
    // 登录失效等整批失败：这一批都算失败
    const message = errorMessage(error)
    result = { done: [], skipped: [], failed: own.map(song => ({ song, error: message })) }
  }
  const removed = [...result.done, ...result.skipped]
  if (removed.length) {
    try {
      await removeFromLove(removed)
    } catch (error) {
      log.warn('Remove platform liked songs from Liked songs failed:', error)
    }
  }
  if (result.failed.length) report([{ provider, action: 'remove', failed: result.failed }])
  // skipped 说明复制列表比平台旧，同样要刷新
  if (removed.length) notifyChanged(provider)
  return result
}
