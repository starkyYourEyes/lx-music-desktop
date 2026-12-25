// 桌面端 src/common/party 和手机端 src/shared/party 是同一份代码，改动时两边一起改

import { createRoomReceiver } from './room'

type Room = LX.Party.RoomSnapshot
type Remote = LX.Party.ServerActions

/** 同步服务的连接里，一起听用得到的部分 */
interface Socket {
  data: { keyInfo: { clientId: string } }
  onClose: (handler: () => void) => unknown
  remoteQueueParty: Remote
}

interface Host {
  onState: (state: LX.Party.StatePayload) => void
  onError: (message: string, error: unknown) => void
  /** 每隔 ms 毫秒执行一次，返回停下的方法 */
  repeat: (callback: () => void, ms: number) => () => void
}

/** 服务端靠它知道成员还在，毫秒 */
const PING_INTERVAL = 20_000

/** 一起听和同步服务的连接：保管房间的状态，断线时留着房间，连上以后接着用 */
export const createPartyConnection = ({ onState, onError, repeat }: Host) => {
  const receiver = createRoomReceiver()
  let room: Room | null = null
  /** 完成了一起听同步的连接，断线时为 null */
  let socket: Socket | null = null
  let selfClientId: string | null = null
  let stopPing: (() => void) | null = null
  /** 断线时离开的房间，重新连接后再告诉服务端 */
  let unleftRoomId = ''

  const getState = (reason?: LX.Party.SyncReason): LX.Party.StatePayload => ({
    room,
    selfClientId,
    isConnected: !!socket,
    reason,
  })

  const getRemote = () => {
    if (!socket) throw new Error('Sync service is not connected')
    return socket.remoteQueueParty
  }

  const updatePing = () => {
    if (room && socket) {
      stopPing ??= repeat(() => {
        ping().catch(error => { onError('party_ping failed:', error) })
      }, PING_INTERVAL)
    } else {
      stopPing?.()
      stopPing = null
    }
  }

  const setRoom = (next: Room | null, reason?: LX.Party.SyncReason) => {
    room = next
    updatePing()
    const state = getState(reason)
    onState(state)
    return state
  }

  const request = async(call: (remote: Remote) => Promise<Room | null>) => {
    const next = await call(getRemote())
    return setRoom(next ? receiver.receive(next) : receiver.leave())
  }

  const enter = async(call: (remote: Remote) => Promise<Room>) => {
    const remote = getRemote()
    const next = await call(remote)
    try {
      return setRoom(receiver.enter(next))
    } catch (error) {
      remote.party_room_leave().catch(() => {})
      throw error
    }
  }

  const leave = async() => {
    if (room && !socket) unleftRoomId = room.roomId
    else await getRemote().party_room_leave()
    return setRoom(receiver.leave(), 'room_left')
  }

  const ping = async(input?: LX.Party.MemberUpdateInput) => request(async remote => remote.party_ping(input))

  return {
    getState,

    /** 连接后服务端先告诉本机还留在哪个房间 */
    handleRoomState(next: Room | null) {
      try {
        room = next ? receiver.enter(next) : receiver.leave()
      } catch (error) {
        onError('party room is ignored:', error)
        room = receiver.leave()
      }
    },

    handleReady(client: Socket) {
      socket = client
      selfClientId = client.data.keyInfo.clientId
      client.onClose(() => {
        if (socket != client) return
        socket = null
        setRoom(room)
      })
      const isLeft = !!unleftRoomId
      unleftRoomId = ''
      if (isLeft) leave().catch(error => { onError('party_room_leave failed:', error) })
      else setRoom(room)
    },

    handleAction({ reason, room: next, roomId }: LX.Party.SyncAction['data']) {
      // 说的是本机自己退出，收到答复时已经处理过。它可能晚到，这时也许又加入了同一个房间
      if (reason == 'room_left' && !next) return
      setRoom(next ? receiver.receive(next) : receiver.leave(roomId), reason)
    },

    create: async(input: LX.Party.RoomCreateInput) => enter(async remote => remote.party_room_create(input)),
    join: async(input: LX.Party.RoomJoinInput) => enter(async remote => remote.party_room_join(input)),
    leave,
    async dismiss() {
      await getRemote().party_room_dismiss()
      return setRoom(receiver.leave(), 'room_dismissed')
    },
    update: async(input: LX.Party.RoomUpdateInput) => request(async remote => remote.party_room_update(input)),
    transferOwner: async(clientId: string) => request(async remote => remote.party_room_transfer_owner(clientId)),
    removeMember: async(clientId: string) => request(async remote => remote.party_member_remove(clientId)),
    syncPlayback: async(input: LX.Party.PlaybackUpdateInput) => request(async remote => remote.party_playback_update(input)),
    appendQueue: async(queue: LX.Party.QueueItemInput[]) => request(async remote => remote.party_queue_append(queue)),
    removeQueueItems: async(ids: string[]) => request(async remote => remote.party_queue_remove(ids)),
    moveQueueItem: async(input: LX.Party.QueueMoveInput) => request(async remote => remote.party_queue_move(input)),
    ping,
  }
}
