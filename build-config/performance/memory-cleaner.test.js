const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const path = require('node:path')
const test = require('node:test')
const { Worker } = require('node:worker_threads')
const load = require('../../scripts/test-utils/load-ts-module')

const loaderPath = path.join(__dirname, '../../scripts/test-utils/load-ts-module')
const heapPath = path.join(__dirname, '../../src/main/utils/heap.ts')

/** Leaves garbage in the heap of the calling thread; the results are what the heap occupies, in MiB. */
const cleanHeap = async(loaderPath, heapPath) => {
  const v8 = require('node:v8')
  const { collectOwnGarbage } = require(loaderPath)(heapPath)
  const getSize = () => v8.getHeapStatistics().total_physical_size / 1024 / 1024
  let songs = Array.from({ length: 1_000_000 }, (_, index) => ({ index }))
  const full = getSize()
  songs = null
  await collectOwnGarbage()
  return { full, cleaned: getSize(), songs }
}

test('a thread gives back the memory of its garbage', async() => {
  const { full, cleaned } = await cleanHeap(loaderPath, heapPath)
  assert.ok(full - cleaned > 20, `${full} MiB before, ${cleaned} MiB after`)
})

test('a worker thread cleans its own heap', async() => {
  const worker = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads')
    void (${cleanHeap})(...workerData).then(result => { parentPort.postMessage(result) })
  `, { eval: true, workerData: [loaderPath, heapPath] })
  const { full, cleaned } = await new Promise((resolve, reject) => {
    worker.once('message', resolve)
    worker.once('error', reject)
  })
  await worker.terminate()
  assert.ok(full - cleaned > 20, `${full} MiB before, ${cleaned} MiB after`)
})

test('the database worker can be asked to clean its heap', () => {
  const collectOwnGarbage = async() => {}
  let exposed
  load('src/main/worker/dbService/index.ts', {
    './db': {},
    './cacheDb': {},
    './modules/index': {},
    '../utils/worker': { exposeWorker(methods) { exposed = methods } },
    '../../utils/heap': { collectOwnGarbage },
  })
  assert.equal(exposed.collectGarbage, collectOwnGarbage)
})

const SECOND = 1000
const MINUTE = 60 * SECOND

/** `cleaned` lists the heaps in the order in which they were cleaned. */
const startCleaner = (t, error) => {
  let now = 0
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(performance, 'now', () => now)
  const cleaned = []
  const logged = []
  global.lx = {
    event_app: new EventEmitter(),
    worker: { dbService: { collectGarbage: async() => { cleaned.push('database') } } },
  }
  load('src/main/services/memoryCleaner.ts', {
    '@common/utils': { log: { warn: (...args) => { logged.push(args) } } },
    '@main/utils/heap': {
      async collectOwnGarbage() {
        if (error) throw error
        cleaned.push('main')
      },
    },
  }).default()
  return {
    cleaned,
    logged,
    emit: (event, ...args) => { global.lx.event_app.emit(event, ...args) },
    async wait(ms) {
      now += ms
      t.mock.timers.tick(ms)
      await new Promise(resolve => setImmediate(resolve))
    },
  }
}

for (const event of ['main_window_inited', 'main_window_hide', 'player_status']) {
  test(`${event}: both heaps of the main process are cleaned half a minute later`, async t => {
    const { cleaned, emit, wait } = startCleaner(t)
    emit(event, {})
    await wait(29 * SECOND)
    assert.deepEqual(cleaned, [])
    await wait(SECOND)
    assert.deepEqual(cleaned, ['main', 'database'])
    await wait(60 * MINUTE)
    assert.equal(cleaned.length, 2, 'nothing happened since')
  })
}

test('while music plays the heaps are cleaned every five minutes', async t => {
  const { cleaned, emit, wait } = startCleaner(t)
  for (let seconds = 0; seconds < 16 * 60; seconds += 5) {
    emit('player_status', { lyricLineText: 'line' })
    await wait(5 * SECOND)
  }
  assert.equal(cleaned.filter(heap => heap == 'main').length, 4)
})

test('what happens right after a cleaning is cleaned up as soon as the five minutes are over', async t => {
  const { cleaned, emit, wait } = startCleaner(t)
  emit('main_window_inited')
  await wait(30 * SECOND)
  await wait(MINUTE)
  emit('main_window_hide')
  await wait(4 * MINUTE - SECOND)
  assert.deepEqual(cleaned, ['main', 'database'])
  await wait(SECOND)
  assert.equal(cleaned.length, 4)
})

test('a failure is logged and does not keep the other heap from its cleaning', async t => {
  const error = new Error('no inspector')
  const { cleaned, logged, emit, wait } = startCleaner(t, error)
  emit('main_window_inited')
  await wait(30 * SECOND)
  assert.deepEqual(cleaned, ['database'])
  assert.deepEqual(logged, [['memory_cleaning_failed', error]])
})
