declare namespace LX {
  namespace Sync {
    /**
     * 听歌时间同步。
     *
     * 服务端给每台设备存一份只增不减的累计计数，用编号区分，合计就是各份之和。
     * 一份计数只能接着服务端现有的内容往上加，接不上的不收（见 Upload.from），
     * 所以重复、乱序的上传，或者两台设备带着同样的数据在用，都不会多算。
     */
    namespace ListeningTime {
      interface Digest {
        /** 听了多少毫秒 */
        ms: number
        /** 播放次数 */
        plays: number
      }
      interface Song extends Digest {
        source: string
        id: string
        name: string
        singer: string
      }
      /** 一份计数，或者其中变化的部分；数值都是累计值 */
      interface Counts extends Digest {
        /** 播放次数从什么时候开始记的（毫秒时间戳），桌面端没有 */
        since?: number
        /** 每天听了多少毫秒，键是设备当地的日期 YYYY-MM-DD */
        days: Record<string, number>
        songs: Song[]
      }
      /** 客户端上传的变化 */
      interface Upload extends Counts {
        /** 计数的编号（UUID），由设备自己生成，与 clientId 无关，重新配对后不变 */
        id: string
        /** 设备名，不给时用正在上传的设备的名字 */
        name?: string
        /** 接着服务端的哪个版本，服务端还没有这份计数时为空 */
        from: string
      }
      /** 服务端发给客户端的计数 */
      interface Update extends Counts {
        id: string
        name: string
        /** 收下后客户端手里的内容是哪个版本 */
        revision: string
        /** 从哪个版本起的变化，没有时是完整的内容 */
        from?: string
      }

      /** 客户端手里的一份计数 */
      interface Known {
        /** 内容和服务端的这个版本相同，不知道时没有 */
        revision?: string
        /** 内容的校验值。服务端重启后旧的版本号全都作废，校验值相同就不用重传 */
        hash: number
      }
      interface ClientState {
        /** 键是编号 */
        known: Record<string, Known>
      }
      interface ServerState {
        /** 这台设备的名字 */
        name: string
        /** 服务端有哪些计数，各是什么版本 */
        revisions: Record<string, string>
        /** 和客户端手里不同的 */
        updates: Update[]
      }
    }

    type ServerSyncListeningTimeActions = WarpPromiseRecord<{
      /** 返回新的版本；接不上时返回 null，随后服务端会重新交换一次 */
      listening_sync_push: (upload: ListeningTime.Upload) => string | null
    }>
    type ClientSyncListeningTimeActions = WarpPromiseRecord<{
      listening_sync_get_state: () => ListeningTime.ClientState
      /** 返回服务端还没有的 */
      listening_sync_apply: (state: ListeningTime.ServerState) => ListeningTime.Upload[]
      /** 交换完成，revisions 是刚才上传的各份计数的新版本 */
      listening_sync_finished: (revisions: Record<string, string>) => void
      onListeningSyncUpdate: (updates: ListeningTime.Update[]) => void
    }>
  }
}
