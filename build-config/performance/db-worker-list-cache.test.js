const assert = require('node:assert/strict')
const test = require('node:test')
const load = require('../../scripts/test-utils/load-ts-module')

const LIST_IDS = { DEFAULT: 'default', LOVE: 'love', TEMP: 'temp' }

const createDisk = lists => {
  const reads = []
  const metaReads = []
  const dbHelper = new Proxy({
    queryMusicInfoByListId: listId => {
      reads.push(listId)
      return (lists.get(listId) ?? []).map(music => ({ ...music, meta: JSON.stringify(music.meta) }))
    },
    queryFirstMusicMetaByListId: listId => {
      metaReads.push(listId)
      const first = lists.get(listId)?.[0]
      return first ? (typeof first.rawMeta == 'string' ? first.rawMeta : JSON.stringify(first.meta)) : undefined
    },
    queryAllUserList: () => [],
    deleteUserLists: () => {},
  }, { get: (target, key) => target[key] ?? (() => {}) })
  return { dbHelper, reads, metaReads }
}

const loadListModule = dbHelper => load('src/main/worker/dbService/modules/list/index.ts', {
  '@common/constants': { LIST_IDS },
  '@common/utils/common': { arrPush: (target, items) => target.push(...items), arrUnshift: (target, items) => target.unshift(...items), arrPushByPosition: () => {} },
  './dbHelper': dbHelper,
})

const song = (id, picUrl) => ({ id, name: id, singer: '', source: 'wy', interval: '', meta: picUrl == null ? {} : { picUrl } })

test('first covers come from one-row reads and never parse whole lists', () => {
  const lists = new Map([
    ['a', [song('a1', 'cover:a'), song('a2', 'other')]],
    ['b', []],
    ['c', [{ ...song('c1'), rawMeta: '{not json' }]],
    ['d', [song('d1')]],
  ])
  const { dbHelper, reads, metaReads } = createDisk(lists)
  const list = loadListModule(dbHelper)
  assert.deepEqual(list.getListsFirstCover(['a', 'b', 'c', 'd']), { a: 'cover:a', b: '', c: '', d: '' })
  assert.deepEqual(reads, [], 'cover lookup must not load full lists')
  assert.deepEqual(metaReads, ['a', 'b', 'c', 'd'])
})

test('first cover of a cached list reflects in-memory order without a database read', () => {
  const lists = new Map([['a', [song('a1', 'cover:a1'), song('a2', 'cover:a2')]]])
  const { dbHelper, metaReads } = createDisk(lists)
  const list = loadListModule(dbHelper)
  list.getListMusics('a').reverse()
  assert.deepEqual(list.getListsFirstCover(['a']), { a: 'cover:a2' })
  assert.deepEqual(metaReads, [])
})

test('parsed lists are LRU-bounded while default, love and temp stay pinned', () => {
  const lists = new Map()
  for (const id of ['default', 'love', 'temp']) lists.set(id, [song(`${id}-1`)])
  for (let i = 0; i < 20; i++) lists.set(`user-${i}`, [song(`u${i}`)])
  const { dbHelper, reads } = createDisk(lists)
  const list = loadListModule(dbHelper)
  for (const id of ['default', 'love', 'temp']) list.getListMusics(id)
  for (let i = 0; i < 20; i++) list.getListMusics(`user-${i}`)
  reads.length = 0
  for (const id of ['default', 'love', 'temp']) list.getListMusics(id)
  assert.deepEqual(reads, [], 'pinned lists stay parsed')
  list.getListMusics('user-19')
  assert.deepEqual(reads, [], 'recent lists stay parsed')
  list.getListMusics('user-0')
  assert.deepEqual(reads, ['user-0'], 'old inactive lists are re-read from SQLite')
})

test('oversized inactive lists are not retained and removed lists are evicted', () => {
  const lists = new Map([
    ['huge', Array.from({ length: 9000 }, (_, i) => song(`h${i}`))],
    ['gone', [song('g1')]],
  ])
  const { dbHelper, reads } = createDisk(lists)
  const list = loadListModule(dbHelper)
  assert.equal(list.getListMusics('huge').length, 9000)
  list.getListMusics('huge')
  assert.deepEqual(reads, ['huge', 'huge'])
  list.getListMusics('gone')
  list.removeUserLists(['gone'])
  lists.delete('gone')
  assert.deepEqual(list.getListMusics('gone'), [])
  assert.deepEqual(reads.slice(-2), ['gone', 'gone'])
})
