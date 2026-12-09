const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const actionPath = path.resolve(__dirname, '../src/renderer/store/list/action.ts')

const localMusic = id => ({ id, name: id, singer: '', source: 'local', interval: null, meta: { filePath: `/music/${id}.mp3`, songId: id, albumName: '', ext: 'mp3' } })
const onlineMusic = id => ({ id, name: id, singer: '', source: 'kw', interval: null, meta: { songId: id, albumName: '', qualitys: [], _qualitys: {} } })
const webdavMusic = id => ({ id: `webdav_${id}`, name: id, singer: '', source: 'webdav', interval: null, meta: {} })

const loadListAction = ({ upload }) => {
  const added = []
  const warnings = []
  const action = loadTsModule(actionPath, {
    '@renderer/store/setting': { appSetting: { 'list.addMusicLocationType': 'append' } },
    './state': { fetchingListStatus: {}, listUpdateTimes: {}, allMusicList: new Map(), userLists: [], tempListMeta: {} },
    '@renderer/store/list/listManage': {
      registerListAction: () => () => {},
      createUserList: async() => {},
      addListMusics: async payload => { added.push(payload) },
      moveListMusics: async() => {},
      overwriteListMusics: async() => {},
    },
    '@renderer/store/list/listManage/action': { setMusicList: () => [], stageMusicList: () => {} },
    '@common/utils/vueTools': { toRaw: value => value },
    '@common/constants': { LIST_IDS: { DEFAULT: 'default', LOVE: 'love', WEBDAV: 'webdav', TEMP: 'temp' } },
    '@renderer/utils/ipc': {
      likeNeteaseMusic: async() => {},
      likeQQMusic: async() => {},
      listWebDAVMusics: async() => [],
      uploadLocalMusicToWebDAV: upload,
    },
    '@common/listGroup': { resolveUserListGroup: () => 'mine' },
    '@common/utils': { log: { error() {}, warn: (...args) => warnings.push(args) } },
    './group': {
      cacheUserListGroup() {},
      requestUserListReveal() {},
      setUserListGroup: async() => {},
    },
  })
  return { action, added, warnings }
}

const withAppEvent = async run => {
  const previousWindow = global.window
  global.window = { app_event: { myListUpdate() {} } }
  try {
    await run()
  } finally {
    global.window = previousWindow
  }
}

test('a local song whose WebDAV upload fails is still added to the list as a local song', async() => {
  await withAppEvent(async() => {
    const { action, added } = loadListAction({
      upload: async() => { throw new Error('WebDAV config is incomplete') },
    })

    await action.addListMusics('default', [localMusic('a'), onlineMusic('b')], undefined, { skipNeteaseSync: true, skipQQMusicSync: true })

    assert.deepEqual(added.map(payload => payload.musicInfos.map(music => music.id)), [['a', 'b']])
    assert.equal(added[0].musicInfos[0].source, 'local')
  })
})

test('only the songs whose upload failed fall back to local entries', async() => {
  await withAppEvent(async() => {
    const { action, added } = loadListAction({
      upload: async music => {
        if (music.id == 'outside') throw new Error('Local music file is outside the configured folders')
        return webdavMusic(music.id)
      },
    })

    await action.addListMusics('love', [localMusic('inside'), localMusic('outside')], undefined, { skipNeteaseSync: true, skipQQMusicSync: true })

    assert.deepEqual(added[0].musicInfos.map(music => music.id), ['webdav_inside', 'outside'])
  })
})
