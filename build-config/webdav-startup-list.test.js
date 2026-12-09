const assert = require('node:assert/strict')
const test = require('node:test')
const load = require('../scripts/test-utils/load-ts-module')

const loadListManage = () => {
  const mocks = {
    '@common/constants': { LIST_IDS: { DEFAULT: 'default', LOVE: 'love', WEBDAV: 'webdav', TEMP: 'temp' } },
    '@common/utils/vueTools': { markRaw: value => value, markRawList: value => value, toRaw: value => value, reactive: value => value },
  }
  const state = load('src/renderer/store/list/listManage/state.ts', mocks)
  const action = load('src/renderer/store/list/listManage/action.ts', {
    ...mocks,
    './state': state,
    '@renderer/utils/data': {},
    '@common/utils/common': { arrPush: (target, items) => target.push(...items), arrUnshift: (target, items) => target.unshift(...items) },
  })
  const invoked = []
  const api = load('src/renderer/store/list/listManage/rendererListManage.ts', {
    ...mocks,
    './state': state,
    './action': action,
    '@common/ipcNames': { PLAYER_EVENT_NAME: new Proxy({}, { get: (_, key) => key }) },
    '@common/rendererIpc': { rendererInvoke: async(...args) => { invoked.push(args) }, rendererOn() {}, rendererOff() {} },
  })
  return { state, api, invoked }
}

const withAppEvent = async run => {
  const previousWindow = global.window
  const updates = []
  global.window = { app_event: { myListUpdate: ids => updates.push(ids) } }
  try {
    await run(updates)
  } finally {
    global.window = previousWindow
  }
}

const webdavMusic = id => ({ id: `webdav_${id}`, name: id, singer: '', source: 'webdav', interval: null, meta: {} })

test('a startup WebDAV scan that finishes before the cloud-disk page opens is kept for that page', async() => {
  await withAppEvent(async updates => {
    const { api, invoked } = loadListManage()
    const scanned = [webdavMusic('a'), webdavMusic('b')]

    await api.overwriteListMusics({ listId: 'webdav', musicInfos: scanned })

    assert.deepEqual(updates, [['webdav']])
    assert.deepEqual((await api.getListMusics('webdav')).map(music => music.id), ['webdav_a', 'webdav_b'])
    assert.equal(invoked.length, 0, 'the WebDAV list lives only in the renderer and is never written to the DB')
  })
})

test('a WebDAV scan that finishes while the page is open replaces the list the page already holds', async() => {
  await withAppEvent(async() => {
    const { api } = loadListManage()
    const held = await api.getListMusics('webdav')
    assert.deepEqual(held, [])

    await api.overwriteListMusics({ listId: 'webdav', musicInfos: [webdavMusic('a')] })

    assert.equal(await api.getListMusics('webdav'), held, 'the page keeps the same array, so no second copy is made')
    assert.deepEqual(held.map(music => music.id), ['webdav_a'])
  })
})
