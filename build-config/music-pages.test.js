const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const loadModule = require('../scripts/test-utils/load-ts-module')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const { mountNodes } = require('../scripts/test-utils/mount-nodes')
const { createPlayer, registerSongList, useI18n } = require('../scripts/test-utils/song-list-components')

const { h, nextTick, reactive, ref, shallowReactive } = vue
const renderer = path.resolve(__dirname, '../src/renderer')
const load = (file, mocks = {}) => loadVueSfc(path.join(renderer, file), {
  '@common/utils/vueTools': vue,
  '@renderer/plugins/i18n': { useI18n },
  ...mocks,
}).default
const settle = async() => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const buttons = root => root.findAll(({ type }) => type == 'button')
const button = (root, label) => buttons(root).find(node => (node.label ?? node.textContent.trim()) == label)
const icons = root => root.findAll(({ type }) => type == 'i').map(node => node.props.name)

const mount = (t, component, register = () => {}) => {
  const { root, unmount } = mountNodes(component, {}, app => {
    registerSongList(app)
    app.component('SvgIcon', { props: ['name'], render() { return h('i', { name: this.name }) } })
    register(app)
  })
  t.after(unmount)
  return root
}

const mountLocalMusic = (t, { dirs = ['/music'], songs = [], isScanning = false, error = '', scan = async() => {} } = {}) => {
  const state = { localMusicList: shallowReactive([...songs]), isScanningLocalMusic: ref(isScanning), localMusicScanError: ref(error), LOCAL_MUSIC_LIST_ID: 'local_music' }
  const player = createPlayer()
  const calls = []
  const root = mount(t, load('views/LocalMusic/index.vue', {
    '@common/utils/vueRouter': { useRouter: () => ({ push: route => { calls.push(['open', route.path, route.query.name]) } }) },
    '@common/constants': { LIST_IDS: { TEMP: 'temp' } },
    '@common/utils/localMusicSettings': { normalizeLocalMusicDirs: dirs => dirs },
    '@root/lang': { useI18n },
    '@renderer/plugins/Dialog': { dialog: async message => { calls.push(['dialog', message]) } },
    '@renderer/core/player': { playList: (...args) => { calls.push(['play', ...args]) }, togglePlay: () => { calls.push(['toggle']) } },
    '@renderer/store/list/action': { setTempList: async(id, list) => { calls.push(['queue', id, list.length]) } },
    '@renderer/store/player/listState': player.listState,
    '@renderer/store/setting': { appSetting: { 'localMusic.dirs': dirs } },
    '@renderer/store/localMusic/action': { loadLocalMusicList: async(force = false) => { calls.push(['scan', force]); return scan(state) } },
    '@renderer/store/localMusic/state': state,
  }), app => { app.component('MaterialOnlineList', { props: ['list'], render() { return h('main', String(this.list.length)) } }) })
  return { root, state, player, calls, list: () => root.find(node => node.type == 'main') }
}

test('local music without a folder leads to the setting for it', t => {
  const { root, calls, list } = mountLocalMusic(t, { dirs: [] })
  assert.match(root.textContent, /local_music__no_folders.*local_music__no_folders_detail/)
  assert.deepEqual([list(), button(root, 'local_music__refresh')], [null, undefined], 'there is nothing to scan')
  button(root, 'local_music__add_folder').fire('click')
  assert.deepEqual(calls, [['scan', false], ['open', '/setting', 'SettingLocalMusic']])
})

test('a scan that failed shows its reason once, with a button to repeat it', async t => {
  const { root, state, calls } = mountLocalMusic(t, {
    scan: async state => { state.localMusicScanError.value = 'no access'; throw new Error('no access') },
  })
  await settle()
  assert.match(root.textContent, /local_music__scan_error.*no access/)
  button(root, 'retry').fire('click')
  await settle()
  assert.deepEqual(calls, [['scan', false], ['scan', true]], 'the page says it, so no dialog does')

  state.localMusicList.push({ id: '1' })
  await nextTick()
  button(root, 'local_music__refresh').fire('click')
  await settle()
  assert.equal(calls.at(-1)[0], 'dialog', 'with songs on the page there is no other place for it')
})

test('while the folders are scanned the songs that are known stay', async t => {
  const { root, state, list } = mountLocalMusic(t, { isScanning: true })
  assert.match(root.textContent, /local_music__scanning/)
  assert.equal(button(root, 'local_music__refresh').props.disabled, true)
  state.localMusicList.push({ id: '1' }, { id: '2' })
  await nextTick()
  assert.equal(list().textContent, '2')
  assert.doesNotMatch(root.textContent, /local_music__scanning/)
  state.isScanningLocalMusic.value = false
  state.localMusicList.length = 0
  await nextTick()
  assert.match(root.textContent, /local_music__empty/)
})

test('all local songs play, and then pause and go on', async t => {
  const { root, player, calls } = mountLocalMusic(t, { songs: [{ id: '1' }, { id: '2' }] })
  button(root, 'list_profile__play_all').fire('click')
  await settle()
  assert.deepEqual(calls.slice(1), [['queue', 'local_music', 2], ['play', 'temp', 0]])
  player.play('temp', 'local_music')
  await nextTick()
  button(root, 'player__pause').fire('click')
  player.isPlay.value = false
  await nextTick()
  button(root, 'list_profile__resume').fire('click')
  assert.deepEqual(calls.slice(3), [['toggle'], ['toggle']])
})

const mountCloudDisk = async(t, { songs = [], configured = true, refresh = async() => {} } = {}) => {
  const listeners = new Set()
  const previousWindow = global.window
  global.window = { app_event: { on: (_, listener) => listeners.add(listener), off: (_, listener) => listeners.delete(listener) } }
  const cloud = { songs, configured }
  const player = createPlayer()
  const calls = []
  const fetchingListStatus = reactive({})
  const root = mount(t, load('views/CloudDisk/index.vue', {
    '@common/utils/vueRouter': { useRouter: () => ({ push: route => { calls.push(['open', route.query.name]) } }) },
    '@renderer/plugins/Dialog': { dialog: async message => { calls.push(['dialog', message]) } },
    '@renderer/core/player': { playList: (...args) => { calls.push(['play', ...args]) }, togglePlay: () => { calls.push(['toggle']) } },
    '@renderer/store/list/action': { getListMusics: async() => cloud.songs, refreshWebDAVList: async() => { calls.push(['refresh']); await refresh(cloud) } },
    '@renderer/store/list/state': { fetchingListStatus, webDAVList: { id: 'webdav', name: '' } },
    '@renderer/store/player/listState': player.listState,
    '@renderer/utils/ipc': { getWebDAVCredentialStatus: async() => ({ configured: cloud.configured }) },
    '@renderer/utils/errorMessage': loadModule(path.join(renderer, 'utils/errorMessage.ts')),
    '@renderer/views/List/MusicList/index.vue': { __esModule: true, default: { props: ['listId'], methods: { handleMenuClick() {} }, render: () => h('main') } },
  }))
  t.after(() => { global.window = previousWindow })
  await settle()
  return { root, cloud, player, calls, fetchingListStatus, update: async(ids = ['webdav']) => { for (const listener of listeners) listener(ids); await settle() }, list: () => root.find(node => node.type == 'main') }
}

test('a cloud drive without an account leads to the setting for it', async t => {
  const { root, calls, list } = await mountCloudDisk(t, { configured: false })
  assert.match(root.textContent, /cloud_disk__not_connected.*cloud_disk__not_connected_detail/)
  assert.equal(list(), null)
  button(root, 'cloud_disk__connect').fire('click')
  assert.deepEqual(calls, [['open', 'SettingLocalMusic']])
})

test('a cloud drive that cannot be reached says why, and its songs come with the next try', async t => {
  let isOnline = false
  const { root, calls, cloud, update, list } = await mountCloudDisk(t, {
    refresh: async() => { if (!isOnline) throw new Error("Error invoking remote method 'winMain_list_webdav_musics': Error: WebDAV PROPFIND failed: 401") },
  })
  assert.match(root.textContent, /cloud_disk__empty/)
  button(root, 'lists__refresh_webdav').fire('click')
  await settle()
  assert.match(root.textContent, /cloud_disk__refresh_errorWebDAV PROPFIND failed: 401/)
  isOnline = true
  button(root, 'retry').fire('click')
  await settle()
  cloud.songs = [{ id: '1' }, { id: '2' }]
  await update(['love'])
  assert.equal(list(), null, 'another list changed')
  await update()
  assert.ok(list())
  assert.match(root.textContent, /local_music__count/)
  assert.deepEqual(calls, [['refresh'], ['refresh']])
})

test('a refresh that fails while songs are shown says so in a dialog', async t => {
  const { root, calls, fetchingListStatus, list } = await mountCloudDisk(t, { songs: [{ id: '1' }], refresh: async() => { throw new Error('timeout') } })
  button(root, 'lists__refresh_webdav').fire('click')
  await settle()
  assert.deepEqual([calls, !!list()], [[['refresh'], ['dialog', 'cloud_disk__refresh_failed']], true])
  fetchingListStatus.webdav = true
  await nextTick()
  assert.equal(button(root, 'lists__refresh_webdav').props.disabled, true)
})

test('all songs of the cloud drive play from its page', async t => {
  const { root, player, calls } = await mountCloudDisk(t, { songs: [{ id: '1' }] })
  button(root, 'list_profile__play_all').fire('click')
  player.play('webdav')
  await nextTick()
  assert.ok(icons(root).includes('ui-pause'))
  button(root, 'player__pause').fire('click')
  assert.deepEqual(calls, [['play', 'webdav', 0], ['toggle']])
})

test('the recent plays say how many there are, or what will be there', async t => {
  const recentPlayList = shallowReactive([])
  const root = mount(t, load('views/RecentPlay/index.vue', {
    '@common/constants': { LIST_IDS: { PLAY_LATER: null } },
    '@common/utils/common': { formatPlayTime2: String },
    '@root/lang': { useI18n },
    '@renderer/core/player': { playMusicByInfo() {} },
    '@renderer/store/player/action': { addTempPlayList() {} },
    '@renderer/store/player/state': { playMusicInfo: { musicInfo: null } },
    '@renderer/store/recentPlay/action': { RECENT_PLAY_LIMIT: 520 },
    '@renderer/store/recentPlay/state': { recentPlayList },
    '@renderer/store/setting': { appSetting: {} },
    '@renderer/components/material/useMusicRowMetrics': { useMusicRowMetrics: () => ({ listItemHeight: ref(60), artworkSize: ref(44) }) },
  }), app => {
    app.component('BaseVirtualizedList', { props: ['list'], render() { return h('main', String(this.list.length)) } })
    app.component('CommonListAddModal', { render: () => null })
  })
  assert.match(root.textContent, /recent_play__empty.*recent_play__empty_detail/)
  assert.doesNotMatch(root.textContent, /recent_play__count/)
  recentPlayList.push({ id: '1', source: 'kw', playablePayload: null })
  await nextTick()
  assert.match(root.textContent, /recent_play__count/)
  assert.equal(root.find(node => node.type == 'main').textContent, '1')
})

test('the page of a feature that is switched off names the feature', t => {
  const FeatureDisabled = feature => load('views/FeatureDisabled.vue', {
    '@common/utils/vueRouter': { useRoute: () => ({ query: { feature } }) },
    '@renderer/plugins/i18n': { useI18n: () => (key, params) => params ? `${key}(${params.name})` : key },
  })
  const RouterLink = { props: ['to'], render() { return h('a', { to: this.to }, this.$slots.default()) } }
  const open = feature => mount(t, FeatureDisabled(feature), app => { app.component('RouterLink', RouterLink) })
  assert.match(open('qqRecommend').textContent, /performance_disabled_name\(performance_feature_qqRecommend\)/)
  assert.match(open().textContent, /performance_disabled_title/)
  assert.equal(open('download').find(node => node.type == 'a').props.to, '/setting?name=SettingPerformance')
})
