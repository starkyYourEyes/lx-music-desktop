const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const { buildPlayQueueItems } = loadTsModule(path.join(__dirname, '../src/renderer/components/layout/playQueueItems.ts'))
const song = (id, source = 'kw') => ({ id, source, name: `Song ${id}`, singer: 'Artist', interval: '03:20', meta: { songId: id, albumName: '' } })
const later = (id, listId = null) => ({ musicInfo: song(id), listId, isTempPlay: true })
const describe = rows => rows.map(row => row.type == 'heading' ? `[${row.group}]` : `${row.musicInfo.id}@${row.index}`)

test('the queue lists 稍后播放 first, then what follows in the playing list', () => {
  const list = [song('a'), song('b'), song('c')]
  const rows = buildPlayQueueItems({ current: list[0], laterList: [later('x', 'other'), later('y')], listId: 'love', list, listIndex: 0 })
  assert.deepEqual(describe(rows), ['[later]', 'x@0', 'y@1', '[next]', 'b@1', 'c@2'])
  assert.deepEqual(rows.filter(row => row.type == 'song').map(row => row.listId), ['other', null, 'love', 'love'])
  assert.equal(new Set(rows.map(row => row.key)).size, rows.length)
})

test('a group without songs has no heading', () => {
  const list = [song('a'), song('b')]
  assert.deepEqual(describe(buildPlayQueueItems({ current: list[0], laterList: [], listId: 'love', list, listIndex: 0 })), ['[next]', 'b@1'])
  assert.deepEqual(describe(buildPlayQueueItems({ current: list[1], laterList: [later('x')], listId: 'love', list, listIndex: 1 })), ['[later]', 'x@0'])
  assert.deepEqual(buildPlayQueueItems({ current: list[1], laterList: [], listId: 'love', list, listIndex: 1 }), [])
  assert.deepEqual(buildPlayQueueItems({ current: null, laterList: [], listId: null, list: [], listIndex: -1 }), [])
})

test('the same song queued twice for later stays twice, the playing one is left out of the list', () => {
  const list = [song('a'), song('b'), song('a', 'wy'), song('c')]
  const rows = buildPlayQueueItems({ current: song('c'), laterList: [later('b'), later('b')], listId: 'love', list, listIndex: 0 })
  assert.deepEqual(describe(rows), ['[later]', 'b@0', 'b@1', '[next]', 'b@1', 'a@2'])
  assert.equal(new Set(rows.map(row => row.key)).size, rows.length)
})

test('in a room its shared queue comes first, and only the owner of the list goes on with the own list', () => {
  const list = [song('a'), song('b')]
  const rowsOf = party => describe(buildPlayQueueItems({ party, current: list[0], laterList: [later('x')], listId: 'love', list, listIndex: 0 }))
  const queue = [{ id: 'entry', index: 3, musicInfo: song('q') }]
  assert.deepEqual(rowsOf({ queue, nextMusic: null, isListOwner: true }), ['[party]', 'q@3', '[later]', 'x@0', '[next]', 'b@1'])
  assert.deepEqual(rowsOf({ queue, nextMusic: song('n'), isListOwner: false }), ['[party]', 'q@3', '[next]', 'n@-1', '[later]', 'x@0'])
  assert.deepEqual(rowsOf({ queue: [], nextMusic: null, isListOwner: false }), ['[later]', 'x@0'])
})

test('songs from the download list are unwrapped', () => {
  const download = { id: 'd1', progress: 100, metadata: { musicInfo: song('a'), quality: '320k' } }
  const rows = buildPlayQueueItems({ current: song('z'), laterList: [], listId: 'download', list: [download], listIndex: -1 })
  assert.equal(rows[1].musicInfo, download.metadata.musicInfo)
})
