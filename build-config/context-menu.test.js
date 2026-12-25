const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const loadModule = require('../scripts/test-utils/load-ts-module')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const { mountNodes } = require('../scripts/test-utils/mount-nodes')
const { useI18n } = require('../scripts/test-utils/song-list-components')
const createPartyStore = require('./test-utils/party-store')

const { nextTick, reactive } = vue
const renderer = path.resolve(__dirname, '../src/renderer')
const presentation = loadModule(path.join(renderer, 'components/base/menuPresentation.ts'))
const { arrangeMenu } = presentation

const actionsIn = file => [...fs.readFileSync(path.join(renderer, file), 'utf8').matchAll(/\baction: '(\w+)'/g)].map(match => match[1])

/** The entries between two lines. */
const groupsOf = entries => entries.reduce((groups, { item, isGroupStart }) => {
  if (isGroupStart || !groups.length) groups.push([])
  groups.at(-1).push(item.action)
  return groups
}, [])

test('the entries of every menu come in groups', () => {
  const groups = {
    'views/List/MusicList/useMenu.js': [
      ['play', 'playNext', 'playLater', 'partyQueue'],
      ['addTo', 'moveTo', 'sort', 'download'],
      ['toggleSource', 'copyName', 'search', 'sourceDetail'],
      ['dislike', 'remove'],
    ],
    'components/material/OnlineList/useMenu.js': [
      ['play', 'playNext', 'playLater', 'partyQueue'],
      ['addTo', 'download', 'uploadToWebDAV'],
      ['search', 'sourceDetail'],
      ['dislike'],
    ],
    'views/List/MyList/useMenu.js': [
      ['rename', 'move_group', 'sync'],
      ['sort', 'duplicate'],
      ['local_file', 'webdav_file', 'webdav_refresh'],
      ['sourceDetail', 'import', 'export'],
      ['remove'],
    ],
    'views/Download/useMenu.js': [
      ['play', 'playLater', 'partyQueue', 'start', 'pause'],
      ['addTo', 'file'],
      ['search', 'sourceDetail'],
      ['remove'],
    ],
  }
  for (const [file, expected] of Object.entries(groups)) {
    assert.deepEqual(groupsOf(arrangeMenu(actionsIn(file).map(action => ({ action })))), expected, file)
  }
})

test('every entry of every menu has an icon', () => {
  for (const file of [
    'views/List/MusicList/useMenu.js',
    'components/material/OnlineList/useMenu.js',
    'views/List/MyList/useMenu.js',
    'views/Download/useMenu.js',
    'views/Leaderboard/BoardList/useMenu.js',
    'components/common/SoundEffectBtn/SceneBar.vue',
  ]) {
    const actions = actionsIn(file)
    assert.ok(actions.length, file)
    for (const { item, icon } of arrangeMenu(actions.map(action => ({ action })))) {
      assert.ok(icon && fs.existsSync(path.join(renderer, `assets/svgs/${icon}.svg`)), `${item.action} in ${file}: "${icon}"`)
    }
  }
})

test('a short menu has no lines, and an action nobody has described stays where it is', () => {
  const arrange = (...actions) => arrangeMenu(actions.map(action => ({ action })))
  assert.deepEqual(groupsOf(arrange('play', 'addTo', 'search', 'dislike', 'remove')).length, 1)
  const entries = arrange('play', 'somethingNew', 'playLater', 'addTo', 'search', 'remove')
  assert.deepEqual(groupsOf(entries), [['play', 'somethingNew', 'playLater'], ['addTo'], ['search'], ['remove']])
  assert.equal(entries[1].icon, '')
})

const SONG_MENU = ['play', 'playNext', 'playLater', 'addTo', 'download', 'search', 'dislike', 'remove']

const mountMenu = (t, { menus = SONG_MENU.map(action => ({ action, name: action })), opener = {}, isDownloadEnabled = true } = {}) => {
  const listeners = {}
  const page = { activeElement: null }
  const { document, window } = globalThis
  globalThis.document = {
    addEventListener(name, listener, isCapture) { listeners[name] = Object.assign(listener, { isCapture }) },
    removeEventListener(name) { delete listeners[name] },
    get activeElement() { return page.activeElement },
  }
  globalThis.window = { lx: { rootOffset: 0 } }

  const Menu = loadVueSfc(path.join(renderer, 'components/base/Menu.vue'), {
    '@common/utils/vueTools': vue,
    '@renderer/utils/compositions/useMenuLocation': loadModule(path.join(renderer, 'utils/compositions/useMenuLocation.js'), {
      '@common/utils/vueTools': vue,
    }),
    '@renderer/store/setting': { appSetting: { 'download.enable': isDownloadEnabled } },
    './menuPresentation': presentation,
  }).default
  const state = reactive({ modelValue: false, xy: { x: 20, y: 30 }, menus })
  const chosen = []
  const { root, unmount } = mountNodes({
    setup: () => () => vue.h(Menu, {
      ...state,
      'onUpdate:modelValue': value => { state.modelValue = value },
      onMenuClick(item) {
        chosen.push(item?.action ?? null)
        state.modelValue = false // as every `menuClick` does
      },
    }),
  }, {}, app => { app.component('SvgIcon', props => vue.h('i', { icon: props.name })) })
  t.after(() => {
    unmount()
    assert.deepEqual(listeners, {})
    Object.assign(globalThis, { document, window })
  })

  const menu = root.find(node => node.props.role == 'menu')
  const focusable = node => Object.assign(node, { focus() { page.activeElement = node } })
  focusable(menu).offsetParent = { clientWidth: 1000, clientHeight: 700 }
  const items = () => menu.findAll(node => node.props.role == 'menuitem').map(focusable)
  items()
  page.activeElement = focusable({ matches: () => false, name: 'opener', ...opener })

  return {
    menu,
    state,
    chosen,
    page,
    listeners,
    opener: page.activeElement,
    /** The names of the entries, with `|` for a line. */
    content: () => menu.findAll(node => ['menuitem', 'separator'].includes(node.props.role))
      .map(node => node.props.role == 'separator' ? '|' : node.textContent).join(' '),
    item: name => items().find(node => node.textContent == name),
    focused: () => page.activeElement?.name ?? (page.activeElement == menu ? 'menu' : page.activeElement?.textContent),
    press(key) {
      const event = (menu.contains(page.activeElement) ? page.activeElement : menu).fire('keydown', { key })
      return { isHandled: !!event.defaultPrevented && !!event.isStopped }
    },
    async open() {
      state.modelValue = true
      await nextTick()
    },
  }
}

test('entries that are left out leave no line behind', async t => {
  const hidden = new Set(['play', 'playNext', 'playLater', 'dislike', 'remove'])
  const page = mountMenu(t, {
    menus: [...SONG_MENU, 'copyName', 'sourceDetail', 'sort', 'export'].map(action => ({ action, name: action })),
    isDownloadEnabled: false,
  })
  assert.equal(page.content(), 'play playNext playLater | addTo | search | dislike remove | copyName sourceDetail | sort | export')
  page.state.menus = [...SONG_MENU, 'copyName', 'sourceDetail', 'import', 'export', 'toggleSource']
    .map(action => ({ action, name: action, hide: hidden.has(action) }))
  await nextTick()
  assert.equal(page.content(), 'addTo | search copyName sourceDetail import export toggleSource')
})

test('a click chooses an entry unless it is switched off', async t => {
  const page = mountMenu(t, { menus: SONG_MENU.map(action => ({ action, name: action, disabled: action == 'dislike' })) })
  await page.open()
  assert.equal(page.item('dislike').props['aria-disabled'], true)
  page.item('dislike').fire('click', { detail: 1 })
  assert.deepEqual(page.chosen, [])
  assert.equal(page.state.modelValue, true)

  // The first click of a double click opened the menu, the second one lands on the entry under the pointer.
  page.item('addTo').fire('click', { detail: 2 })
  assert.deepEqual(page.chosen, [])
  page.item('addTo').fire('click', { detail: 1 })
  assert.deepEqual(page.chosen, ['addTo'])
})

test('an open menu is used with the keys and gives the focus back', async t => {
  const page = mountMenu(t, {
    menus: SONG_MENU.map(action => ({ action, name: action, disabled: ['playNext', 'remove'].includes(action) })),
    opener: { matches: selector => selector == ':focus-visible' },
  })
  assert.equal(page.menu.props.style.visibility, 'hidden', 'a closed menu is out of the tab order')
  await page.open()
  assert.equal(page.menu.props.style.visibility, 'visible')
  assert.equal(page.focused(), 'play', 'opened with the keyboard')

  const walk = (...keys) => keys.map(key => {
    assert.deepEqual(page.press(key), { isHandled: true }, key)
    return page.focused()
  })
  assert.deepEqual(walk('ArrowDown', 'ArrowDown', 'End', 'ArrowDown', 'ArrowUp', 'Home'), [
    'playLater', 'addTo', 'dislike', 'play', 'dislike', 'play',
  ])
  assert.deepEqual(page.press('a'), { isHandled: false })

  Object.assign(page.item('play'), { click() { this.fire('click', { detail: 0 }) } })
  page.press('Enter')
  assert.deepEqual(page.chosen, ['play'])
  assert.equal(page.focused(), 'opener')

  await nextTick()
  await page.open()
  page.press('Escape')
  assert.deepEqual(page.chosen, ['play', null])
  assert.equal(page.focused(), 'opener')
  assert.equal(page.state.modelValue, false)
})

test('a menu opened with the pointer marks no entry, and a click elsewhere keeps the focus it has set', async t => {
  const page = mountMenu(t)
  await page.open()
  assert.equal(page.focused(), 'menu')
  assert.deepEqual([page.press('ArrowUp'), page.focused()], [{ isHandled: true }, 'remove'])

  page.page.activeElement = { name: 'search box' }
  assert.equal(page.listeners.click.isCapture, true, 'a modal stops the clicks inside it on their way up')
  page.listeners.click({ target: { parent: null } })
  assert.equal(page.state.modelValue, false)
  assert.equal(page.focused(), 'search box')
})

const partyStore = createPartyStore()
const loadUseMenu = file => loadModule(path.join(renderer, file), {
  '@common/utils/vueTools': { ...vue, nextTick: callback => callback() },
  '@renderer/utils/musicSdk': { wy: { getMusicDetailPageUrl() {} } },
  '@renderer/plugins/i18n': { useI18n },
  '@renderer/core/dislikeList': { hasDislike: () => false },
  '@renderer/store/party': partyStore,
  '@common/constants': { LIST_IDS: { WEBDAV: 'webdav' } },
}).default

for (const file of ['views/List/MusicList/useMenu.js', 'components/material/OnlineList/useMenu.js']) {
  test(`the menu of a song offers what can be done with it: ${file}`, t => {
    const calls = []
    const props = { listId: 'webdav', checkApiSource: true, localMusicUpload: false }
    const menu = loadUseMenu(file)({
      props,
      canStartPlayback: source => source == 'wy',
      canOpenPrimaryDownload: () => false,
      emit: () => {},
      handlePlayMusicNext: index => calls.push(['play next', index]),
      handleAddToPartyQueue: index => calls.push(['party', index]),
    })
    const offered = () => menu.menus.value.filter(item => !item.hide).map(item => item.action)
    menu.showMenu({ pageX: 0, pageY: 0 }, { source: 'webdav' })
    assert.equal(menu.menus.value.find(item => item.action == 'playNext').disabled, true)
    // For good, so they are not there. What only does not work at the moment is shown in grey.
    for (const action of ['moveTo', 'sort', 'toggleSource', 'remove', 'sourceDetail', 'uploadToWebDAV']) {
      assert.equal(offered().includes(action), false, action)
    }
    assert.equal(offered().includes('download'), true)

    props.listId = 'mine'
    menu.showMenu({ pageX: 0, pageY: 0 }, { source: 'wy' })
    assert.equal(menu.menus.value.find(item => item.action == 'playNext').disabled, false)
    assert.equal(offered().includes('sourceDetail'), true)
    menu.menuClick({ action: 'playNext' }, 4)
    assert.deepEqual(calls, [['play next', 4]])
    assert.equal(menu.isShowItemMenu.value, false)

    // The shared queue belongs to a room, and not everyone in it may change it.
    assert.equal(offered().includes('partyQueue'), false)
    const isPartyQueueDisabled = () => menu.menus.value.find(item => item.action == 'partyQueue').disabled
    t.after(() => { partyStore.setPartyState({ room: null, selfClientId: null, isConnected: false }) })
    for (const [controlMode, isConnected, isDisabled] of [['all', true, false], ['all', false, true], ['host', true, true]]) {
      partyStore.setPartyState({ room: { ownerClientId: 'host', members: [], settings: { controlMode } }, selfClientId: 'me', isConnected })
      assert.deepEqual([offered().includes('partyQueue'), isPartyQueueDisabled()], [true, isDisabled])
    }
    menu.menuClick({ action: 'partyQueue' }, 2)
    assert.deepEqual(calls.at(-1), ['party', 2])
  })
}
