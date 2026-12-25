const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const loadTsModule = require('../scripts/test-utils/load-ts-module')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const { loadCoverImage } = require('../scripts/test-utils/cover-image')
const { mountNodes } = require('../scripts/test-utils/mount-nodes')
const { songTag } = require('../scripts/test-utils/song-list-components')

const { h, reactive, ref } = vue
const renderer = path.resolve(__dirname, '../src/renderer')
const lists = path.join(renderer, 'views/List')
const vueTools = { ...vue, markRawList: list => list }
// With the values that go into a text, as `key {"name":"value"}`.
const translate = (key, values) => values ? `${key} ${JSON.stringify(values)}` : key
const useI18n = () => translate
const settle = async() => { for (let i = 0; i < 20; i++) await Promise.resolve() }

const load = (file, mocks = {}) => loadVueSfc(path.resolve(renderer, file), {
  // Without a browser there is nothing to animate, and no element that reports what is typed.
  vue: {
    ...vue,
    Transition: (_, { slots }) => slots.default(),
    vModelText: { created(el, _, vnode) { el.update = vnode.props['onUpdate:modelValue'] } },
  },
  '@common/utils/vueTools': vueTools,
  '@common/utils/electron': { clipboardReadText: () => '', openUrl() {} },
  '@renderer/plugins/i18n': { useI18n },
  '@root/lang': { useI18n },
  ...mocks,
}).default

const songItemMetrics = { songItemHeight: ref(50), songArtworkSize: ref(36) }
const SongTags = load(path.join(lists, 'components/SongTags.vue'), {
  '@renderer/components/material/songTag': songTag,
})
const SongItem = load(path.join(lists, 'components/SongItem.vue'), { './SongTags.vue': { __esModule: true, default: SongTags }, './songItemMetrics': songItemMetrics })
const songComponents = {
  '../../components/SongItem.vue': { __esModule: true, default: SongItem },
  '../../components/SongTags.vue': { __esModule: true, default: SongTags },
  '../../components/songItemMetrics': songItemMetrics,
}
const listName = loadTsModule(path.join(lists, 'MyList/listName.ts'), {
  '@common/utils/vueTools': vueTools,
  '@common/constants': { LIST_IDS: { LOVE: 'love', DEFAULT: 'default' } },
  '@renderer/plugins/i18n': { useI18n },
})
const listManage = { retainMusicList: () => () => {} }

const song = (id, more = {}) => ({ id, name: `Song ${id}`, singer: 'Kite', source: id.split('_')[0], interval: '04:26', ...more, meta: { albumName: 'Album', _qualitys: {}, ...more.meta } })

const globalComponents = {
  BaseInput: load('components/base/Input.vue'),
  BaseCheckbox: load('components/base/Checkbox.vue'),
  BaseTab: load('components/base/Tab.vue'),
  BaseVirtualizedList: {
    props: ['list', 'keyName'],
    setup: (props, { slots }) => () => h('div', props.list.map((item, index) => h('div', { key: item[props.keyName] }, slots.default({ item, index })))),
  },
  CommonCoverImage: loadCoverImage(),
  CommonEmptyState: load('components/common/EmptyState.vue'),
  CommonTrackArtwork: { render: () => h('img') },
  MaterialMusicTitleCell: load('components/material/MusicTitleCell.vue'),
  SvgIcon: { props: ['name'], render() { return h('i', { name: this.name }) } },
}

/**
 * Mounts a dialog whose props can change. The dialog around it shows its title, what is in it and its
 * footer as long as it is open; `left()` tells that it has faded out.
 */
const mount = (t, component, props, { events = [], components = {} } = {}) => {
  const state = reactive({ ...props })
  const calls = []
  let left = () => {}
  const Modal = {
    props: ['show', 'title'],
    emits: ['close', 'after-enter', 'after-leave'],
    setup(props, { emit, slots }) {
      left = () => { emit('after-leave') }
      return () => props.show
        ? h('section', [h('h2', props.title), h('button', { 'aria-label': 'close', onClick: () => { emit('close') } }), slots.default(), h('footer', slots.footer?.())])
        : null
    },
  }
  const listeners = Object.fromEntries(events.map(name => [`on${name[0].toUpperCase()}${name.slice(1)}`, (...args) => {
    calls.push([name, ...args])
    if (name.startsWith('update:')) state[name.slice(7)] = args[0]
  }]))
  const { root, unmount } = mountNodes({ render: () => h(component, { ...state, ...listeners }) }, {}, app => {
    app.config.globalProperties.$t = translate
    for (const [name, item] of Object.entries({ ...globalComponents, MaterialModal: Modal, ...components })) app.component(name, item)
  })
  t.after(unmount)
  const find = match => root.find(match)
  const button = label => find(node => node.type == 'button' && (node.label ?? node.textContent.trim()) == label)
  const input = id => find(node => node.type == 'input' && node.props.id == id)
  return {
    root,
    state,
    calls,
    find,
    button,
    input,
    left: () => { left() },
    title: () => find(node => node.type == 'h2')?.textContent,
    footer: () => find(node => node.type == 'footer').textContent,
    message: () => find(node => node.props.role == 'status' && node.hasClass('empty'))?.textContent,
    async click(label) { button(label).fire('click'); await settle() },
    async type(id, text) { const node = input(id); node.value = text; node.fire('input'); await settle() },
    async choose(id, checked = true) { const node = input(id); node.checked = checked; node.fire('input'); await settle() },
  }
}

test.beforeEach(() => { global.window = { i18n: { t: translate } } })
test.after(() => { delete global.window })

test('a song goes to a place that has been typed', async t => {
  const dialog = mount(t, load(path.join(lists, 'MusicList/components/MusicSortModal.vue')), { show: true, musicInfo: song('kw_1'), selectedNum: 0 }, { events: ['update:show', 'confirm'] })
  assert.match(dialog.root.textContent, /music_sort__title \{"name":"Song kw_1"\}/)
  const confirm = () => dialog.button('btn_confirm').props.disabled
  assert.equal(confirm(), true)
  for (const [text, disabled] of [['0', true], ['-3', true], ['12', false], ['', true], ['3', false]]) {
    await dialog.type('music_sort_num', text)
    assert.equal(confirm(), disabled, text)
  }
  await dialog.click('btn_confirm')
  assert.deepEqual(dialog.calls, [['update:show', false], ['confirm', 3]])

  Object.assign(dialog.state, { show: true, selectedNum: 5 })
  await settle()
  assert.match(dialog.root.textContent, /music_sort__title_multiple \{"num":5\}/)
  assert.deepEqual([dialog.input('music_sort_num').props.value, confirm()], ['', true], 'the number of the last time is gone')
  await dialog.click('btn_cancel')
  assert.equal(dialog.calls.length, 3, 'nothing is moved')
})

const mountListSort = (t, listInfo) => {
  const sorted = []
  global.window.lx = { worker: { main: { sortListMusicInfo: async(list, type, field) => { sorted.push([type, field]); return [...list].reverse() } } } }
  global.window.i18n.locale = 'zh-cn'
  const dialog = mount(t, load(path.join(lists, 'MyList/components/ListSortModal.vue'), {
    '@renderer/store/list/listManage/state': listManage,
    '@renderer/store/list/action': {
      getListMusics: async() => [song('kw_1'), song('kw_2')],
      updateListMusicsPosition: async info => { sorted.push(info) },
    },
    '../listName': listName,
  }), { visible: true, listInfo }, { events: ['update:visible'] })
  return { ...dialog, sorted }
}

test('a playlist is sorted once it is clear by what and in which order', async t => {
  const { sorted, ...dialog } = mountListSort(t, { id: 'user_1', name: 'Rain' })
  assert.equal(dialog.title(), 'list_sort_modal__title {"name":"Rain"}')
  const confirm = () => dialog.button('btn_confirm').props.disabled
  assert.equal(confirm(), true)
  await dialog.choose('list_sort_modal_type_down')
  assert.equal(confirm(), true, 'by what?')
  await dialog.choose('list_sort_modal_field_album')
  assert.equal(confirm(), false)
  await dialog.click('btn_confirm')
  assert.deepEqual(sorted, [['down', 'albumName'], { listId: 'user_1', position: 0, ids: ['kw_2', 'kw_1'] }])
  assert.equal(dialog.state.visible, false)

  dialog.left()
  dialog.state.visible = true
  await settle()
  assert.equal(confirm(), true, 'the choice of the last time is gone')
  await dialog.choose('list_sort_modal_type_random')
  assert.deepEqual([confirm(), dialog.input('list_sort_modal_field_name').props.disabled], [false, true], 'a random order goes by nothing')
})

test('the lists of the app are called what the sidebar calls them', async t => {
  for (const [listInfo, name] of [
    [{ id: 'love', name: 'list__name_love' }, 'sidebar_favorites'],
    [{ id: 'default', name: 'list__name_default' }, 'list__name_default'],
    [{ id: 'user_1', name: 'list__name_love' }, 'list__name_love'],
  ]) assert.equal(mountListSort(t, listInfo).title(), `list_sort_modal__title ${JSON.stringify({ name })}`)
})

const mountToggle = async(t, { search = async() => [], musicInfo = song('kg_own', { name: 'Lotus' }) } = {}) => {
  const isPlay = ref(false)
  const playMusicInfo = reactive({ musicInfo: song('kw_playing') })
  const player = []
  const searches = []
  const dialog = mount(t, load(path.join(lists, 'MusicList/components/MusicToggleModal.vue'), {
    '@common/constants': { LIST_IDS: { PLAY_LATER: 'later' } },
    '@common/utils/electron': { openUrl: url => { player.push(['open', url]) } },
    '@renderer/core/player': { playTempPlayListItem: index => { player.push(['play', index]) }, togglePlay: () => { player.push(['toggle']) } },
    '@renderer/store': { getSourceI18nPrefix: () => 'source_' },
    '@renderer/store/player/action': { addTempPlayList: ([{ listId, musicInfo, isTop }]) => { player.push([listId, musicInfo.id, isTop]) } },
    '@renderer/store/player/state': { isPlay, playMusicInfo },
    '@renderer/utils': { toNewMusicInfo: info => info, toOldMusicInfo: info => info },
    '@renderer/utils/musicSdk': {
      __esModule: true,
      default: {
        searchMusic: async info => { searches.push(info); return search(searches.length) },
        tx: { getMusicDetailPageUrl: info => `https://example.com/${info.id}` },
      },
    },
    ...songComponents,
  }), { show: false, musicInfo }, { events: ['update:show', 'toggle'] })
  dialog.state.show = true
  await settle()
  const tab = name => dialog.find(node => node.props.role == 'tab' && node.textContent.trim() == `source_${name}`)
  const row = id => dialog.find(node => node.hasClass('row') && node.find(item => item.props.id == `music_toggle_${id}`))
  return {
    ...dialog,
    isPlay,
    playMusicInfo,
    player,
    searches,
    tab,
    row,
    tabs: () => dialog.root.findAll(node => node.props.role == 'tab').map(node => [node.textContent.trim(), node.props['aria-selected']]),
    preview: id => row(id).findAll(node => node.type == 'button')[0],
    detail: id => row(id).findAll(node => node.type == 'button')[1],
    pick: async id => dialog.choose(`music_toggle_${id}`),
    canConfirm: () => !dialog.button('music_toggle_confirm').props.disabled,
  }
}
const found = () => [
  { source: 'kw', list: [] },
  { source: 'kg', list: [song('kg_own', { name: 'Lotus' }), song('kg_2')] },
  { source: 'tx', list: [song('tx_1', { interval: '05:12', meta: { _qualitys: { flac: {} } } }), song('tx_2')] },
]

test('a song is replaced by the one that was chosen, on another platform first', async t => {
  const dialog = await mountToggle(t, { search: async() => found() })
  assert.deepEqual(dialog.searches, [{ name: 'Lotus', singer: 'Kite', source: '', albumName: 'Album', interval: '04:26' }])
  assert.deepEqual(dialog.tabs(), [['source_kw', false], ['source_kg', false], ['source_tx', true]], 'who opens this wants away from where the song is')
  assert.match(dialog.footer(), /music_toggle__from.*Lotus.*kg.*Kite · Album.*04:26.*music_toggle__to.*music_toggle__choose/)
  assert.equal(dialog.canConfirm(), false)

  await dialog.pick('tx_1')
  assert.deepEqual(dialog.player, [], 'to choose is not to play')
  assert.equal(dialog.row('tx_1').hasClass('chosen'), true)
  assert.match(dialog.footer(), /music_toggle__to.*Song tx_1.*tx.*tag__lossless.*05:12/, 'with its own length')
  await dialog.click('music_toggle_confirm')
  assert.deepEqual(dialog.calls.map(([name, info]) => [name, info.id]), [['toggle', 'tx_1']])
})

test('the platform of a song in the replacing dialog stands in its tab, in the short form in its tag', async t => {
  const dialog = await mountToggle(t, { search: async() => found() })
  const badges = node => node.findAll(item => item.hasClass('badge')).map(item => item.textContent)
  assert.equal(badges(dialog.row('tx_1')).includes('tx'), false, 'all songs below a tab are of one platform')
  assert.equal(badges(dialog.find(node => node.type == 'footer'))[0], 'kg')
})

test('the song itself cannot replace itself, and a platform without it says so', async t => {
  const dialog = await mountToggle(t, { search: async() => found() })
  dialog.tab('kg').fire('click')
  await settle()
  assert.deepEqual([dialog.input('music_toggle_kg_own').props.disabled, dialog.input('music_toggle_kg_2').props.disabled], [true, false])
  dialog.preview('kg_own').fire('click')
  await settle()
  assert.deepEqual([dialog.player[0], dialog.canConfirm()], [['later', 'kg_own', true], false], 'one can listen to it')

  dialog.tab('kw').fire('click')
  await settle()
  assert.equal(dialog.message(), 'music_toggle__empty')
})

test('listening to a song chooses it, and a second click pauses it', async t => {
  const dialog = await mountToggle(t, { search: async() => found() })
  dialog.preview('tx_2').fire('click')
  await settle()
  assert.deepEqual([dialog.player, dialog.canConfirm()], [[['later', 'tx_2', true], ['play', 0]], true])

  dialog.playMusicInfo.musicInfo = song('tx_2')
  dialog.isPlay.value = true
  await settle()
  assert.deepEqual([dialog.preview('tx_1').label, dialog.preview('tx_2').label], ['music_toggle__preview', 'player__pause'])
  dialog.preview('tx_2').fire('click')
  dialog.isPlay.value = false
  await settle()
  assert.equal(dialog.preview('tx_2').label, 'music_toggle__preview')
  dialog.preview('tx_2').fire('click')
  assert.deepEqual(dialog.player.slice(2), [['toggle'], ['toggle']])

  dialog.detail('tx_1').fire('click')
  assert.deepEqual(dialog.player.at(-1), ['open', 'https://example.com/tx_1'])

  // With an empty player the song that is added starts by itself.
  dialog.playMusicInfo.musicInfo = null
  dialog.player.length = 0
  dialog.preview('tx_1').fire('click')
  assert.deepEqual(dialog.player, [['later', 'tx_1', true]])
})

test('a search that failed can be repeated, and only the last one counts', async t => {
  const answers = []
  const dialog = await mountToggle(t, { search: () => new Promise((resolve, reject) => { answers.push({ resolve, reject }) }) })
  assert.equal(dialog.message(), 'music_toggle__searching')
  answers[0].resolve([])
  await settle()
  assert.equal(dialog.message(), 'list__load_failedretry', 'no platform has answered')
  await dialog.click('retry')
  assert.equal(dialog.message(), 'music_toggle__searching')
  answers[1].reject(new Error('offline'))
  await settle()
  assert.equal(dialog.message(), 'list__load_failedretry')

  await dialog.click('retry')
  dialog.state.show = false
  await settle()
  dialog.left()
  dialog.state.show = true
  await settle()
  answers[2].resolve(found())
  await settle()
  assert.equal(dialog.message(), 'music_toggle__searching', 'that was for the last time')
  answers[3].resolve(found())
  await settle()
  await dialog.pick('tx_1')

  // The songs go when the dialog has faded out, and so does the choice.
  dialog.state.show = false
  await settle()
  dialog.left()
  dialog.state.show = true
  await settle()
  assert.deepEqual([dialog.tabs(), dialog.canConfirm()], [[], false])
})

const mountDuplicates = async(t, filter) => {
  const calls = []
  global.window.lx = { worker: { main: { filterDuplicateMusic: () => filter(calls.length) } } }
  const dialog = mount(t, load(path.join(lists, 'MyList/components/DuplicateMusicModal.vue'), {
    '@renderer/store/list/listManage/state': listManage,
    '@renderer/core/player': { playList: (...args) => { calls.push(['play', ...args]) } },
    '@renderer/store/list/action': { getListMusics: async() => [], removeListMusics: async info => { calls.push(['remove', info]) } },
    '../listName': listName,
    ...songComponents,
  }), { visible: false, listInfo: { id: 'love', name: 'list__name_love' } }, { events: ['update:visible'] })
  dialog.state.visible = true
  await settle()
  return { ...dialog, actions: calls }
}
const duplicate = (index, id) => ({ id, index, musicInfo: song(id, { name: 'Lotus' }) })

test('songs of the same name are listed with their place, to play or to remove', async t => {
  const left = [duplicate(3, 'kw_1'), duplicate(40, 'tx_1')]
  const dialog = await mountDuplicates(t, async() => [...left])
  assert.match(dialog.root.textContent, /list_duplicate_modal__tip \{"name":"sidebar_favorites","count":2\}/)
  const rows = dialog.root.findAll(node => node.hasClass('num')).map(node => [node.textContent, node.parent.findAll(item => item.hasClass('badge')).map(item => item.textContent)[0]])
  assert.deepEqual(rows, [['4', 'kw'], ['41', 'tx']])

  const buttons = label => dialog.root.findAll(node => node.type == 'button' && node.label == label)
  buttons('list__play')[1].fire('click')
  assert.deepEqual(dialog.actions, [['play', 'love', 40]])
  left.length = 0 // a song that is the only one of its name is no duplicate any more
  buttons('list__remove')[0].fire('click')
  await settle()
  assert.deepEqual(dialog.actions[1], ['remove', { listId: 'love', ids: ['kw_1'] }])
  assert.equal(dialog.message(), 'list_duplicate_modal__empty {"name":"sidebar_favorites"}')
})

test('until the duplicates are known the dialog does not say that there are none', async t => {
  const answers = []
  const dialog = await mountDuplicates(t, () => new Promise(resolve => { answers.push(resolve) }))
  assert.match(dialog.message(), /^list_duplicate_modal__loading/)
  dialog.state.visible = false
  await settle()
  dialog.left()
  dialog.state.visible = true
  await settle()
  answers[0]([duplicate(1, 'kw_1')])
  await settle()
  assert.match(dialog.message(), /^list_duplicate_modal__loading/, 'that was for the last time')
  answers[1]([])
  await settle()
  assert.match(dialog.message(), /^list_duplicate_modal__empty/)
})

test('an imported playlist says when it was updated, and when that failed', async t => {
  const list = id => ({ id, name: `List ${id}`, source: 'tx', sourceListId: id })
  const fetchingListStatus = reactive({})
  const listUpdateTimes = reactive({ b: '12-20 21:14' })
  let settings = { a: { isAutoUpdate: false } }
  const changes = []
  let fail = null
  const dialog = mount(t, load(path.join(lists, 'MyList/components/ListUpdateModal.vue'), {
    '@renderer/store/list/state': { userLists: reactive([list('a'), list('b'), { id: 'own', name: 'Own' }]), fetchingListStatus, listUpdateTimes },
    '@renderer/store/list/syncSourceList': { __esModule: true, default: () => new Promise((resolve, reject) => { fail = reject }) },
    '@renderer/utils/musicSdk': { __esModule: true, default: { tx: { songList: {} } } },
    '@renderer/utils/data': {
      getListUpdateInfo: async() => settings,
      setListAutoUpdate: async(id, isAutoUpdate) => { changes.push([id, isAutoUpdate]); settings = { ...settings, [id]: { isAutoUpdate } } },
    },
  }), { visible: true }, { events: ['update:visible'] })
  await settle()
  const states = () => dialog.root.findAll(node => node.type == 'p' && node.props.role == 'status').map(node => node.textContent)
  const update = () => dialog.root.findAll(node => node.type == 'button' && node.label == 'list_update_modal__update')
  assert.deepEqual(states(), ['list_update_modal__never', 'list_update_modal__updated {"time":"12-20 21:14"}'])

  update()[0].fire('click')
  fetchingListStatus.a = true
  await settle()
  assert.deepEqual([states()[0], update()[0].props.disabled, update()[1].props.disabled], ['list_update_modal__updating', true, undefined])
  fail(new Error('offline'))
  fetchingListStatus.a = false
  await settle()
  assert.equal(states()[0], 'list_update_modal__failed')

  await dialog.choose('list_auto_update_a')
  assert.deepEqual(changes, [['a', true]])
  dialog.state.visible = false
  await settle()
  dialog.state.visible = true
  await settle()
  assert.equal(states()[0], 'list_update_modal__never', 'the failure of the last time is over')
  const box = dialog.input('list_auto_update_a').parent.find(node => node.props.role == 'checkbox')
  assert.equal(box.props['aria-checked'], true, 'what was set the last time is shown')
})

test('a profile that could not be saved stays open and says why', async t => {
  const dialog = mount(t, load(path.join(lists, 'MusicList/components/ListProfileEditModal.vue'), {
    '@renderer/utils/ipc': { showSelectDialog: async() => ({ canceled: false, filePaths: ['/night.png'] }) },
    '@renderer/utils/errorMessage': { getErrorMessage: error => error.message },
    '../utils': { buildCoverUrl: url => url && `file://${url}` },
  }), { visible: false, listInfo: { id: 'user_1', name: 'Rain' }, profile: { description: '', coverUrl: '' }, cover: 'first-song.jpg' }, { events: ['update:visible', 'submit'] })
  dialog.state.visible = true
  await settle()
  const save = () => dialog.button('btn_save').props.disabled
  const cover = () => dialog.find(node => node.type == 'img')?.props.src
  assert.equal(cover(), 'first-song.jpg', 'what the list shows without a picture of its own')
  dialog.find(node => node.type == 'img').fire('error')
  await settle()
  assert.equal(cover(), undefined, 'and this one can not be loaded')
  await dialog.type('list_profile_name', '  ')
  assert.equal(save(), true)
  await dialog.type('list_profile_name', ' Rain at night ')
  await dialog.click('btn_save')
  const [, first] = dialog.calls.at(-1)
  assert.deepEqual([first.name, first.profile], ['Rain at night', { description: '', coverUrl: '' }], 'spaces between words stay')
  assert.equal(save(), true, 'once is enough')
  await dialog.click('close')
  assert.equal(dialog.state.visible, true, 'it is still being saved')

  first.reject(new Error('disk full'))
  await settle()
  assert.match(dialog.footer(), /list_profile__save_failed \{"message":"disk full"\}/)
  assert.deepEqual([dialog.state.visible, save()], [true, false])
  await dialog.click('list_profile__select_cover')
  assert.equal(cover(), 'file:///night.png')
  await dialog.click('btn_save')
  assert.doesNotMatch(dialog.footer(), /save_failed/)
  assert.equal(dialog.calls.at(-1)[1].profile.coverUrl, '/night.png')
  dialog.calls.at(-1)[1].resolve()
  await settle()
  assert.equal(dialog.state.visible, false)
})

const mountSearch = async(t, songs, debounce = fn => fn) => {
  const scroll = { top: 0, to: [] }
  const answers = []
  global.window.key_event = { on() {}, off() {} }
  global.window.lx = { worker: { main: { searchListMusic: (list, text) => new Promise(resolve => { answers.push(() => { resolve(list.filter(item => item.name.includes(text))) }) }) } } }
  const dialog = mount(t, load(path.join(lists, 'MusicList/components/SearchList.vue'), { '@common/utils': { debounce }, ...songComponents }), { list: songs, visible: false }, {
    events: ['action'],
    components: {
      BaseVirtualizedList: {
        props: ['list', 'keyName'],
        setup: (props, { slots, expose }) => {
          expose({ getScrollTop: () => scroll.top, getClientHeight: () => 100, scrollTo: top => { scroll.top = top; scroll.to.push(top) } })
          return () => h('div', props.list.map((item, index) => h('div', { key: item[props.keyName] }, slots.default({ item, index }))))
        },
      },
    },
  })
  dialog.state.visible = true
  await settle()
  const input = dialog.find(node => node.type == 'input')
  const rows = () => dialog.root.findAll(node => node.hasClass('row'))
  return {
    ...dialog,
    scroll,
    answers,
    field: input,
    rows,
    selected: () => rows().findIndex(node => node.hasClass('select')),
    async key(key, more = {}) { input.fire('keydown', { key, ctrlKey: false, metaKey: false, ...more }); await settle() },
    async search(text, isAnswered = true) {
      input.update(text)
      input.fire('input')
      await settle()
      if (!isAnswered) return
      answers.at(-1)?.()
      await settle()
    },
  }
}
const sameName = () => Array.from({ length: 5 }, (_, i) => song(`kw_${i}`, { name: i ? `Night ${i}` : 'Morning' }))

test('the search in a list starts with its best match, and Enter goes there', async t => {
  const dialog = await mountSearch(t, sameName())
  assert.equal(dialog.field.props.placeholder, 'list_profile__filter_placeholder')
  assert.deepEqual([dialog.rows().length, dialog.message()], [0, undefined], 'nothing is searched for yet')
  await dialog.key('Enter')
  assert.deepEqual(dialog.calls, [])

  await dialog.search('Night')
  assert.deepEqual([dialog.rows().length, dialog.selected()], [4, 0])
  assert.match(dialog.rows()[0].textContent, /Night 1.*kw.*Kite · Album/)
  await dialog.key('Enter')
  await dialog.key('Enter', { ctrlKey: true })
  assert.deepEqual(dialog.calls.map(([, { data }]) => data), [{ index: 1, isPlay: false }, { index: 1, isPlay: true }])

  await dialog.search('Evening')
  assert.deepEqual([dialog.rows().length, dialog.message()], [0, 'list_profile__filter_empty'])
  await dialog.key('Escape')
  assert.deepEqual([dialog.message(), dialog.calls.length], [undefined, 2], 'the first Escape only empties the field')
  await dialog.key('Escape')
  assert.deepEqual(dialog.calls.at(-1), ['action', { action: 'hide', data: undefined }])
})

test('the keys an input method needs for a word stay in the search, and Enter held down counts once', async t => {
  const dialog = await mountSearch(t, sameName())
  await dialog.search('Night')
  for (const key of ['Enter', 'ArrowDown', 'Escape']) await dialog.key(key, { isComposing: true })
  await dialog.key('Enter', { repeat: true })
  await dialog.key('ArrowDown', { ctrlKey: true })
  assert.deepEqual([dialog.calls, dialog.selected(), dialog.rows().length], [[], 0, 4])
})

test('Enter does not wait for the pause after which the search starts', async t => {
  const dialog = await mountSearch(t, sameName(), () => () => {})
  await dialog.search('Morning', false)
  assert.deepEqual([dialog.answers.length, dialog.rows().length], [0, 0])
  await dialog.key('Enter')
  assert.deepEqual(dialog.calls, [], 'the songs are still being searched')
  dialog.answers.at(-1)()
  await settle()
  assert.deepEqual(dialog.calls.map(([, { data }]) => data), [{ index: 0, isPlay: false }])

  await dialog.search('Night 1', false)
  await dialog.key('Enter')
  await dialog.search('Night 12', false)
  dialog.answers.at(-1)()
  await settle()
  assert.equal(dialog.calls.length, 1, 'an answer to what is no longer there leads nowhere')
})

test('the arrow keys go round the matches and keep them in sight', async t => {
  const dialog = await mountSearch(t, sameName())
  await dialog.search('Night')
  const visited = []
  for (const key of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowUp']) {
    await dialog.key(key)
    visited.push(dialog.selected())
  }
  assert.deepEqual(visited, [1, 2, 3, 0, 3, 2])
  assert.deepEqual(dialog.scroll.to, [50, 100, 0, 100], 'two rows of 50 are in sight')
})

test('only a mouse that moves selects a match', async t => {
  const dialog = await mountSearch(t, sameName())
  await dialog.search('Night')
  dialog.rows()[2].fire('mousemove', { movementX: 0, movementY: 0 })
  await settle()
  assert.equal(dialog.selected(), 0, 'the list has appeared below it')
  dialog.rows()[2].fire('mousemove', { movementX: 1, movementY: 0 })
  await settle()
  assert.equal(dialog.selected(), 2)
})

test('an answer that is late does not replace the matches', async t => {
  const dialog = await mountSearch(t, sameName())
  await dialog.search('Morning', false)
  await dialog.search('Night')
  dialog.answers[0]()
  await settle()
  assert.equal(dialog.rows().length, 4)
})
