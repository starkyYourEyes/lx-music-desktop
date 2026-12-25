// 桌面端 src/common/party 和手机端 src/shared/party 是同一份代码，改动时两边一起改

import { canControlRoom, getLeaderId, getRoomDuration, getRoomTime, isListening, isSameMusic } from './room'

type Music = LX.Music.MusicInfo
type PlaybackInput = LX.Party.PlaybackUpdateInput

/** 本机播放列表里的一首歌，就是各端的 LX.Player.PlayMusicInfo */
interface Track {
  readonly musicInfo: Music | LX.Download.ListItem
  readonly listId: string | null
  readonly isTempPlay: boolean
}

export type PartyNotice =
  | 'host_only' | 'song_failed' | 'too_many_failed' | 'sync_failed'
  | 'away' | 'still_in_room' | 'dismissed' | 'removed' | 'closed'

/** 本机的播放器和网络。时间都以秒为单位 */
export interface PartyDevice {
  getMusic: () => Music | null
  getTime: () => number
  /** 还不知道时为 0 */
  getDuration: () => number
  getRate: () => number
  isPlaying: () => boolean
  /** 定时关闭已经到点，这首放完就停。来电话的时候不能出声，也算 */
  isStopped: () => boolean
  /** 用户又要听了，取消已经到点的定时关闭 */
  clearStop: () => void
  /** 换成房间的歌。track 是这首歌在本机播放列表里的位置，没有就临时插播 */
  load: (music: Music, options: { time: number, duration: number, isPlaying: boolean, track: Track | null }) => void
  play: () => void
  pause: () => void
  seek: (time: number) => void
  /** null 表示换回本机自己的设置 */
  setRate: (rate: number | null) => void
  /** 按本机的规则放下一首，会先回来问 handleNext */
  playNext: (reason: 'user' | 'ended' | 'failed') => void
  /** 本机播放列表的下一首 */
  getNext: () => Promise<Track | null>
  /** 完成时，返回的房间状态已经交给 update */
  send: (input: PlaybackInput) => Promise<void>
  report: (input: LX.Party.MemberUpdateInput) => void
  notify: (notice: PartyNotice) => void
  /** 返回取消的方法 */
  delay: (callback: () => void, ms: number) => () => void
}

/** 连续切歌、拖动进度时只发最后一次，毫秒 */
const PUSH_DELAY = 260
/** 和房间相差不到这么多秒就不调整，调整会打断声音 */
const TOLERANCE = 1
/** 放着放着和房间错开，这么久都没有恢复才调整，毫秒。手机上偶尔会拿到过时的进度 */
const DRIFT_TIME = 3_000
/** 跳过去要花时间才出声的设备，最多提前跳这么多秒去弥补 */
const MAX_LEAD = 3
/** 跳得比这更远，多半要重新加载，花的时间和平时不一样，秒 */
const FAR_JUMP = 10
/** 调整以后这么久没有再错开，就算对准了，毫秒 */
const SETTLE_TIME = 5_000
/** 出声以后这么久之内就慢了，是跳转花的时间，毫秒 */
const STARTUP_TIME = 2_000
/** 有的设备以为出声了，其实声音晚一两秒才出来。它过一会儿才发现，进度停下来等。从出声到看得出慢了，最多这么久，毫秒 */
const LATE_TIME = 6_000
/** 歌曲结束这么多秒后还没有人换歌，就不再等 */
const OVERDUE = 3
/** 本机最多花这么久从自己的列表里选出下一首，毫秒。电台要先上网取歌，还没有取回来又选的话，会从放过的歌开始 */
const CHOOSE_TIMEOUT = 30_000
/** 刚换了歌，最多等列表的主人这么久，让他说出下一首是什么，毫秒 */
const ANNOUNCE_TIMEOUT = 2_000
/** 列表的主人在歌曲结束前这么多秒再看一次下一首 */
const CONFIRM_TIME = 10
/** 断线、被打断或者一直没有出声，也许马上就好，先等这么久，毫秒 */
const RETURN_TIME = 8_000
/** 比歌曲时长早结束这么多秒，说明本机只有一段，比如试听片段 */
const EARLY_END = 10
/** 接连这么多首所有人都放不出来，就不再往下试 */
const MAX_FAILED = 5
const NOT_LOADED = -1

const toMusic = (track: Track | null) => {
  if (!track) return null
  return 'progress' in track.musicInfo ? track.musicInfo.metadata.musicInfo : track.musicInfo
}
const toMs = (time: number) => Math.round(time * 1000)

/** 还是这首歌，有人刚才在听，现在掉线了或者停下了。放不出来的、退出房间的不算 */
const hasLostListener = (last: LX.Party.RoomSnapshot, room: LX.Party.RoomSnapshot) => room.members.some(member => {
  if (isListening(room, member) || member.failedSongVersion == room.playback.songVersion) return false
  return last.members.some(lastMember => lastMember.clientId == member.clientId && isListening(last, lastMember))
})

/** 断线时房间放到哪个版本，之后本机和它有什么不一样 */
interface OfflineState {
  readonly version: number
  readonly wasAway: boolean
  /** 本机自己往后放了，或者停下过 */
  isMoved: boolean
  /** 用户选过歌、拖过进度，或者让停着的房间接着放 */
  isPicked: boolean
}

/** 一起听：让本机的播放器和房间保持一致 */
export const createPartyPlayer = () => {
  let device!: PartyDevice
  let room: LX.Party.RoomSnapshot | null = null
  let selfId: string | null = null
  let isConnected = false
  let isEntering = false
  /** 跟着放的房间。应用重启后还留在里面的房间不算，由用户决定要不要接着听 */
  let joinedRoomId = ''
  /** 本机先不出声，房间照常放 */
  let isAway = false
  let offline: OfflineState | null = null

  /** 本机播放器的状态，idle 是暂停或还没有加载 */
  let status: 'idle' | 'loading' | 'playing' | 'ended' | 'failed' = 'idle'
  /** 本机出声以后放到了第几秒。手机端放完以后进度会归零，所以要自己记着 */
  let reached = 0
  /** 本机放到第几秒结束的 */
  let endedAt = 0
  // 以下三个都是 songVersion：本机放的是哪一次播放，出声和放不出来各报告过哪一次
  /** 0 是自己刚选的歌，还不知道版本；NOT_LOADED 是进房间之前放的 */
  let loadedVersion = NOT_LOADED
  let startedVersion = 0
  let failedVersion = 0
  let failedCount = 0
  /** 已经告诉房间的、本机列表的下一首 */
  let announced: { version: number, track: Track | null } = { version: 0, track: null }
  /** 快放完时又看过一次下一首的是哪一次播放 */
  let confirmedVersion = 0

  let pending: PlaybackInput | null = null
  let sent: PlaybackInput | null = null
  let sending = 0
  /** 正在从自己的列表里选下一首，到这个时间为止 */
  let choosingUntil = 0
  /** 开始选的时候，房间是哪个版本 */
  let choosingVersion = 0
  /** 用户按过的“下一首”，还有几次没有执行 */
  let skips = 0

  /** 房间换到这首歌的时间 */
  let songSince = 0
  /** 上一个还在听的人离开的时间，0 是没有人离开 */
  let leftAt = 0

  /** 上次对齐以后房间又变过，就重新开始对。0 也是重新开始 */
  let alignedVersion = 0
  let corrections = 0
  let nextCorrectionAt = 0
  /** 从什么时候开始和房间错开，0 是没有 */
  let driftingSince = 0
  /** 加载或者跳转以后，什么时候出的声 */
  let soundedAt = 0
  /** 开始对齐以后，上次是什么时候跳过去的，0 是没有 */
  let jumpedAt = 0
  let isFarJump = false
  /** 每次跳过去都要这么多秒才出声，所以提前跳 */
  let lead = 0
  /** 出声以后过几秒就会慢下来 */
  let isLate = false

  const createTimer = () => {
    let cancel: (() => void) | null = null
    const stop = () => {
      cancel?.()
      cancel = null
    }
    return {
      stop,
      start(callback: () => void, ms: number) {
        stop()
        cancel = device.delay(() => {
          cancel = null
          callback()
        }, ms)
      },
    }
  }
  const pushTimer = createTimer()
  const followTimer = createTimer()
  const skipTimer = createTimer()

  const isJoined = () => !!room && room.roomId == joinedRoomId
  /** 房间里有歌并且连着，本机才跟着它放；其他时候播放器照常自己用 */
  const isFollowing = () => isJoined() && isConnected && !!room!.playback.currentMusic
  const canControl = () => canControlRoom(room!, selfId)
  /** 跟着房间放，但是不能换歌、暂停 */
  const isLocked = () => isFollowing() && !canControl()
  const isListOwner = () => room!.playback.leaderClientId == selfId
  /** 自己的操作还没有结果，手上的房间状态是操作之前的 */
  const isBusy = () => !!pending || sending > 0
  /** 自己换的歌还没有结果 */
  const isStarting = () => !!pending?.start || !!sent?.start
  /** 等自己的操作都生效以后，房间是不是在放 */
  const willPlay = () => pending?.playing ?? sent?.playing ?? room!.playback.playing
  /** 只在房间还停在这首歌时才生效。自己刚换的歌还没有返回，就不加条件 */
  const onlyThisSong = () => sent?.start ? {} : { ifSongVersion: room!.playback.songVersion }

  /** 这一次播放在本机不会再有声音：放不出来，或者只有开头一段并且已经放完 */
  const isSilent = () => status == 'failed' || (status == 'ended' && getRoomDuration(room!) - endedAt > EARLY_END)
  // 本机的状态以自己为准，报告出去的可能还没有返回
  const getMembers = () => room!.members.map(member => member.clientId == selfId
    ? { ...member, isAway, failedSongVersion: isSilent() ? room!.playback.songVersion : undefined }
    : member)
  const isAlone = () => !room!.members.some(member => member.isOnline && member.clientId != selfId)
  const isEveryoneSilent = () => !getMembers().some(member => isListening(room!, member))
  /** 没有人在听了。刚离开的人先等一等，也许马上就回来 */
  const isAbandoned = () => isEveryoneSilent() && Date.now() >= leftAt + RETURN_TIME
  /** 歌曲结束以后又过了 seconds 秒 */
  const isOverBy = (seconds: number) => {
    const { playing, waiting } = room!.playback
    const duration = getRoomDuration(room!)
    return playing && !waiting && duration > 0 && getRoomTime(room!) >= duration + seconds
  }
  const isOverdue = () => isOverBy(OVERDUE)
  /** 队列放完以后的下一首，由列表的主人提前告诉。自己就是主人，或者刚从自己的列表里选了歌，就看自己的列表 */
  const getOthersNext = () => {
    if (isListOwner() || (isStarting() && !loadedVersion)) return null
    const { currentMusic, nextMusic } = room!.playback
    // 又是同一首，断线以后不知道要重复几遍
    return !isConnected && isSameMusic(nextMusic, currentMusic) ? null : nextMusic
  }
  /** 房间已经知道的下一首。用户按“下一首”是想换一首，又是同一首就不算 */
  const getKnownNext = (isUser = false) => {
    const { queue, nextIndex, currentMusic } = room!.playback
    const others = getOthersNext()
    return queue[nextIndex]?.musicInfo ?? (isUser && isSameMusic(others, currentMusic) ? null : others)
  }
  /** 该换歌的人迟迟不换时，知道下一首的人都可以换，先到的算 */
  const isMyTurn = () => canControl() &&
    (getLeaderId(room!, getMembers()) == selfId || (isOverdue() && getKnownNext() != null))
  /** 马上就会知道下一首是什么：房间换歌还没有结果，或者列表的主人还没来得及说 */
  const isNextPending = () => {
    if (isStarting()) return !!loadedVersion
    const { leaderClientId } = room!.playback
    return !isListOwner() && !getKnownNext() && Date.now() < songSince + ANNOUNCE_TIMEOUT &&
      room!.members.some(({ clientId, isOnline }) => clientId == leaderClientId && isOnline)
  }

  const setAway = (value: boolean) => {
    if (isAway == value) return
    isAway = value
    device.report({ isAway })
  }

  const send = async(input: PlaybackInput) => {
    sending++
    try {
      await device.send(input)
      return true
    } catch {
      return false
    } finally {
      sending--
    }
  }

  const flush = async() => {
    const input = pending
    if (!input) return
    pending = null
    sent = input
    const isOk = await send(input)
    if (sent == input) sent = null
    if (!isOk && isFollowing()) device.notify('sync_failed')
    follow()
  }

  /** 把用户的操作告诉房间。短时间内的几次操作合成一次 */
  const push = (input: PlaybackInput, delay = PUSH_DELAY) => {
    if (!pending || input.start) pending = input
    else pending = { ...pending, ...input, ifSongVersion: pending.ifSongVersion, ifVersion: pending.ifVersion }
    pushTimer.start(() => { void flush() }, delay)
  }

  /** 断线以后房间停在原处，本机可能已经放到队列后面去了。返回本机这首歌在队列里的位置，没有为 -1 */
  const getLocalIndex = () => {
    const { queue, nextIndex } = room!.playback
    const music = device.getMusic()
    return nextIndex < 0 ? -1 : queue.findIndex((item, index) => index >= nextIndex && isSameMusic(item.musicInfo, music))
  }

  /** 本机接下来放队列里的第几首，没有为 -1 */
  const getNextIndex = () => {
    const { queue, currentMusic, nextIndex } = room!.playback
    if (isConnected || isSameMusic(device.getMusic(), currentMusic)) return nextIndex
    const index = getLocalIndex()
    return index < 0 || index + 1 >= queue.length ? -1 : index + 1
  }

  /** 让房间接着本机现在的状态放。别人先动过就算了 */
  const pushLocal = () => {
    const music = device.getMusic()
    if (!music || !canControl()) return
    const { currentMusic, songVersion, version } = room!.playback
    const input: PlaybackInput = {
      playing: device.isPlaying() || status == 'loading',
      progress: toMs(device.getTime()),
      rate: device.getRate(),
      ifVersion: version,
    }
    // 还是那首歌，就不算重新选歌：接下来从谁的列表里放也不变
    const isSame = isSameMusic(music, currentMusic)
    loadedVersion = isSame ? songVersion : 0
    if (!isSame) {
      Object.assign(input, { start: true, currentMusic: music, currentIndex: getLocalIndex(), duration: toMs(device.getDuration()) || null })
    }
    push(input, 0)
  }

  const pushStart = (currentMusic: Music, currentIndex: number, condition: PlaybackInput = {}) => {
    push({ start: true, currentMusic, currentIndex, playing: true, progress: 0, ...condition }, 0)
  }

  /** 房间知道下一首时直接换过去，不知道就要从本机的列表里选 */
  const pushNext = (isAutomatic: boolean) => {
    const music = getKnownNext(!isAutomatic)
    const { nextIndex, version } = room!.playback
    if (!music) {
      choosingUntil = Date.now() + CHOOSE_TIMEOUT
      choosingVersion = version
      return false
    }
    pushStart(music, nextIndex, isAutomatic ? { ifVersion: version } : onlyThisSong())
    return true
  }

  /** 后面没有歌了，停在这首歌的开头 */
  const pushEnd = () => { push({ playing: false, progress: 0, ifVersion: room!.playback.version }, 0) }

  /** 接连几首所有人都放不出来，就不再往下试 */
  const giveUp = () => {
    if (++failedCount < MAX_FAILED) return false
    failedCount = 0
    if (!isAway) device.notify('too_many_failed')
    if (canControl()) push({ playing: false, ifVersion: room!.playback.version }, 0)
    return true
  }

  /** 房间在等第一台设备出声，出声后才开始计时 */
  const reportStarted = () => {
    const { songVersion } = room!.playback
    if (startedVersion == songVersion) return
    startedVersion = songVersion
    void send({
      started: true,
      progress: toMs(device.getTime()),
      duration: toMs(device.getDuration()) || null,
      ifSongVersion: songVersion,
    }).then(isOk => {
      if (isOk) follow()
      else startedVersion = 0
    })
  }

  /** 告诉房间这一次播放在本机还有没有声音，换歌时不用等没有声音的设备 */
  const reportSilence = () => {
    // 刚选的歌还没有返回，不知道是哪一次播放。返回后会再来一次
    if (!isFollowing() || isAway || isBusy()) return
    const { songVersion } = room!.playback
    if (isSilent() == (failedVersion == songVersion)) return
    failedVersion = isSilent() ? songVersion : 0
    device.report({ failedSongVersion: failedVersion })
    if (failedVersion && !isEveryoneSilent()) device.notify('song_failed')
  }

  /** 提前告诉房间本机列表的下一首：其他人可以先加载，本机掉线了也有人接着放 */
  const announce = (track: Track | null) => {
    if (!isFollowing() || !isListOwner() || room!.playback.nextIndex > -1) return
    const { songVersion, nextMusic } = room!.playback
    announced = { version: songVersion, track }
    const music = toMusic(track)
    if (music ? isSameMusic(music, nextMusic) : !nextMusic) return
    device.send({ nextMusic: music, ifSongVersion: songVersion }).catch(() => {})
  }
  const announceNext = () => {
    const { songVersion, nextIndex } = room!.playback
    if (!isListOwner() || nextIndex > -1 || announced.version == songVersion) return
    announced.version = songVersion
    device.getNext().then(announce).catch(() => {})
  }

  /** 让播放器停下，正在加载的歌也不再出声 */
  const silence = () => {
    if (device.isPlaying() || status == 'loading') device.pause()
    if (status == 'loading') status = 'idle'
  }

  /** 本机停下来。只有自己一个人时房间也停下，否则房间照常放 */
  const sitOut = () => {
    if (canControl() && isAlone()) {
      if (willPlay()) push({ playing: false })
      return
    }
    setAway(true)
    device.notify('away')
    follow()
  }

  /** 跳到房间现在的进度 */
  const jump = () => {
    const time = getRoomTime(room!)
    jumpedAt = Date.now()
    isFarJump = Math.abs(time - device.getTime()) > FAR_JUMP
    driftingSince = 0
    // 房间在等第一台设备出声时，时间不走，不用提前
    device.seek(room!.playback.waiting ? time : time + lead)
  }

  /** 和房间差得多了才跳过去。总是跳不准时，隔得越来越久 */
  const align = () => {
    const { version } = room!.playback
    const now = Date.now()
    if (alignedVersion != version) {
      alignedVersion = version
      corrections = nextCorrectionAt = jumpedAt = 0
    }
    const behind = getRoomTime(room!) - device.getTime()
    if (Math.abs(behind) < TOLERANCE) return
    const waitUntil = Math.max(
      nextCorrectionAt,
      // 跳过去还没有出声的先等一等，出声以后会再来
      jumpedAt >= soundedAt ? jumpedAt + RETURN_TIME : 0,
      // 声音晚出来的设备提前跳过去，刚出声时在房间前面，等它停下来
      isLate && jumpedAt && behind < 0 ? soundedAt + LATE_TIME : 0,
    )
    if (now < waitUntil) {
      followTimer.start(follow, waitUntil - now)
      return
    }
    // 跳过去以后，一出声就差这么多，是跳转花的时间。放着放着才慢的是偶然卡住，不算
    if (jumpedAt && !isFarJump && (driftingSince || now) - soundedAt < (isLate ? LATE_TIME : STARTUP_TIME)) {
      lead = Math.max(0, Math.min(MAX_LEAD, lead + behind))
    }
    // 刚慢了一次可能是偶然，下一次还这样，就是声音出来得晚
    if (behind < 0) isLate = false
    else if (driftingSince && driftingSince - soundedAt < LATE_TIME) isLate = true
    nextCorrectionAt = now + 2_000 * 2 ** corrections++
    jump()
  }

  /** 换成房间现在的歌 */
  const load = (isPlaying: boolean) => {
    const { currentMusic, songVersion } = room!.playback
    loadedVersion = songVersion
    status = isPlaying ? 'loading' : 'idle'
    reached = 0
    device.load(currentMusic!, {
      time: getRoomTime(room!),
      duration: getRoomDuration(room!),
      isPlaying,
      track: isListOwner() && isSameMusic(toMusic(announced.track), currentMusic) ? announced.track : null,
    })
  }

  /** 到歌曲结束后 seconds 秒，或者不再等刚离开的人时，再来看要不要换歌 */
  const followLater = (seconds: number) => {
    const { playing, waiting, rate } = room!.playback
    const duration = getRoomDuration(room!)
    const delays = [
      playing && !waiting && duration ? (duration + seconds - getRoomTime(room!)) / rate * 1000 : 0,
      isEveryoneSilent() ? leftAt + RETURN_TIME - Date.now() : 0,
    ].filter(delay => delay > 0)
    if (delays.length) followTimer.start(follow, Math.ceil(Math.min(...delays)))
  }

  /** 本机不出声，但是其他人还在听：列表的主人接着告诉他们下一首是什么。仅房主可控时，房主还要替他们换歌 */
  const leadSilently = () => {
    const { currentMusic, songVersion, playing, waiting, version, nextIndex, nextMusic } = room!.playback
    if (!currentMusic || !playing) return
    if (!room!.members.some(({ clientId, isOnline, isAway }) => clientId != selfId && isOnline && !isAway)) return
    // 本机的播放列表跟着往后走，才知道再下一首是什么。应用重启后还没有接着听的，不去动它
    if (isJoined() && isListOwner()) {
      if (loadedVersion != songVersion) load(false)
      announceNext()
    }
    if (getLeaderId(room!, getMembers()) != selfId) return

    if (!waiting) failedCount = 0
    const isFailed = isAbandoned()
    if (!isFailed && !isOverBy(TOLERANCE)) {
      followLater(TOLERANCE)
      return
    }
    if (isFailed && giveUp()) return
    const change = (music: Music | null) => {
      if (music) pushStart(music, nextIndex, { ifVersion: version })
      else pushEnd()
    }
    const music = getKnownNext() ?? (isJoined() ? null : nextMusic)
    if (music || !isJoined()) {
      change(music)
      return
    }
    choosingUntil = Date.now() + CHOOSE_TIMEOUT
    void device.getNext().catch(() => null).then(track => {
      choosingUntil = 0
      if (room?.playback.version != version || !isAway) {
        follow()
        return
      }
      announced = { version: songVersion, track }
      change(toMusic(track))
    })
  }

  /** 让本机跟上房间。房间有任何变化、本机出声时都会执行，已经一致时什么也不做 */
  const follow = () => {
    if (!room || !isConnected) return
    followTimer.stop()
    if (isBusy()) return
    if (Date.now() < choosingUntil) {
      // 可能什么也没选出来
      followTimer.start(follow, choosingUntil - Date.now())
      return
    }
    if (isAway || !isJoined()) {
      leadSilently()
      return
    }
    const { currentMusic, songVersion, playing, waiting, rate } = room.playback
    if (!currentMusic) {
      if (device.isPlaying()) pushLocal()
      return
    }
    if (skips) {
      if (!isNextPending()) {
        skips--
        device.playNext('user')
        return
      }
      skipTimer.start(follow, songSince + ANNOUNCE_TIMEOUT - Date.now())
    }
    const time = getRoomTime(room)

    // 定时关闭到点以后，这首放完或者已经停下，就不再跟
    if (playing && device.isStopped() && (loadedVersion != songVersion || !device.isPlaying())) {
      silence()
      sitOut()
      return
    }

    // 要在加载之前：手机端的播放器加载时才创建，那时就要用房间的倍速
    if (device.getRate() != rate) device.setRate(rate)
    if (loadedVersion != songVersion || !device.getMusic()) {
      alignedVersion = 0
      // 又放同一首时，列表的主人也要换到它在列表里的位置，不然再下一首还是它
      const isRepeated = loadedVersion > 0 && isListOwner() && isSameMusic(toMusic(announced.track), currentMusic)
      if (status == 'failed' || isRepeated || !isSameMusic(device.getMusic(), currentMusic)) load(playing)
      else {
        // 还在放上一次的，不能把那个进度报告给房间
        if (loadedVersion && device.isPlaying() && Math.abs(device.getTime() - time) >= TOLERANCE) device.seek(time)
        if (status == 'ended') status = 'idle'
        loadedVersion = songVersion
      }
    }
    announceNext()

    if (!playing) {
      silence()
      if (Math.abs(device.getTime() - time) > TOLERANCE) device.seek(time)
      return
    }
    if (!waiting) failedCount = 0
    followLater(OVERDUE)
    if (status == 'loading') return
    if (status == 'failed' || (status == 'ended' && time >= endedAt - TOLERANCE)) {
      reportSilence()
      // 其他人听完了这首歌，不算因为放不出来而跳过
      if ((!isSilent() || isAbandoned() || isOverdue()) && isMyTurn()) device.playNext(isEveryoneSilent() ? status : 'ended')
      return
    }
    if (!device.isPlaying()) {
      status = 'loading'
      jump()
      device.play()
      return
    }
    if (waiting) reportStarted()
    else align()
  }

  const dropPushes = () => {
    pushTimer.stop()
    followTimer.stop()
    skipTimer.stop()
    pending = null
    choosingUntil = skips = 0
  }

  const reset = () => {
    dropPushes()
    joinedRoomId = ''
    isAway = false
    offline = null
    loadedVersion = NOT_LOADED
    startedVersion = failedVersion = failedCount = confirmedVersion = 0
    announced = { version: 0, track: null }
  }

  /** 断线期间在本机操作过。isPicked 是要让大家也跟上的 */
  const markOffline = (isPicked: boolean) => {
    if (!offline) return
    offline.isMoved = true
    if (isPicked) offline.isPicked = true
  }

  /** 断线以后各放各的 */
  const goOffline = () => {
    offline = { version: room!.playback.version, wasAway: isAway, isMoved: false, isPicked: false }
    // 还没有得到答复的操作，算是断线以后做的。有 ifVersion 的不是用户的操作
    const { start, playing, progress, ifVersion }: PlaybackInput = { ...sent, ...pending }
    if (start ? !loadedVersion : ifVersion == null && (progress != null || playing)) markOffline(true)
    if (playing === false && ifVersion == null) {
      markOffline(false)
      isAway = true
    }
    dropPushes()

    // 正等着房间换歌，现在只能自己接着放。本机放不出来的先等一等，也许马上就连上了
    const goOn = () => {
      if (isAway || !offline || offline.isMoved || !room?.playback.playing || (status != 'ended' && status != 'failed')) return
      device.playNext(status)
    }
    if (isSilent()) followTimer.start(goOn, RETURN_TIME)
    else goOn()
  }

  /** 又连上了。断线期间房间没有动过、本机动过，看要不要让房间跟上本机 */
  const goOnline = ({ version, wasAway, isMoved, isPicked }: OfflineState) => {
    offline = null
    // 下一首可能没有送到，或者已经变了
    announced.version = 0
    if (version == room!.playback.version && canControl() && device.getMusic()) {
      const isAudible = !isAway && (device.isPlaying() || status == 'loading')
      if (isAlone() ? isMoved : isAudible && (isPicked || (isMoved && isOverBy(-TOLERANCE)))) {
        pushLocal()
        setAway(false)
        return
      }
    }
    if (isAway && !wasAway) {
      // 没有歌是本机的播放列表放完了，不是谁按了暂停
      if (device.getMusic() && room!.playback.playing) device.notify('away')
      else setAway(false)
    }
    follow()
  }

  /** 用户要听房间的歌 */
  const wake = () => {
    device.clearStop()
    setAway(false)
  }

  /** 跟着现在这个房间放 */
  const resume = async() => {
    // 应用重启过，本机的播放列表还停在原处，房间可能已经放到了它的下一首
    const track = room && !isJoined() && isListOwner() ? await device.getNext().catch(() => null) : null
    if (!room) return
    if (track) announced = { version: 0, track }
    joinedRoomId = room.roomId
    // 之前没放出来的再试一次
    if (status == 'failed') loadedVersion = NOT_LOADED
    wake()
    follow()
  }

  return {
    bind(target: PartyDevice) {
      device = target
    },

    /** 房间或连接有变化 */
    update(state: LX.Party.StatePayload) {
      const prevRoom = room
      const wasConnected = isConnected
      if (state.room && prevRoom?.roomId == state.room.roomId && state.room.revision < prevRoom.revision) return
      const wasJoined = isJoined()
      room = state.room
      selfId = state.selfClientId
      isConnected = state.isConnected
      // 别人先动过，不用再等本机选出下一首
      if (prevRoom && room?.playback.version != prevRoom.playback.version) choosingUntil = 0
      if (room?.roomId != prevRoom?.roomId || room?.playback.songVersion != prevRoom?.playback.songVersion) {
        songSince = Date.now()
        leftAt = 0
      } else if (room && hasLostListener(prevRoom!, room)) leftAt = Date.now()

      if (prevRoom?.roomId != room?.roomId) {
        reset()
        if (wasJoined) device.setRate(null)
        if (room) {
          if (isEntering) return
          // 不会自己出声，由用户决定要不要接着听
          setAway(true)
          device.notify('still_in_room')
        } else if (wasJoined) {
          if (state.reason == 'member_removed') device.notify('removed')
          else if (state.reason == 'room_dismissed') {
            if (prevRoom!.ownerClientId != selfId) device.notify('dismissed')
          } else if (state.reason != 'room_left') device.notify('closed')
        }
      } else if (room && isConnected && !wasConnected) {
        // 断线期间的报告没有送到
        device.report({ isAway, failedSongVersion: failedVersion })
      }
      if (isJoined() && !isConnected) {
        if (!offline) goOffline()
      } else if (offline) goOnline(offline)
      else follow()
    },

    /** 创建或加入房间。request 完成时，新房间已经交给 update */
    async enter(request: () => Promise<unknown>) {
      isEntering = true
      try {
        await request()
      } finally {
        isEntering = false
      }
      await resume()
    },
    resume,

    /** 放队列里的某一首，-1 是队列放完以后的那一首 */
    playQueueItem(index: number) {
      const music = index < 0 ? room?.playback.nextMusic : room?.playback.queue[index]?.musicInfo
      if (!music || !isConnected) return
      if (!canControl()) {
        device.notify('host_only')
        return
      }
      joinedRoomId = room!.roomId
      skips = 0
      wake()
      pushStart(music, index)
    },

    /** 用户要在本机换歌之前先问一下。返回 true 表示不能控制房间，本机什么都不要动 */
    handleSelect() {
      if (!isLocked()) return false
      device.notify('host_only')
      return true
    },
    isLocked,

    /** 房间放歌时本机也会出声。房间现在停着也算 */
    willFollow: () => isJoined() && !isAway,

    /** 播放器出声了。跳转、缓冲以后也会再来一次 */
    onPlaying() {
      if (status != 'playing' || jumpedAt >= soundedAt) {
        soundedAt = Date.now()
        driftingSince = 0
      }
      status = 'playing'
      reached = device.getTime()
      if (isJoined()) setAway(false)
      reportSilence()
      follow()
    },

    /** 播放器的进度又往前走了。声音卡住时播放器自己不一定知道，放着放着就和房间错开了 */
    onProgress() {
      const now = Date.now()
      reached = Math.max(reached, device.getTime())
      // 中间可能改过播放列表或者播放顺序
      if (isFollowing() && isOverBy(-CONFIRM_TIME) && confirmedVersion != room!.playback.songVersion) {
        confirmedVersion = room!.playback.songVersion
        announced.version = 0
        announceNext()
      }
      if (status != 'playing' || !isFollowing() || isAway || !room!.playback.playing || Math.abs(getRoomTime(room!) - device.getTime()) < TOLERANCE) {
        driftingSince = 0
        if (now > jumpedAt + SETTLE_TIME) corrections = nextCorrectionAt = 0
        return
      }
      driftingSince ||= now
      if (now - driftingSince >= DRIFT_TIME) follow()
    },

    /** 这首歌在本机没有声音，其他人还在听：等他们听完一起换 */
    isWaitingForOthers: () => isFollowing() && !isAway && isSilent() && !isEveryoneSilent(),

    /** 这首歌在本机放不出来，不会再重试 */
    onFailed() {
      status = 'failed'
      reportSilence()
    },

    /** 本机换了歌，不是跟着房间换的 */
    onSelect(reason: 'select' | 'next' | 'previous' | 'auto') {
      status = 'loading'
      loadedVersion = choosingUntil = skips = reached = 0
      markOffline(reason != 'auto')
      if (isJoined()) setAway(false)
      if (!isFollowing()) return
      if (!canControl()) {
        device.notify('host_only')
        followTimer.start(follow, 0)
        return
      }
      const isAutomatic = reason == 'auto'
      push({
        start: true,
        currentMusic: device.getMusic(),
        currentIndex: -1,
        playing: true,
        progress: 0,
        ...(isAutomatic ? { ifVersion: choosingVersion } : reason == 'select' ? {} : onlyThisSong()),
      }, isAutomatic ? 0 : PUSH_DELAY)
    },

    /** 选好了本机列表的下一首 */
    onNextChosen: announce,

    /** 用户按了播放。返回 true 表示交给房间，播放器先不动 */
    onPlay() {
      markOffline(!room?.playback.playing)
      if (isJoined()) setAway(false)
      if (!isFollowing()) return false
      if (!willPlay()) {
        if (!canControl()) {
          device.notify('host_only')
          return true
        }
        push({ playing: true })
        return loadedVersion != room!.playback.songVersion
      }
      if (status == 'loading' || isBusy()) return false
      // 之前没放出来的再试一次
      if (status == 'failed') loadedVersion = NOT_LOADED
      follow()
      return true
    },

    /** 本机暂停了。isUser 为 false 时是定时关闭、拔掉耳机之类，不影响其他人 */
    onPause(isUser: boolean) {
      // 加载好以后也不会出声
      if (status == 'loading') status = 'idle'
      skips = 0
      if (offline) {
        markOffline(false)
        if (room!.playback.playing || device.isPlaying()) isAway = true
      }
      if (!isFollowing() || isAway || !willPlay()) return
      if (isUser && canControl()) push({ playing: false })
      else sitOut()
    },

    onSeek(time: number) {
      reached = Math.max(reached, time)
      markOffline(true)
      if (!isFollowing() || isAway) return
      if (canControl()) {
        push({ progress: toMs(time), ...onlyThisSong() })
        return
      }
      device.notify('host_only')
      alignedVersion = 0
      followTimer.start(follow, 0)
    },

    /** 返回 true 表示这是房间的倍速，不是本机的设置 */
    onRate(rate: number) {
      if (!isFollowing()) return false
      // 跟着房间改的倍速也会来到这里
      if (rate == (pending?.rate ?? sent?.rate ?? room!.playback.rate)) return true
      if (canControl()) push({ rate })
      else {
        device.notify('host_only')
        followTimer.start(follow, 0)
      }
      return true
    },

    /** 本机要换到下一首。返回 true 表示由房间决定，本机不用再选 */
    handleNext(reason: 'user' | 'ended' | 'failed' | 'removed') {
      if (reason == 'ended' || reason == 'failed') {
        if (reason == 'ended' && status != 'ended' && isJoined()) {
          endedAt = Math.max(reached, getRoomTime(room!))
        }
        status = reason
        reportSilence()
      }
      if (!isFollowing()) {
        if (reason == 'user') markOffline(true)
        return false
      }
      // 歌曲从本机的列表里删掉了，房间照常放
      if (reason == 'removed') return true
      if (reason == 'user') {
        if (!canControl()) {
          device.notify('host_only')
          return true
        }
        wake()
        if (isNextPending()) {
          skips++
          follow()
          return true
        }
        return pushNext(false)
      }
      if (isAway || isBusy() || !willPlay()) return true
      if (isSilent() && !isAbandoned() && !isOverdue()) {
        followLater(OVERDUE)
        return true
      }
      if (reason == 'failed' && giveUp()) return true
      // 刚好有人拖回去了，本机也要从那里接着放
      if (isMyTurn() && (reason == 'failed' || getRoomTime(room!) >= endedAt - OVERDUE)) return pushNext(true)
      follow()
      return true
    },

    /** 本机的列表里没有下一首。返回 true 表示停不停由房间决定 */
    handleNoNext(isUser: boolean) {
      choosingUntil = 0
      if (!isFollowing()) return false
      if (!isUser) pushEnd()
      return true
    },

    /** 本机要换到上一首。返回 true 表示已经处理，false 表示从本机的列表里选 */
    handlePrevious() {
      if (!isFollowing()) return false
      if (!canControl()) {
        device.notify('host_only')
        return true
      }
      const { queue, currentIndex } = room!.playback
      const previous = queue[currentIndex - 1]
      if (!previous && isListOwner()) return false
      skips = 0
      wake()
      if (previous) pushStart(previous.musicInfo, currentIndex - 1, onlyThisSong())
      // 不知道别人的列表里上一首是什么，就从头放这一首
      else push({ progress: 0, playing: true, ...onlyThisSong() }, 0)
      return true
    },

    /** 接下来放哪一首。undefined 表示按本机的播放列表来，null 表示现在还不知道 */
    getNext(): Track | null | undefined {
      if (!isJoined()) return undefined
      const { queue, currentMusic } = room!.playback
      const isInStep = isConnected || isSameMusic(device.getMusic(), currentMusic)
      const isChoosing = Date.now() < choosingUntil
      const others = isInStep ? getOthersNext() : null
      const next = queue[getNextIndex()]?.musicInfo ?? (isChoosing && isSameMusic(others, currentMusic) ? null : others)
      if (next) return { musicInfo: next, listId: null, isTempPlay: true }
      return isFollowing() && !isListOwner() && !isChoosing ? null : undefined
    },

    /** 播放队列界面要显示的内容。没有跟着房间放时为 null，显示本机的播放列表 */
    getUpcoming() {
      if (!isJoined()) return null
      const index = getNextIndex()
      return {
        queue: index < 0 ? [] : room!.playback.queue.slice(index).map((item, offset) => ({ ...item, index: index + offset })),
        nextMusic: getOthersNext(),
        /** 队列放完以后接着放本机的播放列表 */
        isListOwner: isListOwner() || !room!.playback.currentMusic,
      }
    },
  }
}

export type PartyPlayer = ReturnType<typeof createPartyPlayer>
