// 听歌时间同步接到桌面端数据库、同步连接和设置页上的部分。同步规则本身在 listening-sync.test.js 里
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { afterEach, beforeEach, describe, it, mock } = require('node:test')
const vue = require('vue')
const load = require('../scripts/test-utils/load-ts-module')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const { mountNodes } = require('../scripts/test-utils/mount-nodes')
const { createTestStorageRoot } = require('./storage/helpers/test-storage-root')

const src = file => path.join(__dirname, '../src', file)
const ipcNames = load(src('common/ipcNames.ts'))
const names = ipcNames.WIN_MAIN_RENDERER_EVENT_NAME
const constants = load(src('common/constants_sync.ts'))
const phoneId = '00000001-0000-4000-8000-000000000001'
const settle = async() => { for (let i = 0; i < 30; i++) await new Promise(resolve => { setImmediate(resolve) }) }

const bucket = playedMs => ({ baselinePlayedMs: 0, livePlayedMs: playedMs, baselineActiveMs: 0, liveActiveMs: playedMs, playedMs, activeMs: playedMs })
const track = (id, playedMs, playCount) => ({ ...bucket(playedMs), source: 'wy', sourceTrackId: id, name: id, singer: '歌手', durationMs: null, playCount })
/** 数据库给出的本机计数 */
const createStats = (tracks, updatedAtMs = 1) => {
  const total = tracks.reduce((sum, item) => sum + item.playedMs, 0)
  return { version: 1, total: bucket(total), daily: [{ ...bucket(total), localDay: '2026-12-23' }], tracks, updatedAtMs }
}

const openRoot = t => {
  const fixture = createTestStorageRoot('listening')
  t.after(() => { fixture.cleanup() })
  return fixture.path
}
const open = (t, { directory = openRoot(t) } = {}) => {
  const previous = { lx: global.lx, lxDataPath: global.lxDataPath }
  t.after(() => { Object.assign(global, previous) })
  const app = {
    directory,
    stats: createStats([track('a', 60_000, 2)]),
    setting: { 'sync.enable': true, 'sync.mode': 'client' },
    events: [],
    logs: [],
  }
  global.lxDataPath = directory
  global.lx = { appSetting: app.setting, worker: { dbService: { playbackGetListeningStats: async() => app.stats, playbackCommit: async value => value, playbackStart: async value => value } } }
  const listeningTime = load(src('main/modules/sync/listeningTime.ts'), {
    '@common/constants_sync': constants,
    '@common/ipcNames': ipcNames,
    '@common/listeningTime/sync': load(src('common/listeningTime/sync.ts')),
    '@main/storage/atomicJsonFile': load(src('main/storage/atomicJsonFile.ts'), { '../../common/storage/canonicalJson': load(src('common/storage/canonicalJson.ts')) }),
    '@main/modules/winMain/main': { sendEvent(name) { app.events.push(name) } },
    './log': { r_warn(...args) { app.logs.push(args) }, r_error(...args) { app.logs.push(args) } },
  })
  app.handler = load(src('main/modules/sync/client/modules/listeningTime/handler.ts'), { '@main/modules/sync/listeningTime': listeningTime }).default
  const handlers = {}
  load(src('main/modules/winMain/rendererEvent/playback.ts'), {
    '@common/ipcNames': ipcNames,
    '@common/mainIpc': { mainHandle(name, callback) { handlers[name] = params => callback({ params }) } },
    '@common/storage/playbackValidation': new Proxy({}, { get: () => value => value }),
    '@main/modules/sync/listeningTime': listeningTime,
  }).default()
  app.invoke = async(name, params) => handlers[name](params)
  app.getPage = async() => {
    const { total, daily, tracks, devices } = await app.invoke(names.playback_listening_get)
    return { total: total.playedMs, today: daily.map(item => [item.localDay, item.playedMs]), tracks: tracks.map(item => [item.sourceTrackId, item.playedMs, item.playCount]), devices }
  }
  app.file = path.join(directory, constants.File.clientDataPath, constants.File.listeningTimeJSON)
  return app
}
const createSocket = () => {
  const closers = []
  const socket = {
    moduleReadys: {},
    uploads: [],
    onClose(callback) { closers.push(callback) },
    close() { for (const callback of closers) callback() },
    remoteQueueListeningTime: {
      async listening_sync_push(upload) {
        socket.uploads.push(upload)
        return 'pc:2'
      },
    },
  }
  return socket
}
const connect = async(app, { updates = [] } = {}) => {
  const socket = createSocket()
  const { known } = await app.handler.listening_sync_get_state(socket)
  const revisions = Object.fromEntries(updates.map(update => [update.id, update.revision]))
  const uploads = await app.handler.listening_sync_apply(socket, { name: '电脑', revisions, updates })
  await app.handler.listening_sync_finished(socket, Object.fromEntries(uploads.map(upload => [upload.id, 'pc:1'])))
  return { socket, uploads, ids: Object.keys(known) }
}
const phoneCounts = { id: phoneId, name: '手机', revision: 'phone:1', ms: 5_000, plays: 2, days: { '2026-12-22': 2_000, '2026-12-23': 3_000 }, songs: [{ source: 'wy', id: 'a', name: 'a', singer: '歌手', ms: 1_000, plays: 1 }, { source: 'wy', id: 'b', name: 'b', singer: '歌手', ms: 4_000, plays: 1 }] }

describe('桌面端的听歌时间同步', () => {
  beforeEach(() => { mock.timers.enable({ apis: ['setTimeout'] }) })
  afterEach(() => { mock.timers.reset() })

  it('连接后上传本机的计数，页面显示合计；关掉同步只显示本机的', async t => {
    const app = open(t)
    const own = { total: 60_000, today: [['2026-12-23', 60_000]], tracks: [['a', 60_000, 2]], devices: [] }
    assert.deepEqual(await app.getPage(), own)
    assert.equal(fs.existsSync(app.file), false)

    const { uploads, ids } = await connect(app, { updates: [phoneCounts] })
    assert.deepEqual(uploads, [{ id: ids[0], from: '', ms: 60_000, plays: 2, days: { '2026-12-23': 60_000 }, songs: [{ source: 'wy', id: 'a', name: 'a', singer: '歌手', ms: 60_000, plays: 2 }] }])
    assert.deepEqual(app.events, [names.playback_listening_changed])
    const total = { total: 65_000, today: [['2026-12-23', 63_000], ['2026-12-22', 2_000]], tracks: [['a', 61_000, 3], ['b', 4_000, 1]], devices: [{ name: '手机', playedMs: 5_000 }] }
    assert.deepEqual(await app.getPage(), total)

    for (const change of [{ 'sync.enable': false }, { 'sync.enable': true, 'sync.mode': 'server' }]) {
      Object.assign(app.setting, change)
      assert.deepEqual(await app.getPage(), own)
    }
    // 重启后，没连上时也有上次的合计
    app.setting['sync.mode'] = 'client'
    assert.deepEqual(await open(t, { directory: app.directory }).getPage(), total)
  })

  it('播放记录存盘后隔 30 秒上传变化的部分，断开以后不再上传', async t => {
    const app = open(t)
    const { socket, ids } = await connect(app)
    const play = async(tracks, name) => {
      app.stats = createStats(tracks)
      await app.invoke(name, {})
      mock.timers.tick(30_000)
      await settle()
    }
    await play([track('a', 60_000, 2), track('b', 15_000, 1)], names.playback_commit)
    await play([track('a', 60_000, 3), track('b', 15_000, 1)], names.playback_start)
    assert.deepEqual(socket.uploads.map(({ id, from, ms, plays, songs }) => [id, from, ms, plays, songs.map(song => song.id)]), [
      [ids[0], 'pc:1', 75_000, 3, ['b']],
      [ids[0], 'pc:2', 75_000, 4, ['a']],
    ])
    socket.close()
    await play([track('a', 90_000, 3), track('b', 15_000, 1)], names.playback_commit)
    assert.equal(socket.uploads.length, 2)
    assert.deepEqual(app.logs, [])
  })

  it('存盘的数据坏了会留个备份重新开始，暂时读不出来时不动它', async t => {
    const app = open(t)
    fs.mkdirSync(path.dirname(app.file), { recursive: true })
    fs.writeFileSync(app.file, '{"version":1,')
    await connect(app)
    assert.deepEqual(fs.readdirSync(path.dirname(app.file)).map(name => name.replace(/\d+$/, '')).sort(), ['listeningTime.v1.json', 'listeningTime.v1.json.corrupt-'])

    const blocked = open(t)
    fs.mkdirSync(blocked.file, { recursive: true }) // 用目录代替读取出错的文件
    await assert.rejects(blocked.handler.listening_sync_get_state(createSocket()))
    assert.equal((await blocked.getPage()).total, 60_000, '页面仍显示本机的')
    fs.rmdirSync(blocked.file)
    assert.equal((await connect(blocked)).uploads.length, 1)
  })

  it('服务端支持时才参与', async() => {
    const { featureVersion } = load(src('main/modules/sync/client/modules/index.ts'), Object.fromEntries(['list', 'dislike', 'party', 'listProfile', 'listeningTime'].map(name => [`./${name}`, {}])))
    const { getEnabledFeatures } = load(src('main/modules/sync/client/sync/handler.ts'), { '../modules': { featureVersion } }).default
    for (const type of ['server', 'desktop-app']) {
      assert.deepEqual(await getEnabledFeatures({}, type, { listeningTime: 1 }), { listeningTime: {} })
      for (const version of [undefined, 2]) assert.deepEqual(await getEnabledFeatures({}, type, { listeningTime: version }), {})
    }
  })
})

describe('设置里的听歌时间', () => {
  it('其他设备的听歌时间变了，会重新读取', async() => {
    const listeners = {}
    const overview = { version: 1, total: { playedMs: 5 }, daily: [], tracks: [], updatedAtMs: 1, devices: [{ name: '手机', playedMs: 5 }] }
    const playback = load(src('renderer/utils/playback.ts'), {
      '@common/ipcNames': ipcNames,
      '@common/rendererIpc': { rendererInvoke: async() => overview, rendererOn(name, listener) { listeners[name] = listener }, rendererOff(name) { Reflect.deleteProperty(listeners, name) } },
    })
    const state = load(src('renderer/store/listeningTime/state.ts'), { '@common/utils/vueTools': vue })
    const unmountHooks = []
    load(src('renderer/core/useApp/useSync.ts'), {
      '@common/utils/vueTools': { ...vue, onBeforeUnmount(hook) { unmountHooks.push(hook) } },
      '@common/constants_sync': constants,
      '@renderer/utils/ipc': { onSyncAction: () => () => {} },
      '@renderer/utils/playback': playback,
      '@renderer/store': {},
      '@renderer/store/setting': {},
      '@renderer/store/listeningTime/action': load(src('renderer/store/listeningTime/action.ts'), { '@renderer/utils/playback': playback, './state': state }),
    }).default()
    listeners[names.playback_listening_changed]({})
    await settle()
    assert.deepEqual(state.listeningTimeStats, overview)
    for (const hook of unmountHooks) hook()
    assert.deepEqual(listeners, {})
  })

  const HOUR = 3_600_000
  const mount = (t, devices, playedMs) => {
    const listeningTimeStats = vue.reactive({ version: 1, total: { playedMs }, daily: [], tracks: [], updatedAtMs: 0, devices })
    const { root, unmount } = mountNodes(loadVueSfc(src('renderer/views/Setting/components/SettingListeningTime.vue'), {
      '@common/utils/vueTools': vue,
      '@common/utils/listeningTime': load(src('common/utils/listeningTime.ts')),
      '@renderer/store/listeningTime/state': { listeningTimeStats },
    }).default)
    t.after(unmount)
    const getDevices = () => {
      const title = root.find(node => node.type == 'h3' && node.textContent == '各设备')
      return title && title.parent.findAll(node => node.type == 'span').map(node => node.textContent)
    }
    return { getDevices, listeningTimeStats }
  }

  it('在其他设备上听过时，列出每台设备听了多久，从多到少', async t => {
    const { getDevices, listeningTimeStats } = mount(t, [], 2 * HOUR)
    assert.equal(getDevices(), null)
    Object.assign(listeningTimeStats, { total: { playedMs: 6 * HOUR }, devices: [{ name: '手机', playedMs: 3 * HOUR }, { name: '', playedMs: HOUR }, { name: '没用过', playedMs: 0 }] })
    await vue.nextTick()
    assert.deepEqual(getDevices(), ['手机', '3小时0分钟', '这台电脑', '2小时0分钟', '未命名的设备', '1小时0分钟'])
  })
})
