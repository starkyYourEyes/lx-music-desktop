declare namespace LX {
  namespace Sync {

    interface EnableServer {
      enable: boolean
      port: string
    }
    interface EnableClient {
      enable: boolean
      host: string
      authCode?: string
    }

    interface SyncActionBase <A> {
      action: A
    }
    interface SyncActionData<A, D> extends SyncActionBase<A> {
      data: D
    }
    type SyncAction<A, D = undefined> = D extends undefined ? SyncActionBase<A> : SyncActionData<A, D>


    interface ModeTypes {
      list: LX.Sync.List.SyncMode
      dislike: LX.Sync.Dislike.SyncMode
    }

    type ModeType = { [K in keyof ModeTypes]: { type: K, mode: ModeTypes[K] } }[keyof ModeTypes]

    type SyncMainWindowActions = SyncAction<'select_mode', { deviceName: string, type: keyof ModeTypes }>
    | SyncAction<'close_select_mode'>
    | SyncAction<'client_status', ClientStatus>
    | SyncAction<'server_status', ServerStatus>

    type SyncServiceActions = SyncAction<'select_mode', ModeType>
    | SyncAction<'get_server_status'>
    | SyncAction<'get_client_status'>
    | SyncAction<'generate_code'>
    | SyncAction<'enable_server', EnableServer>
    | SyncAction<'enable_client', EnableClient>

    type SyncClientProfile = Omit<ClientKeyInfo, 'key'>
    type SyncServerDevice = Omit<ServerKeyInfo, 'key'>
    interface SyncServerDeviceStatus extends SyncServerDevice {
      unavailableReason?: 'credential_undecryptable'
    }

    type ServerDevices = SyncServerDeviceStatus[]

    interface ServerStatus {
      status: boolean
      message: string
      address: string[]
      code: string
      devices: SyncServerDeviceStatus[]
    }

    interface ClientStatus {
      status: boolean
      message: string
      address: string[]
      unavailableReason?: 'credential_undecryptable'
    }

    type SyncProtocolId = 'current' | 'legacy'

    interface ClientKeyInfo {
      clientId: string
      key: string
      serverName: string
      syncProtocol?: SyncProtocolId
    }

    interface ServerKeyInfo {
      clientId: string
      key: string
      deviceName: string
      lastConnectDate?: number
      isMobile: boolean
      syncProtocol?: SyncProtocolId
    }

    interface ListConfig {
      skipSnapshot: boolean
    }
    interface DislikeConfig {
      skipSnapshot: boolean
    }
    type PartyConfig = Record<string, never>
    type ServerType = 'desktop-app' | 'server'
    interface EnabledFeatures {
      list?: false | ListConfig
      dislike?: false | DislikeConfig
      party?: false | PartyConfig
      listProfile?: false | Record<string, never>
      listeningTime?: false | Record<string, never>
    }
    type SupportedFeatures = Partial<{ [k in keyof EnabledFeatures]: number }>
  }

  namespace Party {
    type RoomControlMode = 'host' | 'all'

    interface OperatorInfo {
      clientId: string
      userName: string
      deviceName: string
      displayName: string
    }

    interface Member {
      clientId: string
      userName: string
      deviceName: string
      displayName: string
      isHost: boolean
      isOnline: boolean
      isReady: boolean
      isLoading: boolean
      joinedAt: number
      lastSeenAt: number
      /** 这一次播放（songVersion）在该成员的设备上放不出来 */
      failedSongVersion?: number
      /** 人还在房间里，设备先不跟着放，比如拔掉了耳机 */
      isAway?: boolean
    }

    interface QueueItem {
      id: string
      musicInfo: LX.Music.MusicInfo
      addedAt: number
      requestedBy: OperatorInfo
    }

    interface QueueItemInput {
      id?: string
      musicInfo: LX.Music.MusicInfo
    }

    interface PlaybackState {
      currentMusic: LX.Music.MusicInfo | null
      currentIndex: number
      queue: QueueItem[]
      playing: boolean
      progress: number
      progressAt: number
      duration: number | null
      rate: number
      version: number
      updatedAt: number
      operator: OperatorInfo | null
      /** 每开始播放一首歌加一，同一首歌从头重放也算 */
      songVersion: number
      /** 已经选好歌，还没有设备出声。此时进度停在 progress，不随时间走 */
      waiting: boolean
      /** 队列里接下来要放的位置，没有了为 -1 */
      nextIndex: number
      /** 队列放完以后的下一首，由 leaderClientId 对应的成员提前告知 */
      nextMusic: LX.Music.MusicInfo | null
      /** 队列以外的歌由谁的播放列表接着放 */
      leaderClientId: string | null
    }

    interface PlaybackUpdateInput {
      currentMusic?: LX.Music.MusicInfo | null
      currentIndex?: number
      playing?: boolean
      progress?: number
      duration?: number | null
      rate?: number
      queue?: QueueItemInput[]
      /** 从 progress 处开始播放 currentMusic，即使房间正在放的就是这首 */
      start?: boolean
      /** 只在房间还停在这一次播放时生效，否则不改动，直接返回当前快照 */
      ifSongVersion?: number
      /** 比 ifSongVersion 更严：期间有人暂停、拖动过也不生效。用于自动换歌 */
      ifVersion?: number
      /** 本机已经出声。房间还在 waiting 时用它的进度起表，否则忽略 */
      started?: boolean
      nextMusic?: LX.Music.MusicInfo | null
    }

    interface RoomSettings {
      controlMode: RoomControlMode
      maxMembers: number
      hasPassword?: boolean
      [key: string]: unknown
    }

    interface RoomSnapshot {
      roomId: string
      roomCode: string
      name: string
      ownerClientId: string
      members: Member[]
      settings: RoomSettings
      playback: PlaybackState
      createdAt: number
      updatedAt: number
      /** 房间每变化一次加一，据此丢弃迟到的旧快照 */
      revision: number
      /** 生成这份快照时的服务端时间，和 progressAt 同一个时钟 */
      serverTime: number
    }

    interface RoomSummary {
      roomId: string
      roomCode: string
      name: string
      ownerClientId: string
      ownerName: string
      memberCount: number
      onlineCount: number
      maxMembers: number
      hasPassword: boolean
      controlMode: RoomControlMode
      currentMusic: LX.Music.MusicInfo | null
      playing: boolean
    }

    interface RoomCreateInput {
      name?: string
      roomCode?: string
      password?: string
      controlMode?: RoomControlMode
      maxMembers?: number
      displayName?: string
    }

    interface RoomJoinInput {
      roomId?: string
      roomCode?: string
      password?: string
      displayName?: string
    }

    interface RoomUpdateInput {
      name?: string
      /** null 表示去掉密码 */
      password?: string | null
      controlMode?: RoomControlMode
      maxMembers?: number
    }

    interface MemberUpdateInput {
      displayName?: string
      isReady?: boolean
      isLoading?: boolean
      failedSongVersion?: number
      isAway?: boolean
    }

    interface QueueMoveInput {
      id: string
      position: number
    }

    type SyncReason =
      | 'initial_sync'
      | 'room_created'
      | 'room_joined'
      | 'room_left'
      | 'room_dismissed'
      | 'room_updated'
      | 'owner_transferred'
      | 'member_updated'
      | 'member_removed'
      | 'member_online'
      | 'member_offline'
      | 'playback_updated'
      | 'queue_updated'
      | 'heartbeat'

    interface SyncAction {
      action: 'party_room_state'
      data: {
        reason: SyncReason
        room: RoomSnapshot | null
        /** room 为 null 时，离开的是哪个房间 */
        roomId?: string
      }
    }

    /** 服务端提供的方法 */
    type ServerActions = WarpPromiseRecord<{
      party_room_resolve: (input: { roomId?: string, roomCode?: string }) => RoomSummary | null
      party_room_create: (input: RoomCreateInput) => RoomSnapshot
      party_room_join: (input: RoomJoinInput) => RoomSnapshot
      party_room_leave: () => void
      party_room_dismiss: () => void
      party_room_get_current: () => RoomSnapshot | null
      party_room_update: (input: RoomUpdateInput) => RoomSnapshot
      party_room_transfer_owner: (targetClientId: string) => RoomSnapshot
      party_member_remove: (targetClientId: string) => RoomSnapshot
      party_playback_update: (input: PlaybackUpdateInput) => RoomSnapshot
      party_queue_append: (queue: QueueItemInput[]) => RoomSnapshot
      party_queue_remove: (ids: string[]) => RoomSnapshot
      party_queue_move: (input: QueueMoveInput) => RoomSnapshot
      party_ping: (input?: MemberUpdateInput) => RoomSnapshot | null
    }>

    interface StatePayload {
      room: RoomSnapshot | null
      selfClientId: string | null
      /** 断线期间保留最后一次的房间状态 */
      isConnected: boolean
      /** 房间没有了的原因 */
      reason?: SyncReason
    }

    type MainWindowActions = LX.Sync.SyncAction<'state', StatePayload>

    type ServiceActions =
      | LX.Sync.SyncAction<'get_state'>
      | LX.Sync.SyncAction<'create_room', RoomCreateInput>
      | LX.Sync.SyncAction<'join_room', RoomJoinInput>
      | LX.Sync.SyncAction<'leave_room'>
      | LX.Sync.SyncAction<'dismiss_room'>
      | LX.Sync.SyncAction<'update_room', RoomUpdateInput>
      | LX.Sync.SyncAction<'transfer_owner', string>
      | LX.Sync.SyncAction<'remove_member', string>
      | LX.Sync.SyncAction<'sync_playback', PlaybackUpdateInput>
      | LX.Sync.SyncAction<'queue_append', QueueItemInput[]>
      | LX.Sync.SyncAction<'queue_remove', string[]>
      | LX.Sync.SyncAction<'queue_move', QueueMoveInput>
      | { action: 'ping', data?: MemberUpdateInput }
  }
}
