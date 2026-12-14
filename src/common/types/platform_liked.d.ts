declare namespace LX {
  namespace PlatformLiked {
    /* eslint-disable @typescript-eslint/consistent-type-imports -- A top-level import would turn this global declaration into a module. */
    type Action = import('../platform-api/liked/types').LikedAction
    type Failure = import('../platform-api/liked/types').LikedFailure<LX.Music.MusicInfo>
    // 一次平台操作的结果：skipped 是加入时平台上已有、移除时平台上没有的歌
    type Result = import('../platform-api/liked/types').LikedResult<LX.Music.MusicInfo>
    // 主进程同步"我喜欢"失败后发给渲染进程的载荷，由渲染进程负责文案和弹框
    type Report = import('../platform-api/liked/types').LikedReport<LX.Music.MusicInfo>
    /* eslint-enable @typescript-eslint/consistent-type-imports */

    // 从侧栏平台"我喜欢"复制删歌的请求；accountKey 是复制所属账号（列表 id 里的那一段），主进程删除前核对
    interface RemoveRequest {
      provider: PlatformPlaylistProvider
      accountKey: string
      songs: LX.Music.MusicInfo[]
    }
  }
}
