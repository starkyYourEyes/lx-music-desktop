const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const actionPath = path.resolve(__dirname, '../src/renderer/store/list/action.ts')

const song = (source, id) => ({ id, name: id, singer: '', source, interval: null, meta: { songId: id, albumName: '', qualitys: [], _qualitys: {} } })

// Tracks how many like requests are in flight at once; each request settles on the next macrotask.
const createLikeTracker = ({ failIds = [] } = {}) => {
  let active = 0
  let peak = 0
  const started = []
  const like = async musicInfo => {
    started.push(musicInfo.id)
    active++
    peak = Math.max(peak, active)
    await new Promise(resolve => setImmediate(resolve))
    active--
    if (failIds.includes(musicInfo.id)) throw new Error(`like failed: ${musicInfo.id}`)
  }
  return { like, started, get peak() { return peak } }
}

const loadListAction = ({ likeNeteaseMusic = async() => {}, likeQQMusic = async() => {} }) => loadTsModule(actionPath, {
  '@renderer/store/setting': { appSetting: { 'list.addMusicLocationType': 'append' } },
  './state': { fetchingListStatus: {}, listUpdateTimes: {}, allMusicList: new Map(), userLists: [], tempListMeta: {} },
  '@renderer/store/list/listManage': {
    registerListAction: () => () => {},
    createUserList: async() => {},
    addListMusics: async() => {},
    moveListMusics: async() => {},
    overwriteListMusics: async() => {},
  },
  '@renderer/store/list/listManage/action': { setMusicList: () => [], stageMusicList: () => {} },
  '@common/utils/vueTools': { toRaw: value => value },
  '@common/constants': { LIST_IDS: { DEFAULT: 'default', LOVE: 'love', WEBDAV: 'webdav', TEMP: 'temp' } },
  '@renderer/utils/ipc': {
    likeNeteaseMusic,
    likeQQMusic,
    listWebDAVMusics: async() => [],
    uploadLocalMusicToWebDAV: async music => music,
  },
  '@common/listGroup': { resolveUserListGroup: () => 'mine' },
  '@common/utils': { log: { error() {}, warn() {} } },
  './group': { cacheUserListGroup() {}, requestUserListReveal() {}, setUserListGroup: async() => {} },
})

const songs = (source, count) => Array.from({ length: count }, (_, index) => song(source, `${source}-${index}`))

test('adding many NetEase songs to favorites likes them a few at a time', async() => {
  const tracker = createLikeTracker()
  const action = loadListAction({ likeNeteaseMusic: tracker.like })
  await action.syncNeteaseLikedMusics(songs('wy', 50))
  assert.equal(tracker.started.length, 50)
  assert.ok(tracker.peak <= 4, `at most 4 like requests may run at once, saw ${tracker.peak}`)
})

test('adding many QQ Music songs to favorites likes them a few at a time', async() => {
  const tracker = createLikeTracker()
  const action = loadListAction({ likeQQMusic: tracker.like })
  await action.syncQQMusicLikedMusics(songs('tx', 50))
  assert.equal(tracker.started.length, 50)
  assert.ok(tracker.peak <= 4, `at most 4 like requests may run at once, saw ${tracker.peak}`)
})

test('a failed NetEase like still attempts every song, then reports the failure', async() => {
  const tracker = createLikeTracker({ failIds: ['wy-3'] })
  const action = loadListAction({ likeNeteaseMusic: tracker.like })
  await assert.rejects(action.syncNeteaseLikedMusics(songs('wy', 10)), /like failed: wy-3/)
  assert.equal(tracker.started.length, 10)
})
