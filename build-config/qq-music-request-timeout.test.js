const assert = require('node:assert/strict')
const path = require('node:path')
const { test } = require('node:test')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const root = path.resolve(__dirname, '..')
const qqDir = path.join(root, 'src/main/modules/qqMusic')
const auth = loadTsModule(path.join(qqDir, 'auth.ts'))
const request = loadTsModule(path.join(qqDir, 'request.ts'))
const commonMock = {
  formatPlayTime: value => `time:${value}`,
  sizeFormate: value => `size:${value}`,
}
const song = loadTsModule(path.join(qqDir, 'song.ts'), {
  '@common/utils/common': commonMock,
  './auth': auth,
  './request': request,
})
const homeRecommend = loadTsModule(path.join(qqDir, 'homeRecommend.ts'), {
  './auth': auth,
  './request': request,
  './song': song,
})

const cookie = 'uin=o12345; qqmusic_key=test-only-key; qqmusic_guid=guid-1; uid=uid-1'

// Mimics a real fetch: headers arrive, but the body stalls until the request signal aborts.
const createStalledBodyFetch = () => {
  const state = { signal: null }
  let markBodyRequested
  state.bodyRequested = new Promise(resolve => { markBodyRequested = resolve })
  state.fetchImpl = async(url, options) => {
    state.signal = options.signal
    return {
      ok: true,
      status: 200,
      json: () => new Promise((resolve, reject) => {
        markBodyRequested()
        options.signal.addEventListener('abort', () => {
          const error = new Error('The operation was aborted')
          error.name = 'AbortError'
          reject(error)
        })
      }),
    }
  }
  return state
}

const settleOrPending = promise => Promise.race([
  promise.then(value => ({ status: 'fulfilled', value }), reason => ({ status: 'rejected', reason })),
  new Promise(resolve => setImmediate(() => resolve({ status: 'pending' }))),
])

test('QQ guess-like request aborts when the response body stalls past the timeout', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const stalled = createStalledBodyFetch()
  const service = song.createQQMusicSongService({ fetchImpl: stalled.fetchImpl, getCookie: () => cookie })

  const result = service.getGuessLikeSongs()
  await stalled.bodyRequested
  t.mock.timers.tick(10_000)

  const outcome = await settleOrPending(result)
  assert.equal(stalled.signal.aborted, true, 'the 10s timer must still be armed while the body is read')
  assert.equal(outcome.status, 'rejected')
  assert.match(outcome.reason.message, /QQ Music guess-like request failed/)
})

test('QQ home recommendation request aborts when the response body stalls past the timeout', async() => {
  const stalled = createStalledBodyFetch()
  const timers = new Map()
  let nextTimerId = 1
  const service = homeRecommend.createQQMusicHomeRecommendService({
    fetchImpl: stalled.fetchImpl,
    getCookie: () => cookie,
    setTimeoutImpl: (callback, delay) => {
      const id = nextTimerId++
      timers.set(id, { callback, delay })
      return id
    },
    clearTimeoutImpl: id => { timers.delete(id) },
  })

  const result = service.getHomeRecommendation()
  await stalled.bodyRequested
  for (const { callback, delay } of [...timers.values()]) {
    assert.equal(delay, 10_000)
    callback()
  }

  const outcome = await settleOrPending(result)
  assert.equal(stalled.signal.aborted, true, 'the 10s timer must still be armed while the body is read')
  assert.equal(outcome.status, 'rejected')
  assert.match(outcome.reason.message, /QQ Music home recommendation request failed/)
})
