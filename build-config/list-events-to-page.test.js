const assert = require('node:assert/strict')
const test = require('node:test')
const load = require('../scripts/test-utils/load-ts-module')

const song = (id, name = id) => ({ id, name, singer: '', source: 'wy', interval: null, meta: {} })
const list = (id, name = id) => ({ id, name, locationUpdateTime: null })

/** The main process and a page with the lists a and b, connected by nothing but the messages between them. */
const openApp = () => {
  const same = value => value
  const mocks = {
    '@common/constants': { LIST_IDS: { DEFAULT: 'default', LOVE: 'love', TEMP: 'temp', WEBDAV: 'webdav' } },
    '@common/ipcNames': load('src/common/ipcNames.ts'),
    '@common/utils': {},
    '@common/utils/common': { arrPush: (target, items) => target.push(...items), arrUnshift: (target, items) => target.unshift(...items) },
    '@common/utils/vueTools': { markRaw: same, markRawList: same, toRaw: same, reactive: same },
  }

  const state = load('src/renderer/store/list/listManage/state.ts', mocks)
  const action = load('src/renderer/store/list/listManage/action.ts', {
    ...mocks,
    './state': state,
    '@renderer/utils/data': { overwriteListPosition() {}, overwriteListUpdateInfo() {}, removeListPosition() {}, removeListUpdateInfo() {} },
  })
  const listeners = {}
  const page = load('src/renderer/store/list/listManage/rendererListManage.ts', {
    ...mocks,
    './state': state,
    './action': action,
    '@common/rendererIpc': { rendererOn(name, listener) { listeners[name] = listener } },
  })
  const main = {
    async createSortedList(songs, position, ids) {
      const isMoved = ({ id }) => ids.includes(id)
      return songs.filter(song => !isMoved(song)).toSpliced(position, 0, ...songs.filter(isMoved))
    },
  }
  global.window = { lx: { worker: { main } } }
  const changed = []
  page.registerListAction({}, ids => { changed.push(...ids) })
  action.setUserLists([list('a'), list('b')])
  action.setMusicList('love', [song('1'), song('2')])
  action.setMusicList('a', [song('3'), song('4')])

  const { Event } = load('src/main/event/ListEvent.ts', { ...mocks, '@main/modules/platformLiked': {} })
  const events = new Event()
  global.lx = { event_list: events, worker: { dbService: new Proxy({}, { get: () => async() => {} }) } }
  const errors = []
  load('src/main/modules/commonRenderers/list/winRendererEvent.ts', mocks).registerRendererEvents((name, params) => {
    try {
      listeners[name]({ params: structuredClone(params) })
    } catch (error) { errors.push(error.message) }
  })
  const songsOf = id => state.allMusicList.get(id)?.map(({ name }) => name)
  return { events, read: () => ({ lists: state.userLists.map(({ name }) => name), love: songsOf('love'), a: songsOf('a'), changed, errors }) }
}

const before = { lists: ['a', 'b'], love: ['1', '2'], a: ['3', '4'], changed: [], errors: [] }
const newLists = { defaultList: [], loveList: [song('5')], userList: [{ ...list('c'), list: [] }] }
for (const [event, args, change] of [
  ['list_data_overwrite', [newLists], { lists: ['c'], love: ['5'], a: undefined, changed: ['c', 'a', 'b', 'default', 'love'] }],
  ['list_create', [0, [list('c')]], { lists: ['c', 'a', 'b'] }],
  ['list_remove', [['a']], { lists: ['b'], a: undefined, changed: ['a'] }],
  ['list_update', [[list('a', 'new name')]], { lists: ['new name', 'b'] }],
  ['list_update_position', [0, ['b']], { lists: ['b', 'a'] }],
  ['list_music_add', ['a', [song('5')], 'top'], { a: ['5', '3', '4'], changed: ['a'] }],
  ['list_music_move', ['love', 'a', [song('1')], 'bottom'], { love: ['2'], a: ['3', '4', '1'], changed: ['love', 'a'] }],
  ['list_music_remove', ['a', ['3']], { a: ['4'], changed: ['a'] }],
  ['list_music_update', [[{ id: 'a', musicInfo: song('3', 'new name') }]], { a: ['new name', '4'], changed: ['a'] }],
  ['list_music_update_position', ['a', 0, ['4']], { a: ['4', '3'], changed: ['a'] }],
  ['list_music_overwrite', ['a', [song('5')]], { a: ['5'], changed: ['a'] }],
  ['list_music_clear', [['love', 'a']], { love: [], a: [], changed: ['love', 'a'] }],
]) {
  test(`the page follows ${event} of another device`, async() => {
    const { events, read } = openApp()
    assert.deepEqual(read(), before)
    await events[event](...args, true)
    await new Promise(setImmediate)
    assert.deepEqual(read(), { ...before, ...change })
  })
}
