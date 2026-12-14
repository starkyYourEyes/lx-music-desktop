import { WIN_MAIN_RENDERER_EVENT_NAME } from '@common/ipcNames'
import { mainHandle } from '@common/mainIpc'
import { removeFromPlatformLiked } from '@main/modules/platformLiked'

// 这一轮只有网易云和 QQ 同步"我喜欢"；酷狗的复制只读
const providers: readonly LX.PlatformPlaylistProvider[] = ['netease', 'qq_music']

export default () => {
  // 侧栏平台"我喜欢"复制里的删除：平台和本地"我喜欢"一起删；不合法的请求直接拒绝，不弹报错框
  mainHandle<LX.PlatformLiked.RemoveRequest, LX.PlatformLiked.Result>(WIN_MAIN_RENDERER_EVENT_NAME.platform_liked_remove, async({ params }) => {
    if (!providers.includes(params?.provider) || typeof params.accountKey != 'string' || !params.accountKey || !Array.isArray(params.songs)) {
      throw new Error('Invalid platform liked remove request')
    }
    return removeFromPlatformLiked(params.provider, params.accountKey, params.songs)
  })
}
