const assert = require('node:assert/strict')
const test = require('node:test')
const vue = require('vue')
const { loadTs, deferred, tick } = require('./download-harness')

const STATUS = { RUN: 'run', WAITING: 'waiting', PAUSE: 'pause', ERROR: 'error', COMPLETED: 'completed' }
const task = (id, url = 'https://audio.test/file.mp3') => ({
  id,
  status: STATUS.PAUSE,
  progress: 0,
  downloaded: 0,
  metadata: { url, fileName: id + '.mp3', filePath: 'out/' + id + '.mp3', quality: '320k', musicInfo: { name: id, singer: 'Singer', meta: { albumName: 'Album', picUrl: 'https://audio.test/cover.jpg' } } },
})
const harness = (options = {}) => {
  const settings = vue.reactive({
    'performance.features.download': 'onDemand',
    'download.maxDownloadNum': 1,
    'download.isEmbedPic': true,
    'download.isEmbedLyric': true,
    'download.isDownloadLrc': true,
  })
  const list = []
  const events = new Map()
  const calls = []
  let disposed = 0
  let created = 0
  let saved = []
  const utils = loadTs('src/renderer/worker/utils/index.ts')
  const manager = utils.createDownloadWorkerManager(() => {
    created++
    return {
      remote: {
        startTask: async(info, _path, _skip, callback, _proxy, headers) => { options.onStart?.(info, headers); calls.push('start:' + info.id); events.set(info.id, callback); await options.start?.() },
        pauseTask: async id => { calls.push('pause:' + id); await options.pause?.() },
        removeTask: async id => { calls.push('remove:' + id) },
        updateUrl: async(id, url, headers) => { options.onUpdate?.(url, headers); calls.push('url:' + id) },
        writeMeta: async() => { calls.push('meta'); await options.meta?.() },
        saveLrc: async() => { calls.push('lyric'); await options.lyric?.() },
        createDownloadTasks: async(music, quality, name, qualitys) => {
          calls.push('create')
          options.onCreate?.(qualitys)
          return music.map(item => ({ ...task(item.id), status: STATUS.WAITING }))
        },
      },
      dispose: () => { disposed++ },
    }
  })
  const states = []
  const runtime = loadTs('src/renderer/core/features/downloadRuntime.ts', {
    '@common/utils/vueTools': vue,
    '@common/performance/featurePolicy': {
      getFeatureMode: () => options.featureMode
        ? options.featureMode(settings['performance.features.download'])
        : settings['performance.features.download'],
    },
    '@renderer/store/setting': { appSetting: settings },
    '@renderer/worker/utils': { downloadWorkerManager: manager },
    './runtime': { reportFeatureState: (_id, status) => { states.push(status) }, registerFeaturePreparation: () => () => {} },
  })
  const actions = loadTs('src/renderer/store/download/action.ts', {
    '@renderer/utils/ipc': {
      musicFree: options.musicFree,
      downloadTasksGet: options.list ?? (async() => []),
      downloadTasksCreate: options.create ?? (async() => {}),
      downloadTasksRemove: async() => {},
      downloadTasksUpdate: async tasks => { await options.save?.(); saved = Array.from(tasks, item => ({ id: item.id, status: item.status })) },
    },
    './state': { downloadList: list },
    '@common/utils/vueTools': vue,
    '@renderer/core/music/online': {
      getPrimaryMusicUrl: options.url ?? (async() => ({ url: 'https://audio.test/file.mp3' })),
      getPicUrl: async() => 'https://audio.test/cover.jpg',
      getLyricInfo: options.getLyric ?? (async() => ({ lyric: 'line' })),
    },
    '../setting': { appSetting: settings },
    '..': { qualityList: { value: {} } },
    '@renderer/worker/utils': { proxyCallback: value => value },
    '@renderer/utils': { arrPush: (target, items) => target.push(...items), arrUnshift: (target, items) => target.unshift(...items), joinPath: (...items) => items.join('/') },
    '@common/constants': { DOWNLOAD_STATUS: STATUS },
    '@common/utils/quality': loadTs('src/common/utils/quality.ts'),
    '../index': { proxy: {} },
    './utils': { buildSavePath: () => 'out' },
    '@renderer/core/music/primarySource': { ensurePrimarySourceCapabilities: options.ensureSource ?? (async() => ({ sources: {} })) },
    '@renderer/core/features/downloadRuntime': runtime,
  }, {
    URL,
    Error,
    window: { lx: { worker: { download: manager.facade } }, app_event: { downloadListUpdate() {} }, i18n: { t: key => key } },
  })
  return { actions, runtime, list, settings, calls, manager, states, event: (id, action, data) => events.get(id)({ action, data }), get created() { return created }, get disposed() { return disposed }, get saved() { return saved } }
}

test('off rejects enqueue and resume, and resident prewarm does not resume paused tasks', async() => {
  const h = harness()
  h.settings['performance.features.download'] = 'off'
  await h.runtime.prepareDownloadRuntime()
  const first = task('one'); h.list.push(first)
  await h.actions.createDownloadTasks([{ id: 'new' }], '320k')
  await h.actions.startDownloadTasks([first])
  assert.equal(h.created, 0)
  assert.equal(first.status, STATUS.PAUSE)
  h.settings['performance.features.download'] = 'resident'
  await h.runtime.prepareDownloadRuntime()
  assert.equal(h.created, 1)
  assert.equal(h.calls.length, 0)
})

test('mixed-platform downloads pass the capabilities of each selected platform source to the worker', async() => {
  const sources = []
  let qualitys
  const h = harness({
    ensureSource: async source => {
      sources.push(source)
      return { sources: { [source]: { actions: ['musicUrl'], qualitys: source == 'wy' ? ['128k', '320k'] : ['flac'] } } }
    },
    onCreate: value => { qualitys = value },
  })
  await h.actions.createDownloadTasks([{ id: 'a', source: 'wy' }, { id: 'b', source: 'tx' }, { id: 'c', source: 'wy' }], '320k')
  assert.deepEqual(sources, ['wy', 'tx'])
  assert.deepEqual(JSON.parse(JSON.stringify(qualitys)), { wy: ['128k', '320k'], tx: ['flac'] })
  await h.actions.pauseDownloadTasks(h.list)
})

test('disable drains both metadata and lyric writes and preserves queued tasks paused', async() => {
  const meta = deferred(); const lyric = deferred()
  const h = harness({ meta: () => meta.promise, lyric: () => lyric.promise })
  const first = task('one'); const second = task('two'); h.list.push(first, second)
  await h.runtime.prepareDownloadRuntime()
  await h.actions.startDownloadTasks(h.list)
  await tick()
  h.settings['performance.features.download'] = 'off'
  h.event('one', 'complete')
  await tick()
  assert.equal(second.status, STATUS.PAUSE)
  assert.equal(h.disposed, 0)
  assert.equal(h.runtime.getDownloadRuntimeStatus().draining, true)
  meta.resolve(); await tick()
  assert.equal(h.disposed, 0)
  lyric.resolve(); await tick()
  assert.equal(h.disposed, 1)
  assert.equal(first.status, STATUS.COMPLETED)
  assert.equal(h.calls.includes('start:two'), false)
})

test('a URL requested before disable cannot start after re-enable', async() => {
  const url = deferred()
  const h = harness({ url: () => url.promise })
  const first = task('one', null); h.list.push(first)
  await h.runtime.prepareDownloadRuntime()
  await h.actions.startDownloadTasks([first])
  h.settings['performance.features.download'] = 'off'
  h.settings['performance.features.download'] = 'onDemand'
  url.resolve({ url: 'https://late.test/file' }); await tick()
  assert.equal(h.calls.includes('start:one'), false)
  assert.equal(first.status, STATUS.PAUSE)
  assert.equal(h.manager.getStatus().active, false)
})

test('manual pause during drain waits for initialization and pending disk writes', async() => {
  const start = deferred(); const pause = deferred()
  const h = harness({ start: () => start.promise, pause: () => pause.promise })
  const first = task('one'); h.list.push(first)
  await h.runtime.prepareDownloadRuntime()
  await h.actions.startDownloadTasks([first]); await tick()
  h.settings['performance.features.download'] = 'off'
  const pausing = h.runtime.pauseDownloadsForShutdown()
  await tick()
  assert.equal(h.calls.includes('pause:one'), false)
  start.resolve(); await tick()
  assert.equal(h.calls.includes('pause:one'), true)
  assert.equal(h.disposed, 0)
  pause.resolve(); await pausing; await tick()
  assert.equal(h.disposed, 1)
  assert.equal(first.status, STATUS.PAUSE)
  assert.deepEqual(h.saved, [{ id: 'one', status: STATUS.PAUSE }])
})

test('failure after disable does not start the next task and removal affects only selected IDs', async() => {
  const h = harness()
  const first = task('one'); const second = task('two'); h.list.push(first, second)
  await h.runtime.prepareDownloadRuntime()
  await h.actions.startDownloadTasks(h.list); await tick()
  await h.actions.removeDownloadTasks(['two'])
  assert.equal(h.calls.includes('remove:one'), false)
  h.settings['performance.features.download'] = 'off'
  h.event('one', 'error', { message: 'network error' }); await tick()
  assert.equal(first.status, STATUS.ERROR)
  assert.equal(h.disposed, 1)
})

// Catches an error without a text being taken for success. Node reports one when every address of a host is unreachable.
for (const [name, options, fail] of [
  ['the audio host is unreachable', {}, h => { h.event('one', 'error', { message: '' }) }],
  ['no URL can be requested', { url: async() => { throw new Error('') } }],
  ['the tags cannot be written', { meta: async() => { throw new Error('') } }, h => { h.event('one', 'complete') }],
]) {
  test('a download ends as failed when ' + name + ' and the error has no text', async() => {
    const h = harness(options)
    const first = task('one', null); h.list.push(first)
    await h.runtime.prepareDownloadRuntime()
    await h.actions.startDownloadTasks([first]); await tick()
    fail?.(h); await tick()
    assert.equal(first.status, STATUS.ERROR)
    assert.equal(first.statusText, 'download___status_error')
  })
}

test('re-enable during drain reuses the Worker without resuming the preserved queue', async() => {
  const meta = deferred()
  const h = harness({ meta: () => meta.promise })
  const first = task('one'); const second = task('two'); h.list.push(first, second)
  await h.runtime.prepareDownloadRuntime()
  await h.actions.startDownloadTasks(h.list); await tick()
  h.settings['performance.features.download'] = 'off'
  h.event('one', 'complete'); await tick()
  h.settings['performance.features.download'] = 'resident'
  await h.runtime.prepareDownloadRuntime()
  meta.resolve(); await tick()
  assert.equal(h.created, 1)
  assert.equal(h.disposed, 0)
  assert.equal(second.status, STATUS.PAUSE)
  assert.equal(h.calls.includes('start:two'), false)
})

test('shutdown waits for postprocessing even after a metadata error', async() => {
  const lyric = deferred()
  const h = harness({ meta: async() => { throw new Error('tag write failed') }, lyric: () => lyric.promise })
  const first = task('one'); h.list.push(first)
  await h.runtime.prepareDownloadRuntime()
  await h.actions.startDownloadTasks(h.list); await tick()
  h.event('one', 'complete'); await tick()
  let settled = false
  const pausing = h.runtime.pauseDownloadsForShutdown().finally(() => { settled = true })
  const rejected = assert.rejects(pausing, /tag write failed/)
  await tick()
  assert.equal(settled, false)
  lyric.resolve(); await rejected
  assert.equal(first.status, STATUS.ERROR)
  assert.match(h.runtime.getDownloadRuntimeStatus().error, /tag write failed/)
})

test('a song without a timed lyric still completes and skips only the lyric file', async() => {
  const h = harness({ getLyric: async() => { throw new Error('failed') } })
  const first = task('one'); h.list.push(first)
  await h.runtime.prepareDownloadRuntime()
  await h.actions.startDownloadTasks(h.list); await tick()
  h.event('one', 'complete'); await tick(); await tick()
  assert.equal(first.status, STATUS.COMPLETED)
  assert.equal(h.calls.includes('meta'), true)
  assert.equal(h.calls.includes('lyric'), false)
})

test('a waiting task whose cancelled run is still settling cannot spin the scheduler', async() => {
  const url = deferred()
  let spinning = false
  let modeReads = 0
  // The scheduler re-checks the feature mode on every loop turn; an endless loop of microtasks would
  // freeze the test runner, so report 'off' after far more turns than any real schedule needs.
  const h = harness({
    url: () => url.promise,
    featureMode: mode => {
      if (++modeReads <= 10_000) return mode
      spinning = true
      return 'off'
    },
  })
  h.settings['download.maxDownloadNum'] = 2
  const one = task('one', null)
  const two = task('two')
  h.list.push(one, two)
  await h.runtime.prepareDownloadRuntime()
  await h.actions.startDownloadTasks([one]); await tick()
  h.settings['performance.features.download'] = 'off'
  h.settings['performance.features.download'] = 'onDemand'
  await h.actions.startDownloadTasks([two]); await tick()
  await h.actions.startDownloadTasks([one]); await tick()
  assert.equal(one.status, STATUS.WAITING)

  modeReads = 0
  h.event('two', 'complete'); await tick(); await tick()

  assert.equal(spinning, false)
  url.resolve({ url: 'https://late.test/file' }); await tick()
})

// Switching downloads off and on while a URL is pending leaves a cancelled run that settles later.
const withSettlingRun = async(maxDownloadNum) => {
  const url = deferred()
  const h = harness({ url: () => url.promise })
  h.settings['download.maxDownloadNum'] = maxDownloadNum
  const one = task('one', null)
  h.list.push(one)
  await h.runtime.prepareDownloadRuntime()
  await h.actions.startDownloadTasks([one]); await tick()
  h.settings['performance.features.download'] = 'off'
  h.settings['performance.features.download'] = 'onDemand'
  assert.equal(one.status, STATUS.PAUSE)
  return { h, one, url }
}

test('starting a task whose cancelled run is still settling queues it until the run is released', async() => {
  const { h, one, url } = await withSettlingRun(2)
  await h.actions.startDownloadTasks([one]); await tick()
  assert.equal(one.status, STATUS.WAITING)
  assert.equal(h.calls.includes('start:one'), false)

  url.resolve({ url: 'https://late.test/file' }); await tick(); await tick()
  assert.equal(h.calls.includes('start:one'), true)
  assert.equal(one.status, STATUS.RUN)
})

test('a restart queued behind a full download slot survives the cancelled run being released', async() => {
  const { h, one, url } = await withSettlingRun(1)
  await h.actions.startDownloadTasks([one]); await tick()
  assert.equal(one.status, STATUS.WAITING)

  url.resolve({ url: 'https://late.test/file' }); await tick(); await tick()
  assert.equal(h.calls.includes('start:one'), true)
  assert.equal(one.status, STATUS.RUN)
})

test('pausing a queued restart keeps the task paused once its old run is released', async() => {
  const { h, one, url } = await withSettlingRun(2)
  await h.actions.startDownloadTasks([one]); await tick()
  const pausing = h.actions.pauseDownloadTasks([one])
  url.resolve({ url: 'https://late.test/file' }); await pausing; await tick(); await tick()
  assert.equal(one.status, STATUS.PAUSE)
  assert.equal(h.calls.includes('start:one'), false)
})

test('queue persistence failures reject shutdown and can be retried', async() => {
  let fail = true
  const h = harness({ save: async() => { if (fail) throw new Error('storage unavailable') } })
  const first = task('one'); h.list.push(first)
  await h.runtime.prepareDownloadRuntime()
  await h.actions.startDownloadTasks(h.list); await tick()
  await assert.rejects(h.runtime.pauseDownloadsForShutdown(), /storage unavailable/)
  fail = false
  await h.runtime.pauseDownloadsForShutdown()
  assert.equal(h.saved[0].status, STATUS.PAUSE)
})

test('a strict download rejects unknown and downgraded audio, even with an existing URL', async() => {
  for (const reportedQuality of [null, '320k']) {
    const h = harness({ url: async() => ({ url: 'https://audio.test/song', quality: 'master', reportedQuality }) })
    h.settings['player.strictQuality'] = true
    const item = task('song')
    item.metadata.quality = 'master'
    h.list.push(item)
    await h.actions.startDownloadTasks(h.list)
    await tick()
    assert.equal(item.status, STATUS.ERROR)
    assert.equal(h.calls.includes('start:song'), false)
  }
})

test('a reported downgrade changes download quality and filename before the worker starts', async() => {
  const h = harness({ url: async() => ({ url: 'https://audio.test/song', quality: '320k', reportedQuality: '320k' }) })
  const item = task('song', null)
  Object.assign(item.metadata, { quality: 'master', fileName: 'song.flac', ext: 'flac' })
  h.list.push(item)
  await h.actions.startDownloadTasks(h.list)
  await tick()
  assert.equal(item.metadata.quality, '320k')
  assert.equal(item.metadata.reportedQuality, '320k')
  assert.equal(item.metadata.filePath, 'out/song.mp3')
  assert.equal(h.calls.includes('start:song'), true)
  await h.actions.pauseDownloadTasks(h.list)
})

test('an MP4 or DASH audio address is saved with an extension that matches its container', async() => {
  for (const url of ['https://audio.test/song.mp4', 'https://audio.test/26494174859-1-30280.m4s?agrr=1&build=0']) {
    const h = harness({ url: async() => ({ url, quality: '320k' }) })
    const item = task('song', null)
    h.list.push(item)
    await h.actions.startDownloadTasks(h.list)
    await tick()
    assert.equal(item.metadata.filePath, 'out/song.m4a')
    await h.actions.pauseDownloadTasks(h.list)
  }
})

const mfTask = () => {
  const info = task('mf', null)
  Object.assign(info.metadata.musicInfo, { source: 'mf', meta: { pluginId: 'test', track: '{"id":1}' } })
  return info
}

test('MF downloads resolve ephemeral media and refresh headers, sharing lyrics across both writes', async() => {
  const calls = []
  const transfers = []
  const h = harness({
    musicFree: async(action, data) => {
      calls.push(action)
      assert.equal(data.id, 'test')
      if (action == 'lyric') return { lyric: 'line', tlyric: '' }
      assert.equal(data.quality, '320k')
      assert.ok(data.downloadId)
      return { url: 'https://example.org/track.m4a', headers: { Referer: 'https://example.org/' + calls.length }, quality: '320k', reportedQuality: '320k' }
    },
    onStart: (info, headers) => transfers.push([info.metadata.url, info.metadata.fileName, headers.Referer]),
    onUpdate: (url, headers) => transfers.push([url, headers.Referer]),
  })
  h.settings['common.sourceFramework'] = 'mf'
  const item = mfTask()
  h.list.push(item)
  await h.actions.startDownloadTasks(h.list)
  await tick()
  assert.deepEqual(transfers[0], ['https://example.org/track.m4a', 'mf.m4a', 'https://example.org/1'])
  assert.equal(item.metadata.url, null)
  h.event('mf', 'refreshUrl')
  await tick()
  assert.deepEqual(transfers[1], ['https://example.org/track.m4a', 'https://example.org/2'])
  h.event('mf', 'complete')
  await tick()
  assert.deepEqual(calls, ['media', 'media', 'lyric'])
  assert.ok(h.calls.includes('meta') && h.calls.includes('lyric'))
  assert.equal(item.status, STATUS.COMPLETED)
  assert.equal(item.metadata.url, null)
})

test('switching to LX cancels MF URL work, prevents stale restarts and leaves LX downloads available', async() => {
  const pending = deferred()
  const ids = []
  const h = harness({
    musicFree: async(action, data) => {
      ids.push(data.downloadId)
      if (action == 'media') return pending.promise
      if (action == 'cancelDownload') pending.reject(new Error('cancelled'))
    },
  })
  h.settings['common.sourceFramework'] = 'dual'
  const item = mfTask()
  h.list.push(item, task('lx'))
  await h.actions.startDownloadTasks(h.list)
  await tick()
  h.settings['common.sourceFramework'] = 'lx'
  await tick()
  assert.equal(ids.length, 2)
  assert.equal(ids[0], ids[1])
  assert.equal(item.status, STATUS.PAUSE)
  assert.deepEqual(h.calls, ['start:lx'])
  await h.actions.pauseDownloadTasks(h.list)
})

test('concurrent download requests share the initial list read and do not duplicate existing songs', async() => {
  const pending = deferred()
  let reads = 0
  const h = harness({ list: async() => { reads++; return pending.promise } })
  const first = h.actions.getDownloadList()
  const second = h.actions.getDownloadList()
  pending.resolve([mfTask()])
  await Promise.all([first, second])
  assert.equal(reads, 1)
  assert.equal(h.list.length, 1)
})

test('paused MF downloads request a fresh URL and reject a changed file format on resume', async() => {
  let attempt = 0
  const h = harness({
    musicFree: async() => ({ quality: '320k', reportedQuality: '320k', url: ++attempt == 1 ? 'https://example.org/song.mp3' : 'https://example.org/song.m4a' }),
  })
  h.settings['common.sourceFramework'] = 'dual'
  const item = mfTask()
  h.list.push(item)
  await h.actions.startDownloadTasks(h.list)
  await tick()
  item.downloaded = 1000
  await h.actions.pauseDownloadTasks(h.list)
  await h.actions.startDownloadTasks(h.list)
  await tick()
  assert.equal(attempt, 2)
  assert.equal(item.status, STATUS.ERROR)
  assert.equal(item.statusText, 'download_status_error_quality')
  assert.equal(item.metadata.url, null)
  assert.deepEqual(h.calls, ['start:mf', 'pause:mf'])
})

test('archiving a cached song loads the stored downloads first, so the page and later downloads still know them', async() => {
  const inserted = []
  const h = harness({
    list: async() => [task('stored')],
    create: async list => { inserted.push(...list.map(({ id }) => id)) },
  })
  await h.actions.upsertCompletedDownloadTask({ ...task('archived'), status: STATUS.COMPLETED })
  assert.deepEqual((await h.actions.getDownloadList()).map(({ id }) => id), ['stored', 'archived'])
  // The id is unique in the database: inserting a stored song again would reject the whole batch.
  await h.actions.createDownloadTasks([{ id: 'stored' }, { id: 'new' }], '320k')
  assert.deepEqual(inserted, ['archived', 'new'])
  await h.actions.pauseDownloadTasks(h.list)
})

test('archiving a song whose download is already stored updates that row', async() => {
  const inserted = []
  const h = harness({
    list: async() => [task('stored')],
    create: async list => { inserted.push(...list.map(({ id }) => id)) },
  })
  await h.actions.upsertCompletedDownloadTask({ ...task('stored'), total: 5000, downloaded: 5000 })
  assert.deepEqual(inserted, [])
  assert.deepEqual(h.list.map(({ id, status, total }) => ({ id, status, total })), [{ id: 'stored', status: STATUS.COMPLETED, total: 5000 }])
})

test('opening the page while the very first song is being archived does not list it twice', async() => {
  const saved = deferred()
  const rows = []
  const h = harness({
    list: async() => [...rows],
    create: async list => { rows.push(...list); await saved.promise },
  })
  const archiving = h.actions.upsertCompletedDownloadTask({ ...task('archived'), status: STATUS.COMPLETED })
  await tick()
  assert.equal(rows.length, 1)
  await h.actions.getDownloadList()
  saved.resolve()
  await archiving
  assert.deepEqual(h.list.map(({ id }) => id), ['archived'])
})
