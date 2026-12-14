const assert = require('node:assert/strict')
const path = require('node:path')
const { test } = require('node:test')
const loadTsModule = require('../scripts/test-utils/load-ts-module')
const likedModules = require('../scripts/test-utils/platform-liked')

const root = path.resolve(__dirname, '..')
const { createLikedSync } = likedModules['@common/platform-api/liked/sync']
const { createAccountRun } = likedModules['./accountRun']
const { formatLikedReports, createLikedReporter } = loadTsModule(path.join(root, 'src/renderer/utils/platformLikedReport.ts'))
const zhCn = require('../src/lang/zh-cn.json')
const zhTw = require('../src/lang/zh-tw.json')
const enUs = require('../src/lang/en-us.json')

const song = (source, id, meta = {}) => ({ id: `${source}_${id}`, name: `${source}-${id}`, singer: 's', source, interval: null, meta: { songId: String(id), albumName: '', ...meta } })
const deferred = () => {
  let complete
  const promise = new Promise(resolve => { complete = resolve })
  return { promise, resolve: complete }
}
const tick = () => new Promise(resolve => setImmediate(resolve))
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const ok = (songs, extra = {}) => ({ done: songs, skipped: [], failed: [], ...extra })

const fill = (text, vars = {}) => text.replace(/\{(\w+)\}/g, (match, name) => Object.hasOwn(vars, name) ? String(vars[name]) : match)
const t = (key, vars) => {
  if (zhCn[key] == null) throw new Error(`missing i18n key: ${key}`)
  return fill(zhCn[key], vars)
}

// ---------- shared scheduler with desktop reporter and account checks ----------

const createHarness = (overrides = {}) => {
  const reports = []
  const reportCalls = []
  const synced = []
  const services = new Map()
  const deps = {
    isLoggedIn: () => true,
    service: provider => services.get(provider),
    run: async(provider, task) => task(),
    // report 每次收到一次操作的全部失败报告；reports 摊平方便断言
    report: batch => {
      reportCalls.push(batch)
      reports.push(...batch)
    },
    onSynced: provider => { synced.push(provider) },
    ...overrides,
  }
  return { sync: createLikedSync(deps), reports, reportCalls, synced, services }
}

test('a platform that finishes long after another still ends up in the same dialog', async() => {
  const shown = []
  const reporter = createLikedReporter(async(title, message) => { shown.push({ title, message }) }, t, 10)
  const harness = createHarness({ report: reports => { for (const item of reports) reporter(item) } })
  harness.services.set('netease', { add: async() => { throw new Error('wy down') } })
  harness.services.set('qq_music', { add: async() => { await wait(60); throw new Error('tx down') } })
  await harness.sync.added([song('wy', 1), song('tx', 'b')])
  await wait(40)
  assert.equal(shown.length, 1)
  assert.match(shown[0].message, /wy down/)
  assert.match(shown[0].message, /tx down/)
})

// ---------- run wrapper: account identity check ----------

const createIdentity = initial => {
  const ids = { ...initial }
  return { ids, identity: provider => ids[provider] ?? '' }
}

test('run passes the task result and error through while the account stays the same', async() => {
  const { identity } = createIdentity({ netease: 'user:1' })
  const run = createAccountRun({ identity })
  assert.equal(await run('netease', async() => 'value'), 'value')
  await assert.rejects(run('netease', async() => { throw new Error('network down') }), error => error.message == 'network down' && error.name != 'StaleAccountError')
})

test('run turns any result into StaleAccountError when the account switched or logged out during the task', async() => {
  const { ids, identity } = createIdentity({ netease: 'user:1', qq_music: '10001' })
  const run = createAccountRun({ identity, isAuthExpiry: () => true })
  await assert.rejects(run('netease', async() => { ids.netease = 'user:2'; return 'done' }), { name: 'StaleAccountError' })
  await assert.rejects(run('netease', async() => { ids.netease = ''; return 'done' }), { name: 'StaleAccountError' })
  await assert.rejects(run('qq_music', async() => { ids.qq_music = '20002'; throw new Error('network down') }), { name: 'StaleAccountError' })
  // 换到另一个账号时，即使是登录失效的错误也算切换
  ids.qq_music = '10001'
  await assert.rejects(run('qq_music', async() => { ids.qq_music = '20002'; throw Object.assign(new Error('QQ Music login expired'), { name: 'QQMusicAuthError' }) }), { name: 'StaleAccountError' })
})

test('run reports login expiry even though the platform logged the account out because of it', async() => {
  const { ids, identity } = createIdentity({ qq_music: '10001', netease: 'user:1' })
  const run = createAccountRun({
    identity,
    isAuthExpiry: (provider, error) => provider == 'qq_music' && error?.name == 'QQMusicAuthError',
  })
  await assert.rejects(run('qq_music', async() => {
    ids.qq_music = ''
    throw Object.assign(new Error('QQ Music login expired'), { name: 'QQMusicAuthError' })
  }), { name: 'QQMusicAuthError', message: 'QQ Music login expired' })
  // 不是登录失效的错误，账号又被退出了：按用户退出处理
  ids.qq_music = '10001'
  await assert.rejects(run('qq_music', async() => { ids.qq_music = ''; throw new Error('network down') }), { name: 'StaleAccountError' })
  // 网易云的登录状态刷新发现登录失效时也会清掉账号；isAuthExpiry 没认出来的消失按退出处理
  await assert.rejects(run('netease', async() => { ids.netease = ''; throw new Error('Not logged in') }), { name: 'StaleAccountError' })
})

test('run passes the identity the task started with to isAuthExpiry, so a NetEase expiry found by a status refresh is reported', async() => {
  const { ids, identity } = createIdentity({ netease: 'session:1' })
  const expired = new Set()
  const seen = []
  const run = createAccountRun({
    identity,
    isAuthExpiry: (provider, error, before) => {
      seen.push([provider, error.message, before])
      return provider == 'netease' && expired.has(before)
    },
  })
  // 并发的状态刷新发现登录失效：清掉账号，并记下失效的是哪个会话
  await assert.rejects(run('netease', async() => {
    ids.netease = ''
    expired.add('session:1')
    throw new Error('Not logged in')
  }), { name: 'Error', message: 'Not logged in' })
  assert.deepEqual(seen, [['netease', 'Not logged in', 'session:1']])
  // 用户自己退出：不是登录失效，静默
  ids.netease = 'session:2'
  await assert.rejects(run('netease', async() => { ids.netease = ''; throw new Error('Not logged in') }), { name: 'StaleAccountError' })
})

test('the scheduler stays silent when the run wrapper sees the account switch, and reports login expiry', async() => {
  const { ids, identity } = createIdentity({ netease: 'user:1', qq_music: '10001' })
  const harness = createHarness({
    isLoggedIn: provider => !!identity(provider),
    run: createAccountRun({ identity, isAuthExpiry: (provider, error) => provider == 'qq_music' && error?.name == 'QQMusicAuthError' }),
  })
  harness.services.set('netease', { add: async songs => { ids.netease = 'user:2'; return { done: [], skipped: [], failed: songs.map(item => ({ song: item, error: 'Not logged in' })) } } })
  harness.services.set('qq_music', { add: async() => { ids.qq_music = ''; throw Object.assign(new Error('QQ Music login expired'), { name: 'QQMusicAuthError' }) } })
  await harness.sync.added([song('wy', 1), song('tx', 'b')])
  assert.equal(harness.reportCalls.length, 1)
  assert.deepEqual(harness.reports.map(item => [item.provider, item.failed.map(f => f.error)]), [['qq_music', ['QQ Music login expired']]])
  assert.deepEqual(harness.synced, [])
})

test('a QQ login expiry of a queued job is still reported', async() => {
  const { ids, identity } = createIdentity({ qq_music: '10001' })
  const harness = createHarness({
    isLoggedIn: provider => !!identity(provider),
    accountToken: identity,
    run: createAccountRun({ identity, isAuthExpiry: (provider, error) => provider == 'qq_music' && error?.name == 'QQMusicAuthError' }),
  })
  const gate = deferred()
  harness.services.set('qq_music', {
    add: async songs => { await gate.promise; return ok(songs) },
    remove: async() => { ids.qq_music = ''; throw Object.assign(new Error('QQ Music login expired'), { name: 'QQMusicAuthError' }) },
  })
  const add = harness.sync.added([song('tx', 'a')])
  await tick()
  const remove = harness.sync.removed([song('tx', 'b')], [])
  gate.resolve()
  await Promise.all([add, remove])
  assert.deepEqual(harness.reports.map(item => [item.provider, item.action, item.failed.map(f => f.error)]), [['qq_music', 'remove', ['QQ Music login expired']]])
})

// ---------- reporter: src/renderer/utils/platformLikedReport.ts ----------

const anySong = (source, id, meta = {}) => ({ id, name: `${source}-${id}`, singer: 's', source, interval: null, meta: { albumName: '', ...meta } })
const failures = (count, error = 'boom') => Array.from({ length: count }, (_, i) => ({ song: { ...anySong('wy', `wy_${i + 1}`), name: `歌${i + 1}` }, error }))

test('the six liked_sync keys exist in every language with the same placeholders', () => {
  const keysWithVars = {
    liked_sync_failed_title: [],
    liked_sync_add_failed: ['error', 'names', 'platform'],
    liked_sync_remove_failed: ['error', 'names', 'platform'],
    liked_sync_more: ['count'],
    liked_sync_name: ['name'],
    liked_sync_separator: [],
  }
  for (const [lang, messages] of Object.entries({ zhCn, zhTw, enUs })) {
    for (const [key, vars] of Object.entries(keysWithVars)) {
      assert.equal(typeof messages[key], 'string', `${lang}.${key}`)
      assert.deepEqual([...messages[key].matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort(), vars, `${lang}.${key}`)
    }
  }
})

test('formatLikedReports lists five names and then the remaining count', () => {
  const { title, message } = formatLikedReports([{ provider: 'netease', action: 'add', failed: failures(7, '网络错误') }], t)
  assert.equal(title, "平台'我喜欢'同步失败")
  assert.equal(message, "网易云音乐：《歌1》、《歌2》、《歌3》、《歌4》、《歌5》等 2 首未能加入'我喜欢'：网络错误")
  assert.equal(message.includes('歌6'), false)
})

test('formatLikedReports wraps each name and joins them with the localised separator', () => {
  const overrides = { liked_sync_name: '“{name}”', liked_sync_separator: ' | ', liked_sync_more: ' and {count} more' }
  const custom = (key, vars) => Object.hasOwn(overrides, key) ? fill(overrides[key], vars) : t(key, vars)
  const { message } = formatLikedReports([{ provider: 'netease', action: 'remove', failed: failures(6, 'e') }], custom)
  assert.equal(message, "网易云音乐：“歌1” | “歌2” | “歌3” | “歌4” | “歌5” and 1 more未能从'我喜欢'移除：e")
})

test('formatLikedReports merges reports from two platforms into one title and a multi-line body', () => {
  const qqFailed = [{ song: { ...anySong('tx', 'tx_a', { songId: 'a' }), name: '一眼万年' }, error: '登录失效' }]
  const { title, message } = formatLikedReports([
    { provider: 'netease', action: 'add', failed: failures(1, '第一') },
    { provider: 'qq_music', action: 'remove', failed: qqFailed },
    { provider: 'netease', action: 'add', failed: failures(2, '第二').slice(1) },
  ], t)
  assert.equal(title, "平台'我喜欢'同步失败")
  assert.deepEqual(message.split('\n'), [
    "网易云音乐：《歌1》、《歌2》未能加入'我喜欢'：第一",
    "QQ 音乐：《一眼万年》未能从'我喜欢'移除：登录失效",
  ])
})

test('createLikedReporter shows reports arriving within the window in a single dialog', async() => {
  const calls = []
  const report = createLikedReporter(async(title, message) => { calls.push({ title, message }) }, t, 20)
  report({ provider: 'netease', action: 'add', failed: failures(1) })
  report({ provider: 'qq_music', action: 'add', failed: [{ song: anySong('tx', 'tx_a', { songId: 'a' }), error: 'x' }] })
  report({ provider: 'netease', action: 'remove', failed: failures(1) })
  await wait(60)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].message.split('\n').length, 3)
})

test('createLikedReporter holds reports while a dialog is open and shows them after it closes', async() => {
  const calls = []
  const dialogs = []
  const report = createLikedReporter((title, message) => {
    calls.push({ title, message })
    const dialog = deferred()
    dialogs.push(dialog)
    return dialog.promise
  }, t, 10)
  report({ provider: 'netease', action: 'add', failed: failures(1, 'first') })
  await wait(40)
  assert.equal(calls.length, 1)
  report({ provider: 'qq_music', action: 'add', failed: [{ song: anySong('tx', 'tx_a', { songId: 'a' }), error: 'second' }] })
  report({ provider: 'netease', action: 'remove', failed: failures(1, 'third') })
  await wait(40)
  assert.equal(calls.length, 1)
  dialogs[0].resolve()
  await wait(40)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[1].message.split('\n').map(line => line.split('：').at(-1)), ['second', 'third'])
  dialogs[1].resolve()
})

test('createLikedReporter uses an 800 ms window by default', async() => {
  const calls = []
  const report = createLikedReporter(async(title, message) => { calls.push({ title, message }) }, t)
  report({ provider: 'netease', action: 'add', failed: failures(1) })
  await wait(400)
  assert.equal(calls.length, 0)
  await wait(500)
  assert.equal(calls.length, 1)
})

// ---------- src/main/event/ListEvent.ts ----------

const LIST_IDS = { DEFAULT: 'default', LOVE: 'love', TEMP: 'temp', DOWNLOAD: 'download', WEBDAV: 'webdav' }

const loadListEvent = () => {
  const lists = new Map()
  const calls = []
  const reads = []
  const listOf = id => {
    if (!lists.has(id)) lists.set(id, [])
    return lists.get(id)
  }
  const removeFrom = (id, ids) => {
    const list = listOf(id)
    lists.set(id, list.filter(item => !ids.includes(item.id)))
  }
  const addTo = (id, songs) => {
    const list = listOf(id)
    for (const item of songs) if (!list.some(existing => existing.id == item.id)) list.push(item)
  }
  // 与 worker 一样：每次读取得到一份拷贝
  const dbService = {
    getListMusics: async id => { reads.push(id); return listOf(id).map(item => ({ ...item })) },
    musicsAdd: async(id, songs) => { addTo(id, songs) },
    musicsMove: async(fromId, toId, songs) => { removeFrom(fromId, songs.map(item => item.id)); addTo(toId, songs) },
    musicsRemove: async(id, ids) => { removeFrom(id, ids) },
    musicsClear: async ids => { for (const id of ids) lists.set(id, []) },
    musicOverwrite: async(id, songs) => { lists.set(id, [...songs]) },
    listDataOverwrite: async data => { lists.set(LIST_IDS.LOVE, [...data.loveList]); lists.set(LIST_IDS.DEFAULT, [...data.defaultList]) },
  }
  global.lx = { worker: { dbService } }
  const { Event } = loadTsModule(path.join(root, 'src/main/event/ListEvent.ts'), {
    '@common/constants': { LIST_IDS },
    '@common/utils': { log: { warn() {}, error() {}, info() {} } },
    '@main/modules/platformLiked': {
      likedSync: {
        added: songs => { calls.push(['added', songs]); return Promise.resolve() },
        removed: (songs, remaining) => { calls.push(['removed', songs, remaining]); return Promise.resolve() },
      },
    },
  })
  const ids = () => calls.map(call => call.map(value => Array.isArray(value) ? value.map(item => item.id) : value))
  return { event: new Event(), lists, calls, reads, ids }
}

test('ListEvent sends local LOVE additions, moves and removals to the liked sync', async() => {
  const { event, lists, ids } = loadListEvent()
  const [a, b, c] = [song('wy', 1), song('tx', 'b'), song('wy', 3)]
  await event.list_music_add(LIST_IDS.LOVE, [a, b], 'bottom')
  await event.list_music_add('user_1', [c], 'bottom')
  await event.list_music_move('user_1', LIST_IDS.LOVE, [c], 'bottom')
  await event.list_music_move(LIST_IDS.LOVE, 'user_2', [a], 'bottom')
  await event.list_music_remove(LIST_IDS.LOVE, [b.id, 'missing'])
  assert.deepEqual(ids(), [
    ['added', ['wy_1', 'tx_b']],
    ['added', ['wy_3']],
    ['removed', ['wy_1'], ['tx_b', 'wy_3']],
    ['removed', ['tx_b'], ['wy_3']],
  ])
  assert.deepEqual(lists.get(LIST_IDS.LOVE).map(item => item.id), ['wy_3'])
})

test('ListEvent remove hands the liked sync the full songs read from LOVE before the removal', async() => {
  const { event, lists, calls, reads } = loadListEvent()
  const full = song('tx', 'z', { id: 764256, albumName: '专辑' })
  lists.set(LIST_IDS.LOVE, [song('wy', 1), full, song('wy', 3)])
  await event.list_music_remove(LIST_IDS.LOVE, [full.id, 'wy_1'])
  assert.deepEqual(reads, [LIST_IDS.LOVE, LIST_IDS.LOVE])
  assert.equal(calls.length, 1)
  const [name, songs, remaining] = calls[0]
  assert.equal(name, 'removed')
  assert.deepEqual(songs.map(item => item.id), ['wy_1', 'tx_z'])
  assert.deepEqual(songs.find(item => item.id == 'tx_z'), full)
  assert.deepEqual(remaining.map(item => item.id), ['wy_3'])
})

test('ListEvent does not wait for the liked sync to finish', async() => {
  loadListEvent() // 只用它装好 dbService
  // 换成永远不结束的同步
  const never = new Promise(() => {})
  const { Event } = loadTsModule(path.join(root, 'src/main/event/ListEvent.ts'), {
    '@common/constants': { LIST_IDS },
    '@common/utils': { log: { warn() {}, error() {}, info() {} } },
    '@main/modules/platformLiked': { likedSync: { added: () => never, removed: () => never } },
  })
  const hanging = new Event()
  const finished = await Promise.race([
    (async() => {
      await hanging.list_music_add(LIST_IDS.LOVE, [song('wy', 1)], 'bottom')
      await hanging.list_music_move(LIST_IDS.LOVE, 'user_1', [song('wy', 1)], 'bottom')
      await hanging.list_music_remove('user_1', ['wy_1'])
      await hanging.list_music_add(LIST_IDS.LOVE, [song('wy', 2)], 'bottom')
      await hanging.list_music_remove(LIST_IDS.LOVE, ['wy_2'])
      return true
    })(),
    wait(200).then(() => false),
  ])
  assert.equal(finished, true)
})

test('ListEvent ignores remote operations, clear, overwrite and removals that skip platform sync', async() => {
  const { event, lists, calls, reads } = loadListEvent()
  const [a, b] = [song('wy', 1), song('tx', 'b')]
  await event.list_music_add(LIST_IDS.LOVE, [a, b], 'bottom', true)
  await event.list_music_move(LIST_IDS.LOVE, 'user_1', [a], 'bottom', true)
  await event.list_music_move('user_1', LIST_IDS.LOVE, [a], 'bottom', true)
  await event.list_music_remove(LIST_IDS.LOVE, [b.id], true)
  await event.list_music_add(LIST_IDS.LOVE, [b], 'bottom', true)
  await event.list_music_remove(LIST_IDS.LOVE, [b.id], false, { platformSync: false })
  await event.list_music_remove('user_1', ['wy_1'])
  await event.list_music_overwrite(LIST_IDS.LOVE, [a, b])
  await event.list_music_clear([LIST_IDS.LOVE])
  await event.list_data_overwrite({ defaultList: [], loveList: [a], userList: [] })
  assert.deepEqual(calls, [])
  assert.deepEqual(reads, [])
  assert.deepEqual(lists.get(LIST_IDS.LOVE).map(item => item.id), ['wy_1'])
})

test('ListEvent still removes the songs when reading LOVE fails', async() => {
  const { event, lists, calls } = loadListEvent()
  lists.set(LIST_IDS.LOVE, [song('wy', 1), song('wy', 2)])
  global.lx.worker.dbService.getListMusics = async() => { throw new Error('db busy') }
  await event.list_music_remove(LIST_IDS.LOVE, ['wy_1'])
  assert.deepEqual(lists.get(LIST_IDS.LOVE).map(item => item.id), ['wy_2'])
  assert.deepEqual(calls, [])
})
