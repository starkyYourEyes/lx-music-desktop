// 桌面端 src/common/party 和手机端 src/shared/party 是同一份代码，改动时两边一起改

type Room = LX.Party.RoomSnapshot
type Music = LX.Music.MusicInfo | null | undefined

/** 用最近这么久收到的状态对时间，毫秒。在房间里每 20 秒至少收到一次 */
const CLOCK_WINDOW = 60_000

export const isSameMusic = (a: Music, b: Music) => !!a && !!b && a.id == b.id && a.source == b.source

export const canControlRoom = (room: Room, clientId: string | null) => {
  return room.settings.controlMode == 'all' || room.ownerClientId == clientId
}

/** 房间此刻放到第几秒 */
export const getRoomTime = ({ playback }: Room) => {
  const { playing, waiting, progress, progressAt, rate } = playback
  return (playing && !waiting ? progress + Math.max(0, Date.now() - progressAt) * rate : progress) / 1000
}

/** 正在放的歌有多少秒，不知道时为 0。报时长的设备可能只放得了试听片段，所以也看歌曲信息里的时长 */
export const getRoomDuration = ({ playback }: Room) => {
  const interval = (playback.currentMusic?.interval ?? '').split(':').reduce((total, part) => total * 60 + Number(part), 0)
  return Math.max((playback.duration ?? 0) / 1000, interval || 0)
}

/** 这个成员的设备上有没有声音。failedSongVersion 为 0 是没有放不出来的歌，还没有放过歌的房间 songVersion 也是 0 */
export const isListening = ({ playback }: Room, { isOnline, isAway, failedSongVersion }: LX.Party.Member) => {
  return isOnline && !isAway && (!failedSongVersion || failedSongVersion != playback.songVersion)
}

/** 放完以后由谁换歌：先看歌是从谁的播放列表放的，再看房主，然后按加入的先后。放不出来的排在后面，没在听的排在最后 */
export const getLeaderId = (room: Room, members: LX.Party.Member[]) => {
  let leader: { clientId: string, rank: number } | null = null
  for (const member of members) {
    const { clientId } = member
    if (!member.isOnline || !canControlRoom(room, clientId)) continue
    const rank = (isListening(room, member) ? 0 : member.isAway ? 6 : 3) +
      (clientId == room.playback.leaderClientId ? 0 : clientId == room.ownerClientId ? 1 : 2)
    if (!leader || rank < leader.rank) leader = { clientId, rank }
  }
  return leader?.clientId
}

/** 收下从网络来的房间状态：不理会迟到的旧状态，并把服务端的时间换算成本机的时间 */
export const createRoomReceiver = () => {
  let room: Room | null = null
  let leftRoomId = ''
  /** 最近收到的每个状态，本机的时间减去服务端的时间 */
  let offsets: Array<{ at: number, offset: number }> = []

  /** 服务端的时间加上它，就是本机的时间 */
  const getClockOffset = (serverTime: number) => {
    const now = Date.now()
    offsets = offsets.filter(({ at }) => Math.abs(now - at) < CLOCK_WINDOW)
    offsets.push({ at: now, offset: now - serverTime })
    // 路上花的时间只会让差值偏大，所以取最小的
    return Math.min(...offsets.map(({ offset }) => offset))
  }

  const receive = (next: Room) => {
    // 旧版服务端的快照没有 revision
    if (next.revision == null || next.roomId == leftRoomId || (next.roomId == room?.roomId && next.revision < room.revision)) return room
    room = { ...next, playback: { ...next.playback, progressAt: next.playback.progressAt + getClockOffset(next.serverTime) } }
    return room
  }

  return {
    receive,
    /** 创建、加入或重新连接后拿到的房间，即使之前离开过 */
    enter(next: Room) {
      // 旧版服务端不支持现在的同步方式
      if (next.revision == null) throw new Error('sync server is outdated')
      leftRoomId = ''
      return receive(next)
    },
    /** 离开 roomId 对应的房间，不给就是当前房间。返回还留在的房间 */
    leave(roomId?: string) {
      if (!room || (roomId && roomId != room.roomId)) return room
      leftRoomId = room.roomId
      return room = null
    },
  }
}
