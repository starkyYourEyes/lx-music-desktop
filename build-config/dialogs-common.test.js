const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const loadTsModule = require('../scripts/test-utils/load-ts-module')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const { loadCoverImage } = require('../scripts/test-utils/cover-image')
const { mountNodes } = require('../scripts/test-utils/mount-nodes')

const { h, nextTick, reactive, ref } = vue
const src = path.resolve(__dirname, '../src')
const loadModule = (file, mocks) => loadTsModule(path.join(src, file), mocks)
const loadComponent = (file, mocks) => loadVueSfc(path.join(src, 'renderer', file), { vue, '@common/utils/vueTools': vue, ...mocks }).default

const quality = loadModule('common/utils/quality.ts')
const qualityName = loadModule('renderer/components/common/qualityName.ts')
const listGroup = loadModule('common/listGroup.ts')
const SYNC_CODE = { authFailed: 'Auth failed', msgBlockedIp: 'Blocked IP' }

const isType = type => node => node.type == type
const settle = async(times = 6) => { for (let i = 0; i < times; i++) await nextTick() }
const translate = (key, values) => values ? `${key} ${Object.values(values).join(' ')}` : key

/** The real dialog frame. Nothing is animated here, so what a dialog contained is still there after it closed. */
const createFrame = () => {
  const escapeKey = loadModule('renderer/utils/escapeKey.ts')
  const Modal = loadComponent('components/material/Modal.vue', {
    vue: { ...vue, Transition: (_, { slots }) => slots.default() },
    '@common/utils/common': { getRandom: () => 0 },
    '@renderer/store/setting': { appSetting: { 'common.randomAnimate': false } },
    '@renderer/utils/escapeKey': escapeKey,
  })
  return { Modal, escape: () => escapeKey.handleEscape({ tagName: 'DIV' }) }
}

const Input = loadComponent('components/base/Input.vue', { '@common/utils/electron': { clipboardReadText: () => '' } })
const Checkbox = loadComponent('components/base/Checkbox.vue')
const CoverImage = loadCoverImage()
const EmptyState = loadComponent('components/common/EmptyState.vue')
const QualityList = loadComponent('components/common/QualityList.vue')

/** Mounts a component with what the app registers for all of them. Its props can be changed through the result. */
const show = (t, component, initial = {}, { Modal = createFrame().Modal, components = {} } = {}) => {
  const props = reactive(initial)
  const events = []
  const listeners = Object.fromEntries(Object.values(component.emits ?? []).filter(name => typeof name == 'string').map(name => [
    `on${name[0].toUpperCase()}${name.slice(1)}`,
    value => {
      events.push([name, value])
      if (name.startsWith('update:')) props[name.slice(7)] = value
    },
  ]))
  const { root, unmount } = mountNodes({ render: () => h(component, { ...props, ...listeners }) }, {}, app => {
    app.config.globalProperties.$t = translate
    const all = { MaterialModal: Modal, SvgIcon: { props: ['name'], render() { return h('i', { name: this.name }) } }, BaseInput: Input, BaseCheckbox: Checkbox, CommonCoverImage: CoverImage, CommonEmptyState: EmptyState, CommonQualityList: QualityList, ...components }
    for (const [name, value] of Object.entries(all)) app.component(name, value)
  })
  t.after(unmount)
  Object.assign(Object.getPrototypeOf(root), {
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null },
    removeChild(node) { this.children.splice(this.children.indexOf(node), 1) },
    scrollIntoView() { this.isInView = true },
  })
  const buttons = () => root.findAll(isType('button'))
  return {
    root,
    props,
    events,
    buttons,
    button: text => buttons().find(node => [node.textContent.trim(), node.label].includes(text)),
    title: () => root.find(isType('h2'))?.textContent,
    footer: () => root.find(isType('footer')),
    has: text => root.textContent.includes(text),
    open: async() => {
      props.show = true
      await settle()
    },
  }
}

test.beforeEach(() => { global.document = { activeElement: null } })
test.after(() => { delete global.document })

const createLists = ({ failWith = null, wait = null, existing = {} } = {}) => {
  const userLists = reactive([
    { id: 'imported', name: 'Imported', source: 'wy' },
    { id: 'platform:netease:me:created:1', name: 'Account list' },
    { id: 'mine', name: 'Mine' },
  ])
  const calls = []
  const answers = []
  const put = name => async(...args) => {
    calls.push([name, ...args])
    await wait
    if (failWith) throw new Error(failWith)
  }
  const dialog = message => { calls.push(['dialog', message]) }
  dialog.confirm = async message => {
    calls.push(['confirm', message])
    return answers.shift() ?? false
  }
  const ListPicker = loadComponent('components/common/ListPicker.vue', {
    '@common/listGroup': listGroup,
    '@renderer/store/list/state': { userLists, defaultList: { id: 'default', name: 'default_list' }, loveList: { id: 'love', name: 'love_list' } },
    '@renderer/store/list/action': {
      addListMusics: put('add'),
      moveListMusics: put('move'),
      getMusicExistListIds: async id => existing[id] ?? [],
      createUserList: async({ name }) => {
        userLists.push({ id: name, name })
        return name
      },
    },
    '@renderer/store/list/group': { getUserListGroup: list => listGroup.resolveUserListGroup(list) },
    '@renderer/plugins/i18n': { useI18n: () => translate },
    '@renderer/plugins/Dialog': { dialog },
    '@renderer/utils/compositions/useHotKeyName': { formatHotKeyName: () => 'Ctrl' },
    '@renderer/utils/coverThumbnail': loadModule('renderer/utils/coverThumbnail.ts'),
    '@renderer/utils/data': { getListUpdateInfo: async() => ({ imported: { profile: { coverUrl: 'https://p1.music.126.net/a==/1.jpg' } } }) },
    '@renderer/views/List/MyList/useListCovers': { useListCovers: () => ({ version: ref(0), preload: async() => {}, get: id => id == 'love' ? '/covers/1.jpg' : '' }) },
    '@renderer/views/List/MusicList/utils': { buildCoverUrl: url => url && (url.startsWith('/') ? `file://${url}` : url) },
  })
  return { ListPicker, userLists, calls, answers }
}

const song = (id, more) => ({ id, name: `Song ${id}`, singer: 'Singer', source: 'kw', ...more })
const pickerProps = more => ({ songs: [song('1')], excludeListId: [], fromListId: null, isMove: false, ...more })
const rows = view => view.root.find(isType('ul')).findAll(isType('button'))
const names = view => rows(view).map(row => row.find(node => node.hasClass('name')).textContent)
const isAdded = row => row.props['aria-disabled']
const click = async(row, keys = {}) => {
  row.fire('click', { ctrlKey: false, metaKey: false, ...keys })
  await settle()
}

test('the playlists to choose from are those of the sidebar, without the ones that can not take the song', async t => {
  const { ListPicker, userLists } = createLists({ existing: { 1: ['mine'] } })
  const view = show(t, ListPicker, pickerProps({ excludeListId: ['love'] }))
  await settle()
  assert.deepEqual(names(view), ['default_list', 'Mine', 'Imported'])
  assert.deepEqual(rows(view).map(isAdded), [false, true, false])
  assert.equal(rows(view)[1].textContent.includes('list_add__added'), true)
  assert.equal(view.has('Song 1 - Singer'), true)
  assert.equal(view.has('list_add__hint Ctrl'), true)

  userLists.push({ id: 'later', name: 'From another device' })
  await settle()
  assert.deepEqual(names(view), ['default_list', 'Mine', 'From another device', 'Imported'], 'they change while the dialog is open')

  view.props.excludeListId = []
  await settle()
  const pictures = () => rows(view).map(row => row.find(isType('img'))?.props.src ?? row.find(isType('i')).props.name)
  assert.deepEqual(pictures(), ['ui-disc', 'file:///covers/1.jpg', 'ui-disc', 'ui-disc', 'https://p1.music.126.net/a==/1.jpg?param=150y150'])
  for (const picture of view.root.findAll(isType('img'))) picture.fire('error')
  await settle()
  assert.deepEqual(pictures(), ['ui-disc', 'ui-heart', 'ui-disc', 'ui-disc', 'ui-disc'], 'covers that can not be loaded')
})

test('a click puts the song into the playlist, and with Ctrl or Command further ones can follow', async t => {
  const { ListPicker, calls } = createLists()
  const view = show(t, ListPicker, pickerProps())
  await settle()
  for (const [index, keys] of [[0, { ctrlKey: true }], [1, { metaKey: true }]]) await click(rows(view)[index], keys)
  assert.deepEqual(view.events, [])
  assert.deepEqual(rows(view).map(isAdded), [true, true, false, false])

  await click(rows(view)[1])
  assert.equal(calls.length, 2, 'it is in there already')
  await click(rows(view)[2])
  assert.deepEqual(calls.map(([name, listId, songs]) => [name, listId, songs.map(({ id }) => id)]), [['add', 'default', ['1']], ['add', 'love', ['1']], ['add', 'mine', ['1']]])
  assert.equal(view.events.length, 1)
})

test('moving takes the songs out of one playlist and is done at once', async t => {
  const { ListPicker, calls } = createLists()
  const view = show(t, ListPicker, pickerProps({ songs: [song('1'), song('2')], fromListId: 'mine', excludeListId: ['mine'], isMove: true }))
  await settle()
  assert.equal(view.has('list_add__songs 2'), true)
  assert.equal(view.has('list_add__hint'), false)
  await click(rows(view)[1], { ctrlKey: true })
  assert.deepEqual(calls.map(call => call.slice(0, 3)), [['move', 'mine', 'love']])
  assert.equal(view.events.length, 1)
})

test('while songs are on their way nothing else can be chosen, and a failure is told', async t => {
  let arrive
  const { ListPicker, calls } = createLists({ wait: new Promise(resolve => { arrive = resolve }), failWith: 'offline' })
  const view = show(t, ListPicker, pickerProps())
  await settle()
  await click(rows(view)[0])
  assert.equal(rows(view)[0].findAll(isType('i')).at(-1).hasClass('turning'), true)
  await click(rows(view)[1])
  assert.equal(calls.length, 1)

  arrive()
  await settle()
  assert.deepEqual(calls.at(-1), ['dialog', 'list__add_failed offline'])
  assert.equal(rows(view)[0].find(node => node.hasClass('turning')), null)
  assert.deepEqual([view.events, isAdded(rows(view)[0])], [[], false])

  view.props.isMove = true
  await settle()
  await click(rows(view)[0])
  assert.deepEqual(calls.at(-1), ['dialog', 'list__move_failed offline'])
})

test('a new playlist is named in place and then in view', async t => {
  const { ListPicker, userLists, calls, answers } = createLists()
  const view = show(t, ListPicker, pickerProps())
  await settle()
  const field = () => view.root.find(isType('input'))
  const type = async name => {
    field().value = name
    field().fire('input')
    await nextTick()
  }
  const press = async(key, more) => {
    field().fire('keydown', { key, ...more })
    await settle()
  }
  const start = () => click(view.button('lists__new_list_btn'))

  await start()
  assert.equal(document.activeElement, field())
  await press('Enter')
  assert.ok(field(), 'without a name there is nothing to save')
  await type(' Rainy days ')
  await press('Enter', { isComposing: true })
  assert.ok(field(), 'the key only ended the input of a character')
  await press('Enter')
  assert.equal(field(), null)
  assert.equal(userLists.at(-1).name, 'Rainy days')
  const row = rows(view).find(({ props }) => props['data-list-id'] == 'Rainy days')
  assert.deepEqual([row.isInView, document.activeElement], [true, row])

  await start()
  await type('Mine')
  field().fire('blur')
  await settle()
  assert.deepEqual(calls, [['confirm', 'list_duplicate_tip']])
  assert.deepEqual([field().props.value, document.activeElement], ['Mine', field()], 'the name can be changed')
  answers.push(true)
  await press('Enter')
  assert.equal(userLists.filter(({ name }) => name == 'Mine').length, 2)

  const { length } = userLists
  await start()
  await type('Never mind')
  await press('Escape')
  assert.deepEqual([field(), document.activeElement], [null, view.button('lists__new_list_btn')])
  await start()
  field().fire('blur')
  await settle()
  assert.deepEqual([field(), userLists.length], [null, length])
})

test('both dialogs that add songs keep the songs they were opened for', async t => {
  const { ListPicker, calls } = createLists()
  const components = { CommonListPicker: ListPicker }
  const single = show(t, loadComponent('components/common/ListAddModal.vue'), { show: false, musicInfo: null }, { components })
  assert.equal(single.root.find(isType('main')), null)
  single.props.musicInfo = song('1')
  await single.open()
  single.props.musicInfo = song('2')
  await settle()
  assert.deepEqual([single.title(), single.has('Song 1 - Singer')], ['list_add__title_add', true], 'the player went on')
  await click(single.button('lists__new_list_btn'))
  await click(rows(single)[0])
  assert.equal(calls[0][2][0].id, '1')
  assert.deepEqual(single.events, [['update:show', false]])

  Object.assign(single.props, { musicInfo: { id: 'task', progress: 1, metadata: { musicInfo: song('3') } }, isMove: true, fromListId: 'mine', excludeListId: ['mine'] })
  await single.open()
  assert.deepEqual([single.title(), single.has('Song 3 - Singer')], ['list_add__title_move', true], 'a download stands for its song')
  assert.deepEqual(names(single), ['default_list', 'sidebar_favorites', 'Imported'])
  assert.equal(single.root.find(isType('input')), null, 'it starts anew each time')

  const multiple = show(t, loadComponent('components/common/ListAddMultipleModal.vue'), { show: false, excludeListId: ['love'], musicList: [song('1'), { id: 'task', progress: 1, metadata: { musicInfo: song('3') } }] }, { components })
  await multiple.open()
  assert.equal(multiple.has('list_add__songs 2'), true)
  assert.deepEqual(names(multiple), ['default_list', 'Mine', 'Imported'])
  await click(rows(multiple)[1], { ctrlKey: true })
  assert.deepEqual(multiple.events, [])
  await click(rows(multiple)[2])
  assert.deepEqual(calls.at(-1)[2].map(({ id }) => id), ['1', '3'])
  assert.deepEqual(multiple.events, [['update:show', false], ['confirm', undefined]])
})

const createDownloads = () => {
  const downloads = []
  const settings = reactive({ 'common.apiSource': 'one', 'player.strictQuality': false })
  const source = { get: async() => ({ sources: {} }) }
  const mocks = {
    '@common/utils/quality': quality,
    '@common/utils/playbackSourceSetting': loadModule('common/utils/playbackSourceSetting.ts'),
    '@renderer/store/download/action': { createDownloadTasks: async(...args) => { downloads.push(args) } },
    '@renderer/core/music/primarySource': { ensurePrimarySourceCapabilities: id => source.get(id) },
    '@renderer/store/setting': { appSetting: settings },
    './qualityName': qualityName,
  }
  return { downloads, settings, source, load: name => loadComponent(`components/common/${name}.vue`, mocks) }
}
const offers = view => view.root.findAll(isType('li')).map(item => item.find(isType('button')).children.filter(({ type }) => type == 'span').map(node => node.textContent))

test('the qualities of a song are listed by name and size', async t => {
  const { downloads, source, load } = createDownloads()
  const musicInfo = song('1', { meta: { qualitys: [{ type: '128k', size: '3.9 mb' }, { type: 'flac', size: null }, { type: 'master', size: '143.6 MB' }], _qualitys: { '128k': {}, flac: {}, master: {} } } })
  source.get = async id => ({ sources: { [id]: { actions: ['musicUrl'], qualitys: ['128k', 'flac', 'master'] } } })
  const view = show(t, load('DownloadModal'), { show: false, musicInfo, listId: 'love' })
  await view.open()
  assert.deepEqual([view.title(), view.has('Song 1 - Singer')], ['download__choose_quality', true])
  assert.deepEqual(offers(view), [['download__normal 128K', '3.9 MB'], ['download__lossless FLAC'], ['quality__master', '143.6 MB']])
  view.button('download__lossless FLAC').fire('click')
  assert.deepEqual(downloads.map(([[{ id }], ...rest]) => [id, ...rest]), [['1', 'flac', 'love']])
  assert.deepEqual(view.events, [['update:show', false]])
})

test('a source that can not download says so, and one that failed can be tried again', async t => {
  const { source, load } = createDownloads()
  const musicInfo = song('1', { meta: { qualitys: [{ type: '128k', size: '3.9 MB' }], _qualitys: { '128k': {} } } })
  const states = view => view.root.findAll(({ props }) => props.role == 'status')
  const view = show(t, load('DownloadModal'), { show: false, musicInfo })
  let answer
  source.get = async() => new Promise((resolve, reject) => { answer = { resolve, reject } })
  await view.open()
  assert.equal(states(view)[0].textContent.trim(), 'download__source_loading')
  answer.reject(new Error('no answer'))
  await settle()
  assert.equal(states(view)[0].textContent.includes('download__source_init_failed'), true)
  assert.equal(states(view)[0].textContent.includes('download__source_hint'), true)

  view.button('retry').fire('click')
  await settle()
  assert.equal(states(view)[0].textContent.trim(), 'download__source_loading')
  answer.resolve({ sources: { kw: { actions: ['musicUrl'], qualitys: ['flac'] } } })
  await settle()
  assert.equal(states(view)[0].textContent.includes('download__source_unsupported'), true)
  assert.equal(view.button('retry'), undefined)
})

test('several songs are downloaded in one quality, and a lower one is only announced where it is allowed', async t => {
  const { downloads, settings, load } = createDownloads()
  const view = show(t, load('DownloadMultipleModal'), { show: false, list: [song('1'), song('2', { source: 'local' }), song('3', { source: 'webdav' }), song('4', { source: 'mf' })], listId: 'love' })
  await view.open()
  assert.equal(view.has('download__multiple_tip 4'), true)
  assert.deepEqual(offers(view).flat(), ['download__normal 128K', 'download__high_quality 320K', 'download__lossless FLAC', 'quality__flac24bit', 'quality__atmos', 'quality__atmos_plus', 'quality__master'])
  assert.equal(view.has('download__multiple_tip2'), true)
  settings['player.strictQuality'] = true
  await nextTick()
  assert.equal(view.has('download__multiple_tip2'), false)

  view.button('quality__atmos').fire('click')
  assert.deepEqual(downloads.map(([songs, ...rest]) => [songs.map(({ id }) => id), ...rest]), [[['1', '4'], 'atmos', 'love']])
  assert.deepEqual(view.events, [['update:show', false], ['confirm', undefined]])
  view.props.list = [song('4', { source: 'mf' })]
  await nextTick()
  assert.deepEqual(offers(view).flat().slice(3), ['quality__flac24bit'], 'plugins of MusicFree know no others')
})

const createSync = (type = 'list') => {
  const sync = reactive({ type, deviceName: 'PC', isShowSyncMode: false, isShowAuthCodeModal: false, client: { status: { status: false, message: '', address: [] } } })
  const actions = []
  const mocks = {
    '@common/constants_sync': { SYNC_CODE },
    '@renderer/plugins/i18n': { useI18n: () => translate },
    '@renderer/store': { sync },
    '@renderer/store/setting': { appSetting: { 'sync.enable': true, 'sync.client.host': 'http://127.0.0.1:9527' } },
    '@renderer/utils/ipc': { sendSyncAction: async action => { actions.push(action) } },
    '@renderer/views/Setting/components/SettingSync/clientStatus': loadModule('renderer/views/Setting/components/SettingSync/clientStatus.ts', { '@common/constants_sync': { SYNC_CODE } }),
  }
  return { sync, actions, load: name => loadComponent(`components/layout/${name}.vue`, mocks) }
}

test('how two devices are synchronized is chosen beside its explanation, and Escape does not answer', async t => {
  for (const type of ['list', 'dislike']) {
    const { sync, actions, load } = createSync(type)
    const frame = createFrame()
    const view = show(t, load('SyncModeModal'), {}, frame)
    const choose = async text => {
      sync.isShowSyncMode = true
      await settle()
      view.button(text).fire('click')
      await settle()
      assert.equal(sync.isShowSyncMode, false)
    }
    sync.isShowSyncMode = true
    await settle()
    assert.equal(view.title(), `sync__${type}_title PC`)
    assert.deepEqual(view.root.findAll(isType('section')).map(section => [section.find(isType('p')).textContent, ...section.findAll(isType('button')).map(node => node.textContent.trim())]), [
      [`sync__${type}_merge_tip_desc`, 'sync__merge_btn_local_remote', 'sync__merge_btn_remote_local'],
      [`sync__${type}_overwrite_tip_desc`, 'sync__overwrite_btn_local_remote', 'sync__overwrite_btn_remote_local'],
    ])
    frame.escape()
    assert.deepEqual([sync.isShowSyncMode, view.button('close')], [true, undefined])

    await choose('sync__merge_btn_remote_local')
    await choose('sync__overwrite_btn_local_remote')
    const box = view.root.find(isType('input'))
    assert.equal(!!box, type == 'list', 'only playlists can be there on one side alone')
    if (box) {
      box.checked = true
      box.fire('input')
    }
    await settle()
    await choose('sync__overwrite_btn_remote_local')
    await choose('sync__merge_btn_local_remote')
    await choose('sync__overwrite_btn_cancel')
    assert.deepEqual(actions.map(({ action, data }) => [action, data.type, data.mode]), [
      'merge_remote_local', 'overwrite_local_remote', type == 'list' ? 'overwrite_remote_local_full' : 'overwrite_remote_local', 'merge_local_remote', 'cancel',
    ].map(mode => ['select_mode', type, mode]))
  }
})

test('the dialog for the connection code says why it is there again, and sends the code only once', async t => {
  const { sync, actions, load } = createSync()
  const frame = createFrame()
  const view = show(t, load('SyncAuthCodeModal'), {}, frame)
  const reason = () => view.root.find(({ props }) => props.role == 'alert')?.textContent
  const open = async status => {
    sync.client.status = { status: false, message: '', address: [], ...status }
    sync.isShowAuthCodeModal = true
    await settle()
  }
  await open({ message: 'Missing auth code' })
  assert.deepEqual([view.title(), reason()], ['sync__auth_code_title', undefined])
  const confirm = view.button('btn_confirm')
  assert.deepEqual([confirm.props.disabled, confirm.hasClass('primary')], [true, true])
  frame.escape()
  assert.equal(sync.isShowAuthCodeModal, false)

  await open({ message: SYNC_CODE.authFailed })
  assert.equal(reason(), 'setting__sync_code_fail')
  await open({ unavailableReason: 'credential_undecryptable' })
  assert.equal(reason(), 'setting__sync_credential_reauth_required')

  const field = view.root.find(isType('input'))
  field.value = ' 128903 '
  field.fire('input')
  await nextTick()
  view.button('btn_confirm').fire('click')
  view.button('btn_confirm').fire('click')
  assert.deepEqual(actions, [{ action: 'enable_client', data: { enable: true, host: 'http://127.0.0.1:9527', authCode: '128903' } }])
  assert.equal(sync.isShowAuthCodeModal, false)
})

test('the dialogs about memory settings hold the Tab key among their buttons', async t => {
  const performance = Object.fromEntries(['showRestartNotice', 'showPerformanceLeaveNotice', 'performanceSaving'].map(name => [name, ref(false)]))
  const calls = []
  const component = loadComponent('components/common/PerformanceNotices.vue', {
    '@renderer/store/player/state': { isPlay: ref(false) },
    '@renderer/store/performance': {
      ...performance,
      restartFeatures: ref(['download']),
      performanceError: ref(''),
      performanceConflicts: ref([]),
      performanceStates: ref({ download: { active: true } }),
      restartAppForPerformance: () => { calls.push('restart') },
      finishPerformanceLeave: answer => { calls.push(answer) },
    },
  })
  const frame = createFrame()
  const view = show(t, component, {}, frame)
  performance.showPerformanceLeaveNotice.value = true
  await settle()
  assert.equal(view.title(), 'performance_unsaved')
  const [stay, discard, save] = ['performance_stay', 'performance_discard', 'performance_save_leave'].map(view.button)
  assert.deepEqual(view.footer().findAll(isType('button')), [stay, discard, save])
  assert.equal(save.hasClass('primary'), true)

  const buttons = view.footer().find(isType('div'))
  Object.assign(buttons, { querySelectorAll: () => [stay, discard, save] })
  const tab = (from, shiftKey) => {
    from.focus()
    const { defaultPrevented } = from.fire('keydown', { key: 'Tab', shiftKey })
    return [!!defaultPrevented, document.activeElement]
  }
  assert.deepEqual(tab(save, false), [true, stay])
  assert.deepEqual(tab(stay, true), [true, save])
  assert.deepEqual(tab(stay, false), [false, stay], 'the browser goes to the next one')

  for (const button of [discard, save]) button.fire('click')
  frame.escape()
  assert.deepEqual(calls, ['discard', 'save', 'stay'])
  performance.showPerformanceLeaveNotice.value = false
  performance.showRestartNotice.value = true
  await settle()
  assert.equal(view.has('performance_restart_activity'), true)
  view.button('performance_restart_now').fire('click')
  assert.equal(calls.at(-1), 'restart')
  view.button('performance_restart_later').fire('click')
  assert.equal(performance.showRestartNotice.value, false)
})

test('a message is answered with its main button on the right, and Escape says no', async t => {
  const frame = createFrame()
  const Dialog = loadComponent('plugins/Dialog/Dialog.vue', {
    '@renderer/components/material/Modal.vue': frame.Modal,
    '@renderer/components/base/Checkbox.vue': Checkbox,
    '@renderer/plugins/i18n': { useI18n: () => translate },
  })
  let dialog
  const view = show(t, { render: () => h(Dialog, { ref: instance => { dialog = instance ?? dialog } }) })
  const labels = () => view.footer().findAll(isType('button')).map(node => node.textContent.trim())
  const answers = []
  Object.assign(dialog, { message: 'Saved', visible: true, handleCancel: () => { answers.push('no') }, handleComfirm: () => { answers.push('yes') } })
  await settle()
  assert.deepEqual([view.has('Saved'), labels(), view.button('close')], [true, ['ok'], undefined])

  dialog.showCancel = true
  await settle()
  assert.deepEqual(labels(), ['btn_cancel', 'btn_confirm'])
  Object.assign(dialog, { cancelButtonText: 'Keep', confirmButtonText: 'Remove', checkboxLabel: 'Always' })
  await settle()
  assert.deepEqual([labels(), view.has('Always'), view.button('Remove').hasClass('primary')], [['Keep', 'Remove'], true, true])
  view.button('Remove').fire('click')
  view.button('Keep').fire('click')
  frame.escape()
  assert.deepEqual(answers, ['yes', 'no', 'no'])
})

test('the license has to be answered once, after which it is only there to read', async t => {
  const timers = []
  global.window = { setTimeout: callback => { timers.push(callback) } }
  t.after(() => { delete global.window })
  const appSetting = reactive({ 'common.isAgreePact': false })
  const isShowPact = ref(false)
  const calls = []
  const PactModal = loadComponent('components/layout/PactModal.vue', {
    '@renderer/utils/ipc': { quitApp: () => { calls.push('quit') } },
    '@common/utils/electron': { openUrl: url => { calls.push(url) } },
    '@common/projectIdentity': { PROJECT_IDENTITY: { repositoryUrl: 'https://example.com/lx' } },
    '@renderer/store': { isShowPact },
    '@renderer/store/setting': { appSetting, saveAgreePact: isAgreed => { appSetting['common.isAgreePact'] = isAgreed } },
  })
  const frame = createFrame()
  const view = show(t, PactModal, {}, frame)
  await settle()
  const accept = () => view.footer().findAll(isType('button')).at(-1)
  frame.escape()
  assert.deepEqual([view.button('close'), accept().textContent.trim(), accept().props.disabled], [undefined, 'agree (3)', true])
  for (let i = 0; i < 3; i++) {
    timers.shift()()
    await nextTick()
  }
  assert.deepEqual([accept().textContent.trim(), accept().props.disabled], ['agree', false])
  view.button('not_agree').fire('click')
  assert.deepEqual(calls, ['quit'])
  accept().fire('click')
  await settle()

  isShowPact.value = true
  await settle()
  assert.equal(view.footer(), null)
  frame.escape()
  assert.equal(isShowPact.value, false)
})
