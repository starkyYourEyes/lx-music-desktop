// 桌面端 src/common/listeningTime 和手机端 src/shared/listeningTime 是同一份代码，改动时两边一起改

// 服务端给每台设备存一份只增不减的累计计数，用编号区分，合计就是各份之和。
// 本机的计数是一直累加的总数：其中 base 那部分已经算在别的编号名下，剩下的属于现在的编号。
// 一份计数只能接着服务端现有的内容往上加。接不上时（恢复过旧数据，或者别的设备带着同样的数据在用）
// 就换个新编号从头累加，到目前为止的内容里服务端还没有的另存一份。
// 另存的编号前四组和原来的相同，称为一组：同一组里的内容可能有重叠，要合在一起比较。

type Digest = LX.Sync.ListeningTime.Digest
type Song = LX.Sync.ListeningTime.Song
type Upload = LX.Sync.ListeningTime.Upload
type Update = LX.Sync.ListeningTime.Update
type ClientState = LX.Sync.ListeningTime.ClientState
type ServerState = LX.Sync.ListeningTime.ServerState
type Remote = Pick<LX.Sync.ServerSyncListeningTimeActions, 'listening_sync_push'>

export interface ListeningCounts extends Digest {
  /** 播放次数从什么时候开始记的，桌面端没有 */
  since?: number
  /** 每天听了多少毫秒，键是 YYYY-MM-DD */
  days: Record<string, number>
  /** 键是 `${source}:${id}` */
  songs: Record<string, Song>
}

interface Device {
  name: string
  /** 这一组里有本机的内容：本机以前用的编号，或者从备份里恢复来的。服务端没有时由本机补上 */
  own: boolean
  /** 内容和服务端的这个版本相同，不知道时为空 */
  revision: string
  counts: ListeningCounts
}
type Devices = Record<string, Device>

/** 存在本机的同步数据 */
export interface ListeningSyncData {
  version: 1
  /** 本机正在累加的计数的编号 */
  id: string
  /** 本机在服务端的名字 */
  name: string
  /** 换编号时本机已有的计数，它们算在别的编号名下 */
  base: ListeningCounts | null
  /** 其他编号的计数，键是编号 */
  devices: Devices
}

interface Host {
  /** 读出本机的全部计数。只能是已经存盘的，否则程序崩溃后服务端会比本机多 */
  readLocal: () => Promise<ListeningCounts>
  read: () => Promise<ListeningSyncData | null>
  write: (data: ListeningSyncData) => Promise<void>
  createId: () => string
  /** ms 毫秒后执行一次，返回取消的方法 */
  delay: (callback: () => void, ms: number) => () => void
  /** 其他设备的计数变了 */
  onChange: () => void
  onError: (message: string, error: unknown) => void
}

/** 播放时最多隔多久上传一次，毫秒 */
const PUSH_DELAY = 30_000
/** 其他设备的变化隔多久存盘一次，没来得及存的下次连接时会补发，毫秒 */
const SAVE_DELAY = 60_000
/** 有这么多天的时长分毫不差，就是同一段历史，不会是巧合 */
const MIN_SAME_DAYS = 5
const MIN_DAY_MS = 60_000

const NOTHING: Digest = { ms: 0, plays: 0 }
const isAhead = (a: Digest, b: Digest) => a.ms > b.ms || a.plays > b.plays
const isEmpty = (counts: ListeningCounts) => !isAhead(counts, NOTHING)
export const getSongKey = (song: Pick<Song, 'source' | 'id'>) => `${song.source}:${song.id}`

export const createCounts = (): ListeningCounts => ({ ms: 0, plays: 0, days: {}, songs: {} })

const combine = (a: ListeningCounts, b: ListeningCounts, sign: 1 | -1): ListeningCounts => {
  const add = (x = 0, y = 0) => Math.max(0, x + sign * y)
  const counts: ListeningCounts = { ms: add(a.ms, b.ms), plays: add(a.plays, b.plays), days: { ...a.days }, songs: { ...a.songs } }
  const since = Math.min(a.since ?? Infinity, b.since ?? Infinity)
  if (since < Infinity) counts.since = since
  for (const [day, ms] of Object.entries(b.days)) counts.days[day] = add(counts.days[day], ms)
  for (const [key, song] of Object.entries(b.songs)) {
    const old = counts.songs[key]
    counts.songs[key] = { ...(old ?? song), ms: add(old?.ms, song.ms), plays: add(old?.plays, song.plays) }
  }
  return counts
}
export const addCounts = (a: ListeningCounts, b: ListeningCounts) => combine(a, b, 1)
const subtractCounts = (a: ListeningCounts, b?: ListeningCounts | null) => combine(a, b ?? createCounts(), -1)
const sumCounts = (list: ListeningCounts[]) => list.reduce(addCounts, createCounts())
const sumSongs = ({ songs }: ListeningCounts): ListeningCounts => Object.values(songs).reduce(
  (sum, song) => ({ ...sum, ms: sum.ms + song.ms, plays: sum.plays + song.plays }),
  createCounts(),
)

/** a 的每一项都不比 b 少 */
const isCovering = (a: ListeningCounts, b: ListeningCounts) => !isAhead(b, a) &&
  Object.entries(b.days).every(([day, ms]) => ms <= (a.days[day] ?? 0)) &&
  Object.entries(b.songs).every(([key, song]) => !isAhead(song, a.songs[key] ?? NOTHING))

/** 两份计数里可能重叠的部分，只会多估，不会少估 */
const getCommon = (a: ListeningCounts, b: ListeningCounts): ListeningCounts => {
  const common = createCounts()
  /** 没有记在任何一首歌名下的 */
  const others = [a, b].map(counts => subtractCounts(counts, sumSongs(counts)))
  common.ms = Math.min(others[0].ms, others[1].ms)
  common.plays = Math.min(others[0].plays, others[1].plays)
  for (const [key, song] of Object.entries(a.songs)) {
    const other = b.songs[key]
    if (!other) continue
    const same = common.songs[key] = { ...song, ms: Math.min(song.ms, other.ms), plays: Math.min(song.plays, other.plays) }
    common.ms += same.ms
    common.plays += same.plays
  }
  for (const [day, ms] of Object.entries(a.days)) common.days[day] = Math.min(ms, b.days[day] ?? 0, common.ms)
  return common
}

const isSameHistory = (a: ListeningCounts, b: ListeningCounts) =>
  Object.entries(a.days).filter(([day, ms]) => ms >= MIN_DAY_MS && ms === b.days[day]).length >= MIN_SAME_DAYS

/** counts 比 known 多出来的部分，counts 必须覆盖 known */
const getUpload = (counts: ListeningCounts, known: ListeningCounts = createCounts()): Omit<Upload, 'id' | 'from'> => ({
  ms: counts.ms,
  plays: counts.plays,
  ...(counts.since ? { since: counts.since } : {}),
  days: Object.fromEntries(Object.entries(counts.days).filter(([day, ms]) => ms > (known.days[day] ?? 0))),
  songs: Object.entries(counts.songs).filter(([key, song]) => isAhead(song, known.songs[key] ?? NOTHING)).map(([, song]) => song),
})

/** 收下服务端发来的内容；只有变化的部分时接在 old 后面 */
const applyUpdate = (update: Update, old: ListeningCounts = createCounts()): ListeningCounts => {
  const { days, songs } = update.from ? old : createCounts()
  const counts: ListeningCounts = { ms: update.ms, plays: update.plays, days: { ...days, ...update.days }, songs: { ...songs } }
  if (update.since) counts.since = update.since
  for (const song of update.songs) counts.songs[getSongKey(song)] = song
  return counts
}

const hashText = (text: string, seed = 0) => {
  let hash = 0x811c9dc5 ^ seed
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d)
  return (hash ^ (hash >>> 13)) >>> 0
}
/** 内容的校验值，和各项的顺序无关。服务端 listeningTime/store.ts 里有同样的算法，要一起改 */
const getHash = (counts: ListeningCounts) => {
  let hash = hashText(`${counts.ms}:${counts.plays}`)
  const add = (text: string) => { hash = (hash + hashText(text)) % 0x100000000 }
  for (const [day, ms] of Object.entries(counts.days)) if (ms) add(`${day}:${ms}`)
  for (const [key, { ms, plays }] of Object.entries(counts.songs)) if (ms || plays) add(`${key}:${ms}:${plays}`)
  return hash
}

/** 接不上任何版本，服务端不会收，而是重新交换一次 */
const createRefreshRequest = (id: string): Upload => ({ id, from: 'refresh', ...getUpload(createCounts()) })

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value == 'object' && value != null && !Array.isArray(value)
const parseCount = (value: unknown) => typeof value == 'number' && value > 0 && Number.isSafeInteger(Math.floor(value)) ? Math.floor(value) : 0
const parseCounts = (value: unknown): ListeningCounts => {
  const counts = createCounts()
  if (!isRecord(value)) return counts
  counts.ms = parseCount(value.ms)
  counts.plays = parseCount(value.plays)
  if (parseCount(value.since)) counts.since = parseCount(value.since)
  for (const [day, ms] of Object.entries(isRecord(value.days) ? value.days : {})) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) counts.days[day] = parseCount(ms)
  }
  for (const song of Object.values(isRecord(value.songs) ? value.songs : {})) {
    if (!isRecord(song) || typeof song.source != 'string' || typeof song.id != 'string' || !song.id) continue
    const item = { source: song.source, id: song.id, name: String(song.name ?? ''), singer: String(song.singer ?? ''), ms: parseCount(song.ms), plays: parseCount(song.plays) }
    counts.songs[getSongKey(item)] = item
  }
  return counts
}

const idRxp = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
/** 由内容决定的编号：几台设备恢复了同一份没有编号的旧备份时，各自得出的是同一组 */
const createContentId = (counts: ListeningCounts) => {
  const text = `${counts.ms}:${counts.plays}:${getHash(counts)}`
  const hex = [1, 2, 3, 4].map(seed => hashText(text, seed).toString(16).padStart(8, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

const getGroup = (id: string) => id.slice(0, 24)
/** 和 ids 同组的编号，包括它们自己 */
const getGroupIds = (devices: Devices, ids: string[]) => {
  const groups = new Set(ids.map(getGroup))
  return Object.keys(devices).filter(id => groups.has(getGroup(id)))
}
const getOwnIds = (devices: Devices) => getGroupIds(devices, Object.keys(devices).filter(id => devices[id].own))
const sumDevices = (devices: Devices, ids: string[]) => sumCounts(ids.map(id => devices[id].counts))
/** 编号丢过，或者恢复了没有编号的旧备份：编号不一样，内容却是同一段历史 */
const findSameHistory = (devices: Devices, counts: ListeningCounts) => Object.keys(devices).filter(id => isSameHistory(devices[id].counts, counts))

/**
 * 本机的内容 counts 里，ids 这几份还没有的部分另存一份，归到 id 那一组。
 * 别的编号名下有同一段历史时（本机的数据库可能换成了另一台设备的），也要算上它们，并且归到它们那一组
 */
const addRest = (devices: Devices, id: string, name: string, counts: ListeningCounts, ids: string[], createId: () => string) => {
  const same = findSameHistory(devices, counts)
  const known = [...new Set([...ids, ...getGroupIds(devices, same)])]
  for (const id of known) devices[id] = { ...devices[id], own: true }
  const rest = subtractCounts(counts, getCommon(counts, sumDevices(devices, known)))
  if (!isEmpty(rest)) devices[getGroup(same[0] ?? id) + createId().slice(24)] = { name, own: true, revision: '', counts: rest }
}
/** previous 里和本机有关的各组，devices 里还没有的部分都补上 */
const addOwn = (devices: Devices, previous: Devices, createId: () => string) => {
  const ownIds = getOwnIds(previous)
  for (const group of new Set(ownIds.map(getGroup))) {
    const ids = ownIds.filter(id => getGroup(id) == group)
    const counts = sumDevices(previous, ids)
    const { name } = previous[ids.find(id => previous[id].own) ?? ids[0]]
    addRest(devices, ids[0], name, counts, getGroupIds(devices, ids), createId)
  }
}
/** 本机现在的编号能不能接着用，counts 是它名下的全部内容 */
const canContinue = (devices: Devices, previous: Devices, id: string, counts: ListeningCounts) => {
  const old = devices[id]
  if (old && !isCovering(counts, old.counts)) return false
  // 同一段历史已经在别的编号名下
  if (findSameHistory(devices, counts).some(other => !old || getGroup(other) != getGroup(id))) return false
  // 别的设备刚从这份里分出来的，可能和这次要加的是同一段
  const sumOthers = (list: Devices) => sumDevices(list, getGroupIds(list, [id]).filter(other => other != id))
  const added = subtractCounts(sumOthers(devices), sumOthers(previous))
  return isEmpty(getCommon(subtractCounts(counts, old?.counts), added))
}

/** 检查存盘或备份里的同步数据，不能用时返回 null */
export const parseListeningSyncData = (value: unknown): ListeningSyncData | null => {
  if (!isRecord(value) || value.version !== 1 || typeof value.id != 'string' || !idRxp.test(value.id)) return null
  const devices: Devices = {}
  for (const [id, device] of Object.entries(isRecord(value.devices) ? value.devices : {})) {
    if (!idRxp.test(id) || !isRecord(device)) continue
    devices[id] = {
      name: typeof device.name == 'string' ? device.name : '',
      own: device.own === true,
      revision: typeof device.revision == 'string' ? device.revision : '',
      counts: parseCounts(device.counts),
    }
  }
  return {
    version: 1,
    id: value.id,
    name: typeof value.name == 'string' ? value.name : '',
    base: isRecord(value.base) ? parseCounts(value.base) : null,
    devices,
  }
}

/** 备份只带和本机有关的部分，其他设备的计数以服务端为准 */
export const getListeningSyncBackup = (data: ListeningSyncData): ListeningSyncData => ({
  ...data,
  devices: Object.fromEntries(getOwnIds(data.devices).map(id => [id, data.devices[id]])),
})

/**
 * 用备份替换本机的计数时，同步数据要跟着换：替换前后的计数都算在原来的编号名下，本机从新编号重新累加。
 * 两边都没有同步过时返回 null，编号等到同步时再生成。
 */
export const restoreListeningSyncData = (
  current: { data: ListeningSyncData | null, counts: ListeningCounts },
  backup: { data: ListeningSyncData | null, counts: ListeningCounts },
  createId: () => string,
): ListeningSyncData | null => {
  if (!current.data && !backup.data) return null
  const getOwn = ({ id, name, base, devices }: ListeningSyncData, counts: ListeningCounts): Devices =>
    ({ ...devices, [id]: { name, own: true, revision: '', counts: subtractCounts(counts, base) } })
  const devices: Devices = current.data ? getOwn(current.data, current.counts) : {}
  if (backup.data) addOwn(devices, getOwn(backup.data, backup.counts), createId)
  else if (!isCovering(current.counts, backup.counts)) {
    addOwn(devices, { [createContentId(backup.counts)]: { name: '', own: true, revision: '', counts: backup.counts } }, createId)
  }
  return { version: 1, id: createId(), name: current.data?.name ?? '', base: backup.counts, devices }
}

export const createListeningSync = (host: Host) => {
  const state: {
    data: ListeningSyncData | null
    /** 服务端现有的、本机正在累加的那份计数。重启后就不知道了 */
    sent: { id: string, revision: string, counts: ListeningCounts } | null
    /** 正在交换的，完成后就是 sent */
    exchanging: { id: string, revision: string, counts: ListeningCounts } | null
    /** 交换完成、可以上传的连接 */
    remote: Remote | null
    isPushing: boolean
    /** 交换期间收到的变化。完成后再处理，重新交换的话就作废，服务端会连同它们一起重新发来 */
    pending: Update[]
  } = { data: null, sent: null, exchanging: null, remote: null, isPushing: false, pending: [] }
  let cancelPush: (() => void) | null = null
  let cancelSave: (() => void) | null = null
  let tail: Promise<unknown> = Promise.resolve()
  /** 存盘的数据已经换成备份里的，内存里的还是旧的，两边对不上 */
  let isReplaced = false

  /** 读写 data 的操作排队执行 */
  const run = async<T>(task: () => Promise<T>): Promise<T> => {
    const result = tail.then(async() => {
      if (isReplaced) throw new Error('listening time was restored from a backup, restart to continue')
      return task()
    })
    tail = result.catch(() => {})
    return result
  }

  const load = async() => {
    state.data ??= await host.read()
    if (!state.data) {
      const data: ListeningSyncData = { version: 1, id: host.createId(), name: '', base: null, devices: {} }
      // 编号先存好再用：上传以后才丢的话，同样的计数会换个编号再算一次
      await host.write(data)
      state.data = data
    }
    return state.data
  }
  const save = async() => {
    cancelSave?.()
    cancelSave = null
    if (state.data) await host.write(state.data)
  }

  /** 服务端现有的各份计数 */
  const getKnown = (server: ServerState, data: ListeningSyncData): Devices => {
    const updates = new Map(server.updates.map(update => [update.id, update]))
    const known: Devices = {}
    for (const [id, revision] of Object.entries(server.revisions)) {
      const update = updates.get(id)
      const old = state.exchanging?.id == id ? state.exchanging.counts : data.devices[id]?.counts
      if (!old && (!update || update.from)) throw new Error('missing listening time counts')
      known[id] = { name: update?.name ?? data.devices[id]?.name ?? '', own: false, revision, counts: update ? applyUpdate(update, old) : old }
    }
    return known
  }

  /** 请服务端重新交换一次，完成之前不上传，收到的变化也先放着 */
  const refresh = (id: string) => {
    const connection = state.remote
    state.remote = null
    connection?.listening_sync_push(createRefreshRequest(id)).catch(error => { host.onError('refresh listening time failed:', error) })
  }

  const push = async() => {
    const connection = state.remote
    if (!connection) return
    if (state.isPushing) {
      onLocalChange()
      return
    }
    state.isPushing = true
    try {
      const current = await run(async() => {
        const { id, base } = await load()
        return { id, counts: subtractCounts(await host.readLocal(), base) }
      })
      const { sent } = state
      // 读计数的时候连接可能断了，或者开始重新交换了，完成后会再来一次
      if (state.remote !== connection || sent?.id != current.id || isCovering(sent.counts, current.counts)) return
      const revision = await connection.listening_sync_push({ id: current.id, from: sent.revision, ...getUpload(current.counts, sent.counts) })
      // 没有收下时服务端会重新交换一次；这期间已经换过的话，以交换的结果为准
      if (revision != null && state.sent === sent) state.sent = { ...current, revision }
    } catch (error) {
      host.onError('listening_sync_push failed:', error)
    } finally {
      state.isPushing = false
    }
  }
  const onLocalChange = () => {
    if (!state.remote) return
    cancelPush ??= host.delay(() => {
      cancelPush = null
      void push()
    }, PUSH_DELAY)
  }

  const receive = async(updates: Update[]) => run(async() => {
    if (!state.remote) {
      state.pending.push(...updates)
      return
    }
    const { devices, id } = await load()
    for (const update of updates) {
      if (getGroup(update.id) == getGroup(id)) {
        // 别的设备带着同样的数据在用，要重新看看怎么接下去
        refresh(id)
        continue
      }
      const old = devices[update.id]
      devices[update.id] = {
        name: update.name,
        own: old?.own ?? false,
        // 中间漏了一次的话先凑合显示，下次连接时重新要一份
        revision: !update.from || update.from == old?.revision ? update.revision : '',
        counts: applyUpdate(update, old?.counts),
      }
    }
    cancelSave ??= host.delay(() => { run(save).catch(error => { host.onError('save listening time failed:', error) }) }, SAVE_DELAY)
    host.onChange()
  })

  return {
    /** 每次交换由服务端发起，先问本机有什么 */
    getState: async() => run(async() => {
      state.remote = null
      const data = await load()
      const exchanging = state.sent?.id == data.id ? state.sent : { id: data.id, revision: '', counts: subtractCounts(await host.readLocal(), data.base) }
      state.exchanging = exchanging
      const result: ClientState = { known: {} }
      const add = (id: string, revision: string, counts: ListeningCounts) => {
        result.known[id] = { hash: getHash(counts), ...(revision ? { revision } : {}) }
      }
      for (const [id, { own, revision, counts }] of Object.entries(data.devices)) if (own || revision) add(id, revision, counts)
      add(exchanging.id, exchanging.revision, exchanging.counts)
      return result
    }),

    /** 收下服务端的计数，返回服务端还没有的 */
    apply: async(server: ServerState) => run(async() => {
      state.pending = []
      const data = await load()
      const local = await host.readLocal()
      const known = getKnown(server, data)
      const devices = { ...known }
      const { id, name, base, devices: previous } = data
      const counts = subtractCounts(local, base)
      const isReset = base != null && !isCovering(local, base)
      if (!isReset && canContinue(devices, previous, id, counts)) {
        Reflect.deleteProperty(devices, id)
        addOwn(devices, previous, host.createId)
      } else {
        if (isReset) {
          // 本机的计数清空过，或者换成了更旧的：现有的和以前各份比较
          addOwn(devices, previous, host.createId)
          addRest(devices, id, name, local, [...getOwnIds(devices), ...(known[id] ? [id] : [])], host.createId)
        } else addOwn(devices, { ...previous, [id]: { name, own: true, revision: '', counts } }, host.createId)
        data.id = host.createId()
        data.base = local
      }
      data.devices = devices

      const uploads: Upload[] = Object.entries(devices).filter(([id]) => !known[id]).map(([id, device]) => {
        return { id, ...(device.name ? { name: device.name } : {}), from: '', ...getUpload(device.counts) }
      })
      const old = known[data.id]
      const exchanging = { id: data.id, revision: old?.revision ?? '', counts: subtractCounts(local, data.base) }
      if (!isCovering(old?.counts ?? createCounts(), exchanging.counts)) uploads.push({ id: data.id, from: exchanging.revision, ...getUpload(exchanging.counts, old?.counts) })
      state.exchanging = exchanging
      data.name = server.name
      await save()
      host.onChange()
      return uploads
    }),

    /** 交换完成 */
    finish(connection: Remote, revisions: Record<string, string>) {
      const { data, exchanging } = state
      if (!data || !exchanging || isReplaced) return
      state.remote = connection
      state.sent = { ...exchanging, revision: revisions[exchanging.id] ?? exchanging.revision }
      for (const [id, revision] of Object.entries(revisions)) if (data.devices[id]) data.devices[id].revision = revision
      onLocalChange()
      if (state.pending.length) void receive(state.pending.splice(0))
    },

    /** 连接断开 */
    disconnect(connection: Remote) {
      if (state.remote !== connection) return
      state.remote = null
      cancelPush?.()
      cancelPush = null
    },

    /** 其他设备的计数变了 */
    receive,

    /** 用备份替换存盘的计数和同步数据。排在正在进行的读写后面，成功以后到重启应用之前不再同步 */
    replace: async(task: (data: ListeningSyncData | null) => Promise<void>) => run(async() => {
      await task(state.data ?? await host.read())
      isReplaced = true
    }),

    onLocalChange,

    /** 各份计数之和，以及其他设备各听了多久；local 是本机的全部计数。没有同步过时返回 null */
    getTotal: async(local: ListeningCounts) => run(async() => {
      state.data ??= await host.read()
      const { data } = state
      if (!data) return null
      const ownIds = new Set(getOwnIds(data.devices))
      const names = new Map<string, number>()
      for (const [id, { name, counts }] of Object.entries(data.devices)) {
        // 数据是从另一台设备带来的话，那台设备名下的也列出来
        if (!ownIds.has(id) || (name && name != data.name)) names.set(name, (names.get(name) ?? 0) + counts.ms)
      }
      return {
        counts: sumCounts([subtractCounts(local, data.base), ...Object.values(data.devices).map(device => device.counts)]),
        devices: [...names].map(([name, ms]) => ({ name, ms })),
      }
    }),
  }
}
