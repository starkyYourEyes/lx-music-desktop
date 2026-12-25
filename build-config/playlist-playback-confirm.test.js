const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const root = path.resolve(__dirname, '..')
const song = id => ({ id: `tx_${id}`, source: 'tx', name: id, meta: {} })
const deferred = () => {
  let resolvePromise
  const promise = new Promise(resolve => { resolvePromise = resolve })
  return { promise, resolve: resolvePromise }
}

const createPlayback = (t, options = {}) => {
  const oldWindow = global.window
  t.after(() => { global.window = oldWindow })
  let now = 1000
  global.window = { performance: { now: () => now }, i18n: { t: key => key } }
  const setting = {
    'list.isClickPlayList': false,
    'list.isShowPlayListConfirm': true,
    ...options.setting,
  }
  const props = {
    list: [song('one'), song('two')],
    confirmListPlay: true,
    listContextId: 'tx__211111',
    ...options.props,
  }
  const calls = { prompts: [], settings: [], lists: [], single: [], defaultAdds: [], direct: [], queued: [], cleared: 0 }
  const defaultSongs = []
  let unmount
  const usePlay = loadTsModule(path.join(root, 'src/renderer/components/material/OnlineList/usePlay.ts'), {
    '@common/utils/vueTools': { onBeforeUnmount: callback => { unmount = callback } },
    '@common/constants': { LIST_IDS: { PLAY_LATER: 'later' } },
    '@renderer/store/list/state': { defaultList: { id: 'default' } },
    '@renderer/store/list/action': {
      getListMusics: async() => defaultSongs,
      addListMusics: async(id, songs) => { calls.defaultAdds.push([id, songs]); defaultSongs.push(...songs) },
    },
    '@renderer/store/list/listManage/state': { retainMusicList: () => () => {} },
    '@renderer/store/player/action': { addTempPlayList: songs => calls.queued.push(songs) },
    '@renderer/store/setting': {
      appSetting: setting,
      updateSetting: patch => { calls.settings.push(patch); Object.assign(setting, patch) },
    },
    '@renderer/plugins/Dialog': {
      dialog: {
        confirmWithCheckbox: async config => {
          calls.prompts.push(config)
          return options.answer ?? { confirmed: true, checked: false }
        },
      },
    },
    '@renderer/core/party': {},
    '@renderer/store/party': { partyPlayer: { handleSelect: () => !!options.isRefused } },
    '@renderer/core/player': {
      playList: (...args) => calls.direct.push(args),
      playMusicByInfo: (...args) => calls.single.push(args),
    },
  }).default
  const playback = usePlay({
    props,
    selectedList: { value: options.selected ?? [] },
    removeAllSelect() { calls.cleared++ },
    emit: (event, index) => {
      calls.lists.push([event, index])
      options.onPlayList?.(index)
    },
  })
  const doubleClick = async(index = 1) => {
    await playback.doubleClickPlay(index)
    now += 100
    return playback.doubleClickPlay(index)
  }
  return { calls, props, setting, playback, doubleClick, unmount: () => unmount() }
}

test('single clicks and invalid rows do not prompt or start playback', async t => {
  const h = createPlayback(t)
  await h.playback.doubleClickPlay(0)
  await h.playback.doubleClickPlay(1)
  await h.doubleClick(99)
  assert.deepEqual(h.calls.prompts, [])
  assert.deepEqual(h.calls.lists, [])
  assert.deepEqual(h.calls.single, [])
})

for (const confirmed of [true, false]) {
  test(`answer ${confirmed ? 'yes' : 'no'} applies only to this double click unless remembered`, async t => {
    const h = createPlayback(t, { answer: { confirmed, checked: false } })
    await h.doubleClick()
    assert.equal(h.calls.prompts.length, 1)
    assert.deepEqual(h.calls.settings, [])
    assert.deepEqual(h.calls.lists, confirmed ? [['play-list', 1]] : [])
    assert.deepEqual(h.calls.single, confirmed ? [] : [[h.props.list[1], { clearTempList: false }]])
    assert.deepEqual(h.calls.defaultAdds, [])
    assert.deepEqual(h.calls.direct, [])
    await h.doubleClick(0)
    assert.equal(h.calls.prompts.length, 2)
  })

  test(`remembered ${confirmed ? 'yes' : 'no'} skips future prompts`, async t => {
    const h = createPlayback(t, { answer: { confirmed, checked: true } })
    await h.doubleClick()
    assert.deepEqual(h.calls.settings, [{
      'list.isShowPlayListConfirm': false,
      'list.isClickPlayList': confirmed,
    }])
    await h.doubleClick(0)
    assert.equal(h.calls.prompts.length, 1)
    assert.equal(h.calls.lists.length, confirmed ? 2 : 0)
    assert.equal(h.calls.single.length, confirmed ? 0 : 2)
    h.setting['list.isShowPlayListConfirm'] = true
    await h.doubleClick()
    assert.equal(h.calls.prompts.length, 2)
  })
}

test('QQ Daily 30 also asks and honors no despite its direct playback flag', async t => {
  const h = createPlayback(t, {
    props: { directListPlay: true, listContextId: 'tx__qq_daily_30' },
    answer: { confirmed: false, checked: false },
  })
  await h.doubleClick()
  assert.equal(h.calls.prompts.length, 1)
  assert.deepEqual(h.calls.lists, [])
  assert.deepEqual(h.calls.single, [[h.props.list[1], { clearTempList: false }]])
})

test('an existing automatic-switch setting still asks until the user opts out', async t => {
  const h = createPlayback(t, {
    setting: { 'list.isClickPlayList': true },
    answer: { confirmed: false, checked: false },
  })
  await h.doubleClick()
  assert.equal(h.calls.prompts.length, 1)
  assert.deepEqual(h.calls.lists, [])
  assert.equal(h.calls.single.length, 1)
})

test('repeated double clicks share one pending confirmation', async t => {
  const answer = deferred()
  const h = createPlayback(t, { answer: answer.promise })
  const first = h.doubleClick()
  await Promise.resolve()
  await h.doubleClick(0)
  assert.equal(h.calls.prompts.length, 1)
  assert.deepEqual(h.calls.lists, [])
  answer.resolve({ confirmed: true, checked: false })
  await first
  assert.deepEqual(h.calls.lists, [['play-list', 1]])
})

for (const invalidate of ['unmount', 'playlist', 'rows']) {
  test(`a confirmation after changing ${invalidate} cannot play or save a stale choice`, async t => {
    const answer = deferred()
    const h = createPlayback(t, { answer: answer.promise })
    const pending = h.doubleClick()
    await Promise.resolve()
    if (invalidate == 'unmount') h.unmount()
    else if (invalidate == 'playlist') h.props.listContextId = 'tx__different'
    else h.props.list.splice(0, 2, song('replacement-one'), song('replacement-two'))
    answer.resolve({ confirmed: true, checked: true })
    await pending
    assert.deepEqual(h.calls.lists, [])
    assert.deepEqual(h.calls.single, [])
    assert.deepEqual(h.calls.settings, [])
  })
}

test('search results and local music keep their existing playback paths without a prompt', async t => {
  const h = createPlayback(t, { props: { confirmListPlay: false } })
  await h.doubleClick()
  assert.deepEqual(h.calls.prompts, [])
  assert.deepEqual(h.calls.defaultAdds, [['default', [h.props.list[1]]]])
  assert.deepEqual(h.calls.direct, [['default', 0]])
  h.props.directListPlay = true
  await h.doubleClick()
  assert.deepEqual(h.calls.lists, [['play-list', 1]])
  assert.deepEqual(h.calls.prompts, [])
})

test('yes installs the QQ playlist and starts at the double-clicked song', async t => {
  const tempListMeta = { id: 'old-playlist' }
  const lists = []
  const plays = []
  const detail = loadTsModule(path.join(root, 'src/renderer/views/songList/Detail/action.ts'), {
    '@common/constants': { LIST_IDS: { TEMP: 'temp' } },
    '@renderer/store/list/state': { tempListMeta, userLists: [] },
    '@renderer/plugins/Dialog': { dialog: {} },
    '@renderer/store/list/importSourceList': { importSourceList() {} },
    '@renderer/store/songList/action': {
      getListDetail: async() => { throw new Error('the visible songs are already loaded') },
      getListDetailAll: async() => [song('one'), song('two'), song('three')],
    },
    '@renderer/store/list/action': {
      setTempList: async(id, list) => { tempListMeta.id = id; lists.push(list) },
    },
    '@renderer/core/player/action': { playList: (...args) => plays.push(args) },
    '@renderer/store/dailyRecommend/state': { DAILY_RECOMMEND_TEMP_LIST_ID: 'daily' },
    '@renderer/store/qqMusic': { getQQMusicAccountKey: () => 'account' },
    '@renderer/store/qqDailyRecommend/action': { playQQDailyRecommend() {} },
    '@renderer/store/qqDailyRecommend/state': { QQ_DAILY_RECOMMEND_LIST_ID: 'qq_daily_30' },
  })
  let installing
  const h = createPlayback(t, {
    onPlayList: index => { installing = detail.playSongListDetail('211111', 'tx', h.props.list, index) },
  })
  await h.doubleClick()
  await installing
  assert.equal(tempListMeta.id, 'tx__211111')
  assert.deepEqual(plays, [['temp', 1]])
  assert.deepEqual(lists.at(-1), [song('one'), song('two'), song('three')])
})

test('checkbox dialogs return both choices while existing confirmations still return booleans', async t => {
  const oldDocument = global.document
  t.after(() => { global.document = oldDocument })
  global.document = {
    createElement: () => ({}),
    getElementById: () => ({ appendChild() {} }),
  }
  let instance
  const { dialog } = loadTsModule(path.join(root, 'src/renderer/plugins/Dialog/index.js'), {
    './Dialog.vue': {},
    vue: {
      createApp: () => ({
        mount: () => (instance = { $el: {}, checkboxChecked: false }),
        unmount() {},
      }),
    },
  })
  for (const confirmed of [true, false]) {
    for (const checked of [true, false]) {
      const response = dialog.confirmWithCheckbox({ message: 'Switch?', checkboxLabel: 'Remember' })
      assert.equal(instance.showCancel, true)
      assert.equal(instance.checkboxLabel, 'Remember')
      instance.checkboxChecked = checked
      instance[confirmed ? 'handleComfirm' : 'handleCancel']()
      assert.deepEqual(await response, { confirmed, checked })
      assert.equal(instance.visible, false)
    }
    const response = dialog.confirm('Existing confirmation')
    assert.equal(instance.checkboxLabel, '')
    instance[confirmed ? 'handleComfirm' : 'handleCancel']()
    assert.equal(await response, confirmed)
  }
})

test('a song that cannot be played because only the host decides does not end up in the trial list', async t => {
  const h = createPlayback(t, { isRefused: true })
  await h.playback.handlePlayMusic(0, true)
  assert.deepEqual([h.calls.defaultAdds, h.calls.direct, h.calls.single], [[], [], []])
})

test('playing next goes to the front of the queue: one song from its button, the selection from the menu', t => {
  const online = createPlayback(t, { selected: [song('one'), song('two')] })
  online.playback.handlePlayMusicNext(1, true)
  assert.deepEqual(online.calls.queued, [[{ listId: 'later', musicInfo: song('two'), isTop: true }]])
  assert.equal(online.calls.cleared, 0, 'the selection is still there')
  online.playback.handlePlayMusicNext(1, false)
  assert.deepEqual(online.calls.queued[1].map(({ musicInfo, isTop }) => [musicInfo.name, isTop]), [['one', true], ['two', true]])
  assert.equal(online.calls.cleared, 1)

  const queued = []
  const usePlay = loadTsModule(path.join(root, 'src/renderer/views/List/MusicList/usePlay.js'), {
    '@renderer/store/player/action': { addTempPlayList: songs => queued.push(songs) },
    '@renderer/core/player': { playList() {} },
    '@renderer/core/party': {},
  }).default
  const saved = usePlay({ props: { listId: 'userlist_1' }, selectedList: { value: [] }, list: { value: [song('one'), song('two')] }, removeAllSelect() {} })
  saved.handlePlayMusicNext(1, false)
  assert.deepEqual(queued, [[{ listId: 'userlist_1', musicInfo: song('two'), isTop: true }]])
})
