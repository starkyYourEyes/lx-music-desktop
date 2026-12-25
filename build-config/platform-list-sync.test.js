const assert = require('node:assert/strict')
const test = require('node:test')
const load = require('../scripts/test-utils/load-ts-module')
const LIST_IDS = { DEFAULT: 'default', LOVE: 'love', TEMP: 'temp' }
const ordinary = { id: 'wy_manual', source: 'wy', sourceListId: '123', name: 'Manual', locationUpdateTime: null }
const caches = ['netease', 'qq_music', 'kugou'].map(provider => ({ ...ordinary, id: `platform:${provider}:123:created:123` }))
const song = { id: 'wy_10', name: 'Song', singer: 'Singer', interval: '', source: 'wy', meta: {} }

function fixture() {
  const reads = []
  const writes = []
  const rows = []
  const db = load('src/main/worker/dbService/modules/list/index.ts', {
    '@common/constants': { LIST_IDS },
    '@common/utils/common': { arrPush: (array, rows) => array.push(...rows) },
    './dbHelper': {
      queryAllUserList: () => [caches[0], ordinary, ...caches.slice(1)].map((item, position) => ({ ...item, position })),
      queryMusicInfoByListId(id) {
        reads.push(id)
        return [{ ...song, meta: '{}' }]
      },
      overwriteListData: (lists, songs) => writes.push({ lists, songs }),
      insertUserLists(lists) { rows.splice(0, rows.length, ...lists.map(({ id, position }) => ({ id, position }))) },
    },
  })
  const { Event } = load('src/main/event/ListEvent.ts', {
    '@common/constants': { LIST_IDS }, '@common/utils': {}, '@main/modules/platformLiked': {},
  })
  const events = new Event()
  global.lx = {
    event_list: events,
    worker: { dbService: Object.fromEntries(Object.entries(db).map(([key, fn]) => [key, async(...args) => fn(...args)])) },
  }
  const sync = load('src/main/modules/sync/listEvent.ts', { '@common/constants': { LIST_IDS } })
  return { events, db, reads, writes, rows, sync }
}

test('snapshot skips cache reads and outgoing batches omit platform-only edits', async() => {
  const { events, reads, sync } = fixture()
  const data = await sync.getLocalListData()
  assert.deepEqual(reads, ['default', 'love', ordinary.id])
  assert.deepEqual(data.userList, [{ ...ordinary, list: [song] }])
  const sent = []
  const stop = sync.registerListActionEvent(action => sent.push(action))
  for (const cache of caches) {
    events.emit('list_music_overwrite', cache.id, [song])
    events.emit('list_remove', [cache.id])
    events.emit('list_update', [cache])
  }
  await events.list_create(1, [{ ...ordinary, id: 'new' }])
  events.emit('list_music_clear', [ordinary.id, caches[0].id])
  events.emit('list_music_move', caches[0].id, 'love', [song], 'top')
  stop()
  assert.deepEqual(sent.map(item => item.action), ['list_create', 'list_music_clear', 'list_music_add'])
  assert.equal(sent[0].data.position, 0)
  assert.deepEqual(sent[1].data, [ordinary.id])
  assert.equal(sent[2].data.id, 'love')
})

test('both initial and incremental remote replacements keep local songs, never echo them or adopt another account', async() => {
  const { events, db, writes, sync } = fixture()
  const sent = []
  const views = []
  events.on('list_data_overwrite', data => views.push(data))
  const stop = sync.registerListActionEvent(action => sent.push(action))
  const data = {
    defaultList: [],
    loveList: [song],
    userList: [
      { ...ordinary, name: 'Renamed', list: [] },
      { ...caches[0], name: 'Wrong', list: [] },
      { ...caches[1], id: 'platform:qq_music:999:collected:77', list: [] },
    ],
  }
  await sync.setLocalListData(data)
  await sync.handleRemoteListAction({ action: 'list_data_overwrite', data })
  await sync.handleRemoteListAction({ action: 'list_remove', data: caches.map(item => item.id) })
  stop()
  assert.equal(writes.length, 2)
  assert.deepEqual(sent, [])
  for (const view of views) {
    assert.deepEqual(view.userList, [data.userList[0], ...caches.map(item => ({ ...item, list: [song] }))])
  }
  assert.deepEqual(db.getAllUserList().map(item => item.id), [ordinary.id, ...caches.map(item => item.id)])
  assert.equal(writes[1].songs.filter(item => item.listId.startsWith('platform:')).length, 3)
  assert.deepEqual((await sync.getLocalListData()).userList, [data.userList[0]])
  await events.list_data_overwrite({ ...data, userList: [] }, false)
  assert.deepEqual(db.getAllUserList(), [])
})

test('remote indices count shared lists only and move the ordinary side of a mixed batch', async() => {
  const { db, sync } = fixture()
  await sync.handleRemoteListAction({ action: 'list_create', data: { position: 0, listInfos: [{ ...ordinary, id: 'new' }] } })
  await sync.handleRemoteListAction({ action: 'list_update_position', data: { position: 0, ids: [ordinary.id, caches[0].id] } })
  assert.deepEqual(db.getAllUserList().map(item => item.id), [caches[0].id, ordinary.id, 'new', caches[1].id, caches[2].id])
})

// The phone sends every list at once when one is dragged to another place.
test('a whole new order from another device is saved the way it was sent', async() => {
  const { rows, sync } = fixture()
  for (const id of ['c', 'b', 'a']) {
    await sync.handleRemoteListAction({ action: 'list_create', data: { position: 0, listInfos: [{ ...ordinary, id }] } })
  }
  const order = ['a', ordinary.id, 'c', 'b']
  await sync.handleRemoteListAction({ action: 'list_update_position', data: { position: 0, ids: order } })
  assert.deepEqual((await sync.getLocalListData()).userList.map(item => item.id), order)
  assert.deepEqual(rows.sort((a, b) => a.position - b.position).map(item => item.id).filter(id => !id.startsWith('platform:')), order)
})

test('a list that was deleted here in the meantime is left out of a new order', async() => {
  const { db, sync } = fixture()
  await sync.handleRemoteListAction({ action: 'list_create', data: { position: 0, listInfos: [{ ...ordinary, id: 'a' }] } })
  await sync.handleRemoteListAction({ action: 'list_update_position', data: { position: 0, ids: [ordinary.id, 'deleted', 'a'] } })
  assert.deepEqual(db.getAllUserList().map(item => item.id).filter(id => !id.startsWith('platform:')), [ordinary.id, 'a'])
})

test('the interface shows moved lists in the order that is saved', async() => {
  const { db, events } = fixture()
  const userLists = []
  const view = load('src/renderer/store/list/listManage/action.ts', {
    '@common/constants': { LIST_IDS },
    '@common/utils/vueTools': {},
    '@common/utils/common': {},
    '@renderer/utils/data': {},
    './state': { userLists },
  })
  await events.list_create(-1, ['a', 'b', 'c'].map(id => ({ ...ordinary, id })))
  view.setUserLists(db.getAllUserList())
  events.on('list_update_position', view.userListsUpdatePosition)
  for (const [position, ids] of [[0, ['c', 'a', 'b', ordinary.id]], [2, ['b', 'c']], [99, ['c', ordinary.id, 'a']], [1, ['b']]]) {
    await events.list_update_position(position, ids)
    assert.deepEqual(userLists.map(item => item.id), db.getAllUserList().map(item => item.id), `${ids} to ${position}`)
  }
})

test('local profile changes stay visible to the renderer without requesting a sync round', async() => {
  const { events } = fixture()
  const id = caches[0].id
  const metadata = { [id]: { profile: { managed: true, coverUrl: 'https://example.org/cover' } } }
  global.lx.worker.dbService.getPlaylistMetadata = async() => metadata
  const views = []
  const api = load('src/main/modules/sync/listProfileEvent.ts', {
    '@common/utils/listProfileSync': require('../src/common/utils/listProfileSync'),
    '@common/utils/listProfile': require('../src/common/utils/listProfile'),
    '@common/ipcNames': { WIN_MAIN_RENDERER_EVENT_NAME: {} },
    '@main/modules/winMain/main': { sendEvent: (_, data) => views.push(data) },
  })
  let requests = 0
  const stop = api.onPlaylistMetadataChanged(() => requests++)
  api.notifyPlaylistMetadataChanged(metadata, undefined, id)
  events.emit('list_create', 0, caches)
  events.emit('list_remove', [id])
  assert.equal(requests, 0)
  assert.equal(views[0], metadata)
  const clean = await api.getProfileSnapshot()
  assert.deepEqual(clean, { version: 1, listIds: ['default', 'love', ordinary.id], profiles: {} })
  const legacy = { version: 1, listIds: [id], profiles: { [id]: { coverUrl: 'https://example.org/other' } } }
  assert.deepEqual(await api.applyProfileSnapshot(legacy, clean), clean)
  assert.deepEqual(await api.applyProfileSnapshot(clean, legacy), clean)
  events.emit('list_remove', [ordinary.id, id])
  assert.equal(requests, 1)
  stop()
})
