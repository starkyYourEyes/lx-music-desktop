// 桌面端 build-config/listening-sync.test.js 和手机端 test/shared/listeningSync.test.cjs 除了加载方式都一样，改动时两边一起改
const assert = require('node:assert/strict')
const path = require('node:path')
const { describe, it } = require('node:test')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const {
  createCounts, createListeningSync, getListeningSyncBackup, parseListeningSyncData, restoreListeningSyncData,
} = loadTsModule(path.resolve(__dirname, '../src/common/listeningTime/sync.ts'))

const clone = value => value == null ? value : JSON.parse(JSON.stringify(value))
const settle = async(turns = 20) => { for (let i = 0; i < turns; i++) await new Promise(resolve => setImmediate(resolve)) }
let ids = 0
// 前四组不同的才算不同的编号
const createId = () => `${String(++ids).padStart(8, '0')}-0000-4000-8000-${String(ids).padStart(12, '0')}`

/** 听了一段时间 */
const listen = (counts, name, seconds, { day = '2026-12-23', plays = 1 } = {}) => {
  const key = `kw:${name}`
  const song = counts.songs[key] ?? { source: 'kw', id: name, name, singer: '歌手', ms: 0, plays: 0 }
  counts.songs[key] = { ...song, ms: song.ms + seconds * 1000, plays: song.plays + plays }
  counts.days[day] = (counts.days[day] ?? 0) + seconds * 1000
  counts.ms += seconds * 1000
  counts.plays += plays
}
/** 听了好几天，长到足够认出是同一段历史 */
const listenDays = (counts, prefix, days = 6, seconds = 100) => {
  for (let i = 0; i < days; i++) listen(counts, prefix + i, seconds + i, { day: `2026-11-0${i + 1}` })
}

/** 按协议写的服务端：一份计数只能接着现有的版本往上加，接不上的不收，重新交换一次 */
const createServer = () => {
  const devices = new Map()
  const links = new Set()
  const getRevision = (device, revision = device.revision) => `${device.epoch}:${revision}`
  const getRevisions = () => Object.fromEntries([...devices.values()].map(device => [device.id, getRevision(device)]))
  const read = (device, from) => {
    const isChanged = item => from == null || item.revision > from
    return {
      id: device.id,
      name: device.name,
      ms: device.ms,
      plays: device.plays,
      revision: getRevision(device),
      ...(from == null ? {} : { from: getRevision(device, from) }),
      days: Object.fromEntries([...device.days].filter(([, item]) => isChanged(item)).map(([day, item]) => [day, item.ms])),
      songs: [...device.songs.values()].filter(isChanged).map(({ revision, ...song }) => song),
    }
  }
  const push = (upload, name, known) => {
    const old = devices.get(upload.id)
    const group = [...devices.values()].filter(device => device !== old && device.id.slice(0, 24) == upload.id.slice(0, 24))
    if (upload.from !== (old ? getRevision(old) : '')) return null
    if ((known || !old) && group.some(device => known?.[device.id] != getRevision(device))) return null
    if (known && !old && [...devices.keys()].some(id => !known[id])) return null
    if (!old && !upload.ms && !upload.plays) return []
    const device = old ?? { id: upload.id, epoch: `e${++ids}`, revision: 0, ms: 0, plays: 0, days: new Map(), songs: new Map() }
    devices.set(device.id, device)
    const from = device.revision++
    const { revision } = device
    for (const key of ['ms', 'plays']) assert.ok(upload[key] >= device[key], '计数变小了')
    Object.assign(device, { name: upload.name ?? name, ms: upload.ms, plays: upload.plays })
    for (const [day, ms] of Object.entries(upload.days)) device.days.set(day, { ms, revision })
    for (const song of upload.songs) device.songs.set(song.id, { ...song, revision })
    if (old) return [read(device, from)]
    return [read(device), ...group.map(other => read(other, other.revision++)).map(update => ({ ...update, revision: getRevision(devices.get(update.id)) }))]
  }
  const receive = (link, uploads, known) => {
    server.uploads.push(...clone(uploads))
    const updates = []
    let isRefused = false
    for (const upload of clone(uploads)) {
      const changes = push(upload, link.device.name, known)
      if (!changes) isRefused = true
      for (const update of changes ?? []) {
        updates.push(update)
        if (known) known[update.id] = update.revision
      }
    }
    for (const other of updates.length ? links : []) if (other !== link) other.device.sync.receive(clone(updates))
    return isRefused ? null : Object.fromEntries(updates.map(({ id, revision }) => [id, revision]))
  }
  const server = {
    devices,
    uploads: [],
    /** 每次交换发给设备的内容 */
    sent: [],
    links,
    total: () => [...devices.values()].reduce((sum, device) => sum + device.ms, 0),
    async exchange(link, { beforeFinish } = {}) {
      const { sync, name } = link.device
      for (let i = 0; i < 5; i++) {
        const { known } = clone(await sync.getState())
        const updates = [...devices.values()].filter(device => known[device.id]?.revision != getRevision(device)).map(device => {
          const [epoch, from] = (known[device.id]?.revision ?? '').split(':')
          return read(device, epoch == device.epoch ? Number(from) : undefined)
        })
        const revisions = getRevisions()
        server.sent.push(updates)
        const uploads = sync.apply(clone({ name, revisions, updates }))
        links.add(link)
        const result = receive(link, await uploads, revisions)
        if (!result) continue
        await beforeFinish?.()
        sync.finish(link.remote, result)
        return
      }
      assert.fail('一直交换不完')
    },
    async connect(device, options) {
      const link = {
        device,
        isOpen: true,
        remote: {
          async listening_sync_push(upload) {
            if (!link.isOpen) return new Promise(() => {}) // 断开的连接上不会有回应
            const result = receive(link, [upload])
            if (!result) server.exchange(link)
            return result && (result[upload.id] ?? upload.from)
          },
        },
        close() {
          links.delete(link)
          link.isOpen = false
          device.sync.disconnect(link.remote)
        },
      }
      await server.exchange(link, options)
      await settle()
      return link
    },
  }
  return server
}

const createDevice = (name, { counts = createCounts(), saved = null } = {}) => {
  const timers = new Set()
  const device = {
    name,
    counts,
    saved,
    writes: 0,
    errors: [],
    readLocal: async() => clone(device.counts),
    /** 重启后内存里的东西都没了，只剩存盘的 */
    restart() {
      timers.clear()
      device.sync = createListeningSync({
        readLocal: async() => device.readLocal(),
        read: async() => clone(device.saved),
        write: async data => { device.writes++; device.saved = clone(data) },
        createId,
        delay(callback, ms) {
          const timer = { callback, ms }
          timers.add(timer)
          return () => { timers.delete(timer) }
        },
        onChange() {},
        onError: (message, error) => { device.errors.push(`${message} ${error.message}`) },
      })
    },
    /** 让到时间的定时器执行 */
    async wait(ms = 30_000) {
      for (const timer of [...timers]) {
        if (timer.ms > ms) continue
        timers.delete(timer)
        timer.callback()
      }
      await settle()
    },
    listen(...args) {
      listen(device.counts, ...args)
      device.sync.onLocalChange()
    },
    total: async() => (await device.sync.getTotal(clone(device.counts)))?.counts ?? device.counts,
  }
  device.restart()
  return device
}
const seconds = counts => counts.ms / 1000
/** 每台设备看到的合计 */
const totals = async(...devices) => Promise.all(devices.map(async device => seconds(await device.total())))

describe('听歌时间同步', () => {
  it('两台设备连上以后都显示合计，各自的计数不变', async() => {
    const server = createServer()
    const pc = createDevice('电脑')
    const phone = createDevice('手机')
    listen(pc.counts, 'a', 100)
    listen(phone.counts, 'a', 30, { day: '2026-12-22' })
    listen(phone.counts, 'b', 50)
    await server.connect(pc)
    await server.connect(phone)

    for (const device of [pc, phone]) {
      const total = await device.total()
      assert.deepEqual([seconds(total), total.plays, total.days], [180, 3, { '2026-12-22': 30000, '2026-12-23': 150000 }])
      assert.deepEqual([total.songs['kw:a'].ms, total.songs['kw:a'].plays, total.songs['kw:b'].ms], [130000, 2, 50000])
    }
    assert.deepEqual((await pc.sync.getTotal(pc.counts)).devices, [{ name: '手机', ms: 80000 }])
    assert.equal(seconds(pc.counts), 100)
  })

  it('其他设备按名字列出各听了多久，本机以前的编号算本机的，同名的另一台不算', async() => {
    const server = createServer()
    const phone = createDevice('手机')
    const same = createDevice('手机')
    const pc = createDevice('电脑')
    listen(phone.counts, 'a', 10)
    listen(same.counts, 'b', 20)
    listen(pc.counts, 'c', 40)
    ;(await server.connect(phone)).close()
    phone.counts = createCounts() // 换了编号
    listen(phone.counts, 'd', 1)
    for (const device of [same, pc, phone]) await server.connect(device)
    const getDevices = async device => (await device.sync.getTotal(clone(device.counts))).devices
    assert.deepEqual(await totals(phone, same, pc), [71, 71, 71])
    assert.deepEqual(await getDevices(phone), [{ name: '手机', ms: 20000 }, { name: '电脑', ms: 40000 }])
    assert.deepEqual(await getDevices(pc), [{ name: '手机', ms: 31000 }])
  })

  it('连接期间只上传变化的部分，30 秒内的合成一次', async() => {
    const server = createServer()
    const pc = createDevice('电脑')
    const phone = createDevice('手机')
    listenDays(pc.counts, 'old')
    await server.connect(pc)
    await server.connect(phone)
    server.uploads.length = 0
    pc.listen('a', 15)
    pc.listen('a', 15, { plays: 0 })
    assert.equal(server.uploads.length, 0)
    await pc.wait()
    assert.deepEqual(server.uploads.map(upload => upload.songs.map(song => [song.id, song.ms])), [[['a', 30000]]])
    assert.equal(seconds(await phone.total()), seconds(pc.counts))
    await pc.wait()
    assert.equal(server.uploads.length, 1, '没有新的变化就不再上传')
  })

  it('断线或关掉期间听的，重新连上后补传，也只传变化的部分', async() => {
    const server = createServer()
    const phone = createDevice('手机')
    const pc = createDevice('电脑')
    listenDays(phone.counts, 'old')
    await server.connect(pc)
    let link = await server.connect(phone)
    for (const [name, restart] of [['a', () => {}], ['b', () => { phone.restart() }]]) {
      link.close()
      phone.listen(name, 40)
      await phone.wait()
      restart()
      server.uploads.length = 0
      link = await server.connect(phone)
      assert.deepEqual(server.uploads.map(upload => upload.songs.map(song => song.id)), [[name]])
      assert.equal(seconds(await pc.total()), seconds(phone.counts))
    }
    link.close()
    phone.restart()
    server.uploads.length = 0
    await server.connect(phone)
    assert.deepEqual(server.uploads, [], '没有变化就不上传')
  })

  it('上传以后没有收到回应：服务端收没收下都不会漏，也不会多算', async() => {
    for (const isReceived of [false, true]) {
      const server = createServer()
      const pc = createDevice('电脑')
      const link = await server.connect(pc)
      pc.listen('a', 10)
      const { listening_sync_push: push } = link.remote
      link.remote.listening_sync_push = async upload => {
        if (isReceived) await push(upload)
        throw new Error('timeout')
      }
      await pc.wait()
      assert.deepEqual([server.total(), pc.errors], [isReceived ? 10000 : 0, ['listening_sync_push failed: timeout']])
      link.remote.listening_sync_push = push
      pc.listen('b', 10)
      await pc.wait()
      assert.equal(server.total(), 20000)
      assert.deepEqual(await totals(pc), [20])
    }
  })

  it('读计数的时候断线了，不会耽误重新连上以后的上传', async() => {
    const server = createServer()
    const pc = createDevice('电脑')
    const link = await server.connect(pc)
    const { readLocal } = pc
    pc.readLocal = async() => {
      link.close()
      pc.readLocal = readLocal
      return readLocal()
    }
    pc.listen('a', 10)
    await pc.wait()
    assert.equal(server.total(), 0)
    await server.connect(pc)
    pc.listen('b', 10)
    await pc.wait()
    assert.equal(server.total(), 20000)
  })

  it('重新连接只收缺的部分，中间漏掉的变化也会补上', async() => {
    const server = createServer()
    const pc = createDevice('电脑')
    const phone = createDevice('手机')
    listenDays(pc.counts, 'old')
    await server.connect(pc)
    let link = await server.connect(phone)
    link.close()
    pc.listen('a', 10)
    await pc.wait()
    phone.restart()
    link = await server.connect(phone)
    assert.deepEqual(server.sent.at(-1).map(update => update.songs.map(song => song.id)), [['a']])

    // 丢了一次通知：之后的变化照收，但版本停在丢之前的，下次连接时补上
    const { receive } = phone.sync
    phone.sync.receive = async() => {}
    pc.listen('lost', 10)
    await pc.wait()
    phone.sync.receive = receive
    pc.listen('b', 10)
    await pc.wait()
    assert.equal((await phone.total()).songs['kw:lost'], undefined)
    assert.equal(seconds(await phone.total()), seconds(pc.counts))
    link.close()
    await server.connect(phone)
    assert.equal((await phone.total()).songs['kw:lost'].ms, 10000)
  })

  it('交换期间收到的变化，完成以后再处理', async() => {
    const server = createServer()
    const pc = createDevice('电脑')
    const phone = createDevice('手机')
    await server.connect(pc)
    await server.connect(phone, {
      async beforeFinish() {
        pc.listen('a', 10)
        await pc.wait()
        assert.deepEqual(await totals(phone), [0])
      },
    })
    assert.deepEqual(await totals(phone), [10])
  })

  it('编号先存盘再上传；其他设备的变化隔一段时间才存', async() => {
    const server = createServer()
    const pc = createDevice('电脑')
    await pc.sync.getState()
    assert.ok(pc.saved.id)
    const phone = createDevice('手机')
    await server.connect(pc)
    await server.connect(phone)
    const { writes } = pc
    phone.listen('a', 10)
    await phone.wait()
    assert.equal(pc.writes, writes)
    await pc.wait(60_000)
    assert.equal(pc.writes, writes + 1)
    assert.equal(pc.saved.devices[phone.saved.id].counts.ms, 10000)
  })

  it('没有同步过时什么也不显示、不生成编号', async() => {
    const pc = createDevice('电脑')
    pc.listen('a', 10)
    assert.equal(await pc.sync.getTotal(pc.counts), null)
    assert.equal(pc.saved, null)
  })

  it('换到另一个服务端：带上自己的计数，不带别的设备的', async() => {
    const home = createServer()
    const friend = createServer()
    const pc = createDevice('电脑')
    const phone = createDevice('手机')
    const guest = createDevice('朋友')
    listen(pc.counts, 'a', 100)
    listen(phone.counts, 'b', 10)
    listen(guest.counts, 'c', 1)
    await home.connect(pc)
    ;(await home.connect(phone)).close()
    await friend.connect(guest)
    const link = await friend.connect(phone)
    assert.equal(friend.total(), 11000)
    assert.deepEqual(await totals(phone), [11])
    link.close()
    await home.connect(phone)
    assert.equal(home.total(), 110000, '朋友的计数没有带回来')
    assert.deepEqual(await totals(phone), [110])
  })

  it('服务端的数据丢了，设备会把自己的重新传上来', async() => {
    const pc = createDevice('电脑')
    const phone = createDevice('手机')
    listenDays(pc.counts, 'a')
    listen(phone.counts, 'b', 10)
    const first = createServer()
    ;(await first.connect(pc)).close()
    ;(await first.connect(phone)).close()
    const second = createServer()
    await second.connect(phone)
    await second.connect(pc)
    assert.equal(second.total(), pc.counts.ms + 10000)
    assert.deepEqual(await totals(phone, pc), Array(2).fill(second.total() / 1000))
  })
})

describe('两份计数有共同的历史', () => {
  it('本机恢复了旧数据：从服务端找回之后的部分，再听的照样算进去', async() => {
    const server = createServer()
    const pc = createDevice('电脑')
    const phone = createDevice('手机')
    listen(pc.counts, 'a', 100)
    ;(await server.connect(pc)).close()
    const old = clone({ counts: pc.counts, saved: pc.saved })
    pc.listen('b', 50)
    ;(await server.connect(pc)).close()

    Object.assign(pc, old)
    pc.restart()
    pc.listen('c', 5)
    let link = await server.connect(pc)
    assert.deepEqual(await totals(pc), [155])
    pc.listen('b', 20)
    await pc.wait()
    await server.connect(phone)
    assert.deepEqual(await totals(pc, phone), [175, 175])
    // 之后就是普通的重启、重连
    link.close()
    pc.restart()
    pc.listen('d', 7)
    link = await server.connect(pc)
    assert.deepEqual(await totals(pc, phone), [182, 182])
  })

  it('复制了数据目录的两台设备各算各的，共同的历史只算一次', async() => {
    const server = createServer()
    const old = createDevice('旧电脑')
    listen(old.counts, 'a', 100)
    await server.connect(old)
    const copy = createDevice('新电脑', clone({ counts: old.counts, saved: old.saved }))
    await server.connect(copy)
    old.listen('b', 10)
    await old.wait()
    copy.listen('c', 20)
    await copy.wait()
    old.listen('d', 40)
    await old.wait()
    assert.deepEqual(await totals(old, copy), [170, 170])
    for (const device of [old, copy]) assert.equal((await device.total()).songs['kw:a'].ms, 100000)
    assert.equal(server.total(), 170000)
    const devices = await Promise.all([old, copy].map(async device => (await device.sync.getTotal(device.counts)).devices))
    assert.deepEqual(devices, [[{ name: '新电脑', ms: 20000 }], [{ name: '旧电脑', ms: 150000 }]])
  })

  it('复制以后都没有连接过，各自听的都算', async() => {
    const server = createServer()
    const old = createDevice('旧电脑')
    listen(old.counts, 'a', 100)
    ;(await server.connect(old)).close()
    const copy = createDevice('新电脑', clone({ counts: old.counts, saved: old.saved }))
    old.listen('b', 10)
    copy.listen('c', 20)
    await server.connect(old)
    await server.connect(copy)
    assert.deepEqual(await totals(old, copy), [130, 130])
  })

  it('本机的计数清空后从头累加，之前的仍在合计里', async() => {
    const server = createServer()
    const pc = createDevice('电脑')
    listen(pc.counts, 'a', 100)
    ;(await server.connect(pc)).close()
    for (const [name, total] of [['b', 110], ['c', 120], ['d', 130]]) {
      pc.counts = createCounts()
      pc.restart()
      ;(await server.connect(pc)).close()
      pc.listen(name, 10)
      ;(await server.connect(pc)).close()
      assert.deepEqual(await totals(pc), [total])
    }
    assert.equal(server.total(), 130000)
  })

  it('编号丢了也能认出服务端已有的同一段历史', async() => {
    const server = createServer()
    const pc = createDevice('电脑')
    listenDays(pc.counts, 'a')
    const old = clone(pc.counts)
    ;(await server.connect(pc)).close()
    pc.listen('new', 10)
    pc.saved = null
    pc.restart()
    ;(await server.connect(pc)).close()
    assert.equal(server.total(), pc.counts.ms)

    // 编号和最近的计数都丢了
    const { ms } = pc.counts
    pc.counts = old
    pc.saved = null
    pc.restart()
    await server.connect(pc)
    assert.deepEqual([server.total(), (await pc.total()).ms], [ms, ms])
    pc.listen('b', 10)
    await pc.wait()
    assert.deepEqual([server.total(), (await pc.total()).ms], [ms + 10000, ms + 10000])
  })

  describe('只有数据库换成了旧电脑的，同步用的编号还是新电脑自己的：旧电脑的历史不再算一次', () => {
    const cases = {
      '新电脑听过别的歌': async(pc, connect) => { pc.listen('b', 10) },
      '新电脑听过的歌，旧电脑同一天听得更久': async(pc, connect) => { pc.listen('a0', 10, { day: '2026-11-01' }) },
      '新电脑以前换回过自己的旧数据': async(pc, connect) => {
        pc.listen('b', 4)
        await connect()
        const counts = clone(pc.counts)
        pc.listen('c', 6)
        await connect()
        pc.counts = counts
        pc.restart()
      },
    }
    for (const [name, use] of Object.entries(cases)) {
      it(name, async() => {
        const server = createServer()
        const old = createDevice('旧电脑')
        const pc = createDevice('新电脑')
        listenDays(old.counts, 'a')
        const history = seconds(old.counts)
        await server.connect(old)
        const connect = async() => { (await server.connect(pc)).close() }
        await connect()
        await use(pc, connect)
        await connect()
        assert.deepEqual(await totals(old, pc), [history + 10, history + 10])

        old.listen('d', 30) // 复制的时候旧电脑还没有上传
        pc.counts = clone(old.counts)
        pc.restart()
        await server.connect(pc)
        assert.deepEqual(await totals(pc), [history + 40])
        await old.wait()
        pc.listen('e', 5)
        await pc.wait()
        assert.deepEqual(await totals(old, pc), [history + 45, history + 45])
      })
    }
  })

  it('数据库坏了，先用空的听了几首，再把原来的放回去，以前的历史不再算一次', async() => {
    const server = createServer()
    const pc = createDevice('电脑')
    const connect = async() => { (await server.connect(pc)).close() }
    listenDays(pc.counts, 'a')
    const history = clone(pc.counts)
    await connect()
    pc.counts = createCounts()
    pc.restart()
    await connect()
    pc.listen('b', 10)
    await connect()

    pc.counts = clone(history)
    pc.restart()
    await connect()
    assert.deepEqual(await totals(pc), [seconds(history) + 10])
    pc.listen('c', 5)
    await connect()
    assert.deepEqual(await totals(pc), [seconds(history) + 15])
  })

  it('刚开始用、只听过几首的设备，不会被当成另一台设备的旧版本', async() => {
    const server = createServer()
    const pc = createDevice('电脑')
    const phone = createDevice('手机')
    for (const name of ['a', 'b', 'c']) {
      listen(pc.counts, name, 100)
      listen(phone.counts, name, 10)
    }
    await server.connect(pc)
    await server.connect(phone)
    assert.equal(server.total(), 330000)
  })
})

describe('用备份替换计数', () => {
  const backUp = device => clone({ counts: device.counts, data: device.saved && getListeningSyncBackup(device.saved) })
  /** 换掉存盘的数据，重启后才用上 */
  const replace = async(device, backup) => {
    const { counts, data } = clone(backup)
    let saved
    await device.sync.replace(async current => {
      saved = clone(restoreListeningSyncData({ data: current, counts: device.counts }, { data: parseListeningSyncData(data), counts }, createId))
    })
    return () => {
      Object.assign(device, { counts, saved })
      device.restart()
    }
  }
  const restore = async(device, backup) => { (await replace(device, backup))() }

  it('换手机：旧手机的历史只算一次，两台都能继续用', async() => {
    const server = createServer()
    const old = createDevice('旧手机')
    const next = createDevice('新手机')
    listen(old.counts, 'a', 100)
    ;(await server.connect(old)).close()
    listen(next.counts, 'x', 3)
    ;(await server.connect(next)).close()
    const backup = backUp(old)
    assert.deepEqual(backup.data.devices, {})
    old.listen('b', 10)
    ;(await server.connect(old)).close()

    await restore(next, backup)
    next.listen('c', 20)
    await server.connect(next)
    assert.deepEqual(await totals(next), [133])
    await server.connect(old)
    old.listen('d', 40)
    await old.wait()
    assert.deepEqual(await totals(old, next), [173, 173])
    assert.equal(server.total(), 173000)
  })

  it('备份里有旧手机还没上传的内容，两台都传上来也只算一次', async() => {
    const server = createServer()
    const old = createDevice('旧手机')
    const next = createDevice('新手机')
    listen(old.counts, 'a', 100)
    ;(await server.connect(old)).close()
    old.listen('b', 10)
    await restore(next, backUp(old))
    await server.connect(next)
    assert.deepEqual(await totals(next), [110])
    await server.connect(old)
    old.listen('b', 5)
    await old.wait()
    assert.deepEqual(await totals(old, next), [115, 115])
  })

  it('在同一台手机上恢复旧备份，合计不变小也不重复', async() => {
    const server = createServer()
    const phone = createDevice('手机')
    listen(phone.counts, 'a', 100)
    let link = await server.connect(phone)
    const backups = [backUp(phone), { counts: clone(phone.counts), data: null }]
    phone.listen('b', 10)
    let total = 110
    for (const backup of [...backups, ...backups]) {
      link.close()
      await restore(phone, backup)
      phone.listen('c', 5)
      total += 5
      assert.deepEqual(await totals(phone), [total])
      link = await server.connect(phone)
      assert.deepEqual(await totals(phone), [total])
      assert.equal(server.total(), total * 1000)
    }
  })

  it('恢复备份以后要重启，在那之前不再同步；没有恢复成的照常同步', async() => {
    const server = createServer()
    const pc = createDevice('电脑')
    const phone = createDevice('手机')
    await server.connect(pc)
    listen(phone.counts, 'a', 100)
    const backup = backUp(phone)
    await server.connect(phone)
    await assert.rejects(phone.sync.replace(async() => { throw new Error('写不进去') }), /写不进去/)
    phone.listen('b', 10)
    await phone.wait()
    assert.deepEqual(await totals(phone, pc), [110, 110])

    phone.listen('c', 5)
    const { writes } = phone
    const restart = await replace(phone, backup)
    // 应用还开着：该上传的、收到的变化和重新连接都不再处理
    await phone.wait()
    await assert.rejects(phone.sync.receive([]), /restart/)
    await assert.rejects(server.connect(phone), /restart/)
    assert.deepEqual([phone.writes, server.total()], [writes, 110_000])

    restart()
    await server.connect(phone)
    assert.deepEqual(await totals(phone, pc), [115, 115])
  })

  it('交换到一半时恢复备份，剩下的步骤不再处理', async() => {
    const server = createServer()
    const pc = createDevice('电脑')
    const phone = createDevice('手机')
    await server.connect(pc)
    listen(phone.counts, 'a', 100)
    let restart
    await server.connect(phone, {
      async beforeFinish() {
        pc.listen('b', 10)
        await pc.wait() // 这时收到的变化要等交换完成才处理
        restart = await replace(phone, backUp(phone))
      },
    })
    phone.listen('a', 1)
    await phone.wait()
    assert.deepEqual([server.total(), phone.errors], [110_000, []])
    restart()
    await server.connect(phone)
    assert.deepEqual(await totals(phone, pc), [110, 110])
  })

  it('重装以后恢复没有编号的旧备份，服务端已有的不再算一次', async() => {
    const server = createServer()
    const phone = createDevice('手机')
    listenDays(phone.counts, 'a')
    const backup = { counts: clone(phone.counts), data: null }
    listen(phone.counts, 'b', 10)
    ;(await server.connect(phone)).close()
    const { ms } = phone.counts

    for (const isSynced of [false, true]) {
      const again = createDevice('手机')
      if (isSynced) (await server.connect(again)).close()
      await restore(again, backup)
      const link = await server.connect(again)
      assert.deepEqual([server.total(), (await again.total()).ms], [ms, ms])
      link.close()
    }
  })

  it('两边都没有同步过时，恢复备份不生成编号', () => {
    assert.equal(restoreListeningSyncData({ data: null, counts: createCounts() }, { data: null, counts: createCounts() }, createId), null)
  })

  it('坏掉的同步数据不能用，能用的部分逐项检查', () => {
    for (const value of [null, 1, [], {}, { version: 2, id: createId() }, { version: 1, id: '__proto__' }]) assert.equal(parseListeningSyncData(value), null)
    const id = createId()
    const other = createId()
    const data = parseListeningSyncData(JSON.parse(`{"version":1,"id":"${id}","base":{"ms":-1,"plays":1.5,"days":{"x":1,"2026-12-23":5,"__proto__":3}},"devices":{"__proto__":{"own":true},"${other}":{"own":true,"counts":{"ms":5,"songs":{"wrong":{"source":"kw","id":"1","ms":"9","plays":2},"x":{"id":3}}}}}}`))
    assert.deepEqual(data, {
      version: 1,
      id,
      name: '',
      base: { ms: 0, plays: 1, days: { '2026-12-23': 5 }, songs: {} },
      devices: { [other]: { name: '', own: true, revision: '', counts: { ms: 5, plays: 0, days: {}, songs: { 'kw:1': { source: 'kw', id: '1', name: '', singer: '', ms: 0, plays: 2 } } } } },
    })
  })
})

describe('和服务端的约定', () => {
  it('内容的校验值和服务端算出来的一样', async() => {
    const song = (name, ms) => ({ source: 'kw', id: `kw_${name}`, name, singer: 'S', ms, plays: 1 })
    const id = createId()
    const device = createDevice('电脑', {
      counts: { ms: 3000, plays: 2, days: { '2026-12-22': 1000, '2026-12-23': 2000 }, songs: { 'kw:kw_a': song('a', 1000), 'kw:kw_b': song('b', 2000) } },
      saved: { version: 1, id, name: '', base: null, devices: {} },
    })
    // 服务端的 tests/listeningTime.test.ts 里是同一个数
    const state = { hash: 3591443668 }
    assert.deepEqual(await device.sync.getState(), { known: { [id]: state } })

    // 服务端重启后版本号全都作废，知道版本时也要给校验值，不然每次重启都要全部重传
    const server = createServer()
    const link = await server.connect(device)
    const phone = createDevice('手机')
    await server.connect(phone)
    link.close()
    const revision = `${server.devices.get(id).epoch}:1`
    for (const { sync } of [device, phone]) assert.deepEqual((await sync.getState()).known[id], { ...state, revision })
  })
})
