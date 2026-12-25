const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const settle = () => new Promise(resolve => setImmediate(resolve))
const song = id => ({ id, name: id, source: 'tx', meta: {} })

const createFavorites = (t, { inList = [], failing = false } = {}) => {
  const previousWindow = global.window
  t.after(() => { global.window = previousWindow })
  const listeners = []
  global.window = { app_event: { on: (name, listener) => { listeners.push([name, listener]) } } }
  const list = new Set(inList)
  const calls = { checks: [], adds: [], removes: [] }
  const playMusicInfo = { listId: null, musicInfo: null, isTempPlay: false }
  const store = loadTsModule(path.join(__dirname, '../src/renderer/store/list/favorite.ts'), {
    '@common/utils/vueTools': require('vue'),
    '@renderer/store/player/state': { playMusicInfo },
    './state': { loveList: { id: 'love' } },
    './action': {
      checkListExistMusic: async(listId, id) => {
        calls.checks.push(id)
        assert.equal(listId, 'love')
        return list.has(id)
      },
      addListMusics: async(listId, songs) => {
        if (failing) throw new Error('database is locked')
        calls.adds.push([listId, songs.map(({ id }) => id)])
        for (const { id } of songs) list.add(id)
      },
      removeListMusics: async({ listId, ids }) => {
        // What the player is told before the list changes decides which song comes next.
        calls.removes.push([listId, ids, playMusicInfo.isTempPlay])
        for (const id of ids) list.delete(id)
      },
    },
  })
  return { ...store, list, calls, playMusicInfo, listeners, update: ids => listeners.forEach(([, listener]) => listener(ids)) }
}

test('the favorites are asked song by song and follow every change of the list', async t => {
  const store = createFavorites(t, { inList: ['a'] })
  assert.equal(store.isFavoriteSong('a'), false, 'unknown until the database has answered')
  store.lookUpFavoriteSong('a')
  store.lookUpFavoriteSong('b')
  store.lookUpFavoriteSong('a')
  await settle()
  assert.deepEqual(store.calls.checks, ['a', 'b'])
  assert.equal(store.isFavoriteSong('a'), true)
  assert.equal(store.isFavoriteSong('b'), false)
  assert.deepEqual(store.listeners.map(([name]) => name), ['myListUpdate'])

  store.list.add('b')
  store.update(['userlist_1'])
  await settle()
  assert.equal(store.isFavoriteSong('b'), false, 'another list has changed')
  store.update(['userlist_1', 'love'])
  await settle()
  assert.equal(store.isFavoriteSong('b'), true)
})

test('scrolling through a long list does not collect its songs', async t => {
  const store = createFavorites(t, { inList: ['0', '150'] })
  for (let i = 0; i <= 150; i++) store.lookUpFavoriteSong(String(i))
  await settle()
  assert.equal(store.isFavoriteSong('150'), true)
  assert.equal(store.isFavoriteSong('0'), false, 'forgotten, and asked again when its row is back')
  store.calls.checks.length = 0
  store.update(['love'])
  await settle()
  assert.equal(store.calls.checks.length, 100)
})

test('the heart changes at once and goes back when saving fails', async t => {
  const store = createFavorites(t)
  store.lookUpFavoriteSong('a')
  await settle()
  const adding = store.toggleFavoriteSong(song('a'))
  assert.equal(store.isFavoriteSong('a'), true)
  await adding
  assert.deepEqual(store.calls.adds, [['love', ['a']]])
  const removing = store.toggleFavoriteSong(song('a'))
  assert.equal(store.isFavoriteSong('a'), false)
  await removing
  assert.deepEqual(store.calls.removes, [['love', ['a'], false]])

  const broken = createFavorites(t, { failing: true })
  const warn = t.mock.method(console, 'warn', () => {})
  await broken.toggleFavoriteSong(song('a'))
  assert.equal(broken.isFavoriteSong('a'), false)
  assert.equal(warn.mock.callCount(), 1)
})

test('taking the playing song out of the favorites lets the list go on after its old place', async t => {
  const store = createFavorites(t, { inList: ['a', 'b'] })
  for (const id of ['a', 'b']) store.lookUpFavoriteSong(id)
  await settle()
  Object.assign(store.playMusicInfo, { listId: 'love', musicInfo: song('a') })
  await store.toggleFavoriteSong(song('b'))
  assert.deepEqual(store.calls.removes.at(-1), ['love', ['b'], false], 'another song of the list')
  await store.toggleFavoriteSong(song('a'))
  assert.deepEqual(store.calls.removes.at(-1), ['love', ['a'], true])
})
