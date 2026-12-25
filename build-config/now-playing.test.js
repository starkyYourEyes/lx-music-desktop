const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const loadModule = require('../scripts/test-utils/load-ts-module')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const { mountNodes } = require('../scripts/test-utils/mount-nodes')
const { useI18n } = require('../scripts/test-utils/song-list-components')

const { h, nextTick, reactive, ref } = vue
const layout = path.resolve(__dirname, '../src/renderer/components/layout')
const stub = name => ({ render() { return h(name, this.$slots.default?.()) } })
const button = (root, label) => root.find(node => node.type == 'button' && node.label == label)
const buttonWith = (root, text) => root.find(node => node.type == 'button' && node.textContent.trim() == text)
const isOn = value => value === true || value === 'true' || value === ''

const mountBar = (t, props = {}, slots = {}) => {
  const calls = []
  const isPrivateFmMode = ref(false)
  const ModernBar = loadVueSfc(path.join(layout, 'PlayBar/ModernBar.vue'), {
    '@common/utils/vueTools': vue,
    '@common/utils/electron': { clipboardWriteText() {} },
    './ControlBtns.vue': stub('control-btns'),
    './PartyBtn.vue': stub('party-btn'),
    './PlayProgress.vue': stub('play-progress'),
    './SeekLine.vue': stub('seek-line'),
    './TransportControls.vue': (_, { slots }) => h('transport', [slots.before(), slots.after()]),
    '@renderer/utils/compositions/usePlayProgress': () => ({ nowPlayTimeStr: ref('00:00'), maxPlayTimeStr: ref('04:05') }),
    '@renderer/utils/compositions/useLocatePlaying': { __esModule: true, default: () => ({ locatePlaying() {} }) },
    '@renderer/store/player/state': {
      status: ref(''),
      playbackNotice: ref(''),
      musicInfo: reactive({ name: '晚风与蓝', singer: '林小夏', pic: 'cover.jpg' }),
      isShowPlayerDetail: ref(!!props.detail),
      isShowPlayQueue: ref(false),
      playMusicInfo: reactive({ musicInfo: {} }),
      currentPlaybackQuality: ref(null),
    },
    '@renderer/store/player/action': { setMusicInfo() {}, setShowPlayerDetail() {}, setShowPlayQueue: isShow => calls.push(['main', isShow]) },
    '@renderer/core/player': { playNext() {} },
    '@renderer/store/privateFm/state': { isPrivateFmMode },
    '@renderer/utils/ipc': { trashNeteasePrivateFmMusic: async() => {} },
    '@renderer/store/setting': { appSetting: { 'common.playBarHeight': 64 } },
    '@common/utils/playBarLayout': { getPlayBarLayout: () => ({ height: 64, artworkSize: 48, paddingY: 8 }) },
  }).default
  const { root, unmount } = mountNodes({
    render: () => h(ModernBar, { progressStyle: 'full', 'onUpdate:showQueue': isShow => calls.push(['page', isShow]), ...props }, slots),
  }, {}, app => app.component('SvgIcon', stub('svg-icon')).component('CommonPlayTime', stub('play-time')))
  t.after(unmount)
  return { root, calls, isPrivateFmMode }
}

test('the bar of the now playing page leaves out the cover and keeps the favourite beside the title', t => {
  const { root } = mountBar(t, { detail: true }, { track: () => h('comments'), tools: () => h('tools') })
  assert.equal(root.find(node => node.hasClass('picContent')), null)

  const actions = root.find(node => node.hasClass('trackActions'))
  assert.deepEqual(actions.children.map(node => node.type).filter(type => !type.startsWith('#')), ['control-btns', 'comments'])
  assert.ok(isOn(actions.children[0].props['show-favorite']))
  const controls = root.findAll(node => node.type == 'control-btns')
  assert.equal(controls.filter(node => isOn(node.props['show-favorite'])).length, 1, 'one heart only')

  const right = root.find(node => node.hasClass('rightSection')).children.map(node => node.type).filter(type => !type.startsWith('#'))
  assert.deepEqual(right, ['tools', 'control-btns', 'button', 'party-btn'], 'the tools of the page come first')
  assert.equal(root.findAll(node => node.type == 'seek-line').length, 1, 'its own seek line shows while the page is open')
})

test('the bar of the main window keeps the cover, and hides its seek line behind the now playing page', t => {
  const { root } = mountBar(t)
  assert.ok(root.find(node => node.hasClass('picContent')))
  assert.equal(root.find(node => node.hasClass('trackActions')), null)
  assert.equal(root.findAll(node => node.type == 'seek-line').length, 1)
})

test('each bar opens its own queue, and private FM has none', async t => {
  const main = mountBar(t)
  button(main.root, 'player__play_queue').fire('click')
  assert.deepEqual(main.calls, [['main', true]])

  const page = mountBar(t, { detail: true, showQueue: true })
  const queue = button(page.root, 'player__play_queue')
  assert.equal(queue.props['aria-expanded'], true)
  queue.fire('click')
  assert.deepEqual(page.calls, [['page', false]])

  page.isPrivateFmMode.value = true
  await nextTick()
  assert.deepEqual(page.calls, [['page', false], ['page', false]], 'the open queue closes')
  assert.equal(button(page.root, 'player__play_queue'), null)
})

/** What the tools of the now playing page read and call. */
const createPlayer = ({ isVisualizerAllowed = true } = {}) => {
  const calls = []
  const call = name => value => { calls.push([name, value]) }
  const appSetting = reactive({ 'player.audioVisualization': false, 'player.preservesPitch': true })
  const state = { isShowLrcSelectContent: ref(false), isShowPlayComment: ref(false) }
  const playbackRate = ref(1)
  const isFullscreen = ref(false)
  return {
    calls,
    appSetting,
    state,
    playbackRate,
    isFullscreen,
    mocks: {
      '@common/utils/vueTools': vue,
      '@common/performance/featurePolicy': { isFeatureEnabled: (_, feature) => { assert.equal(feature, 'audioVisualization'); return isVisualizerAllowed } },
      '@renderer/plugins/i18n': { useI18n },
      '@renderer/store': { isFullscreen },
      '@renderer/store/player/action': { setShowPlayComment: call('comments'), setShowPlayLrcSelectContentLrc: call('select') },
      '@renderer/store/player/playbackRate': { playbackRate },
      '@renderer/store/player/state': state,
      '@renderer/store/setting': { appSetting, setEnableAudioVisualization: call('visualizer'), updateSetting: call('setting') },
      '@renderer/utils/ipc': { setFullScreen: async isOn => { call('fullscreen')(isOn); return isOn } },
      '../playbackRate': loadModule(path.join(layout, 'PlayDetail/playbackRate.ts')),
      './playbackRate': loadModule(path.join(layout, 'PlayDetail/playbackRate.ts')),
    },
  }
}
const withPlayerEvents = (t, calls) => {
  const { window } = globalThis
  globalThis.window = { app_event: { setPlaybackRate: rate => calls.push(['rate', rate]) } }
  t.after(() => { globalThis.window = window })
}

test('what is switched on under "more" shows in the bar and is switched off there', async t => {
  const player = createPlayer()
  withPlayerEvents(t, player.calls)
  const PlayBar = loadVueSfc(path.join(layout, 'PlayDetail/PlayBar.vue'), {
    ...player.mocks,
    '../PlayBar/ModernBar.vue': (_, { slots }) => h('modern-bar', [slots.track(), slots.tools()]),
    './components/MoreBtn.vue': stub('more-btn'),
  }).default
  const { root, unmount } = mountNodes(PlayBar, {}, app => {
    app.component('SvgIcon', stub('svg-icon'))
    app.component('CommonSoundEffectBtn', stub('sound-effects'))
  })
  t.after(unmount)
  const names = () => root.findAll(node => node.type == 'button').map(node => node.label)
  assert.deepEqual(names(), ['comment__show'])

  button(root, 'comment__show').fire('click')
  player.playbackRate.value = 1.25
  player.state.isShowLrcSelectContent.value = true
  player.appSetting['player.audioVisualization'] = true
  await nextTick()
  assert.deepEqual(names(), ['comment__show', 'player__playback_speed_reset', 'lyric__select_exit', 'audio_visualization'])
  assert.equal(button(root, 'player__playback_speed_reset').textContent.trim(), '1.25×')

  for (const name of names().slice(1)) button(root, name).fire('click')
  assert.deepEqual(player.calls, [['comments', true], ['rate', 1], ['select', false], ['visualizer', false]])
})

const mountMore = (t, player) => {
  const events = []
  const MoreBtn = loadVueSfc(path.join(layout, 'PlayDetail/components/MoreBtn.vue'), player.mocks).default
  const Popup = {
    setup(_, { slots, expose }) {
      expose({ hide: () => events.push('hide') })
      return () => h('popup', [slots.default(), slots.content()])
    },
  }
  const { root, unmount } = mountNodes(MoreBtn, { onLyricSettings: () => events.push('lyricSettings') }, app => {
    app.component('MaterialPopupBtn', Popup)
    app.component('SvgIcon', stub('svg-icon'))
    app.component('BaseSliderBar', { emits: ['change'], render() { return h('slider') } })
    app.component('BaseCheckbox', stub('checkbox'))
  })
  t.after(unmount)
  return { root, events }
}

test('"more" closes and does what was chosen', async t => {
  const player = createPlayer()
  withPlayerEvents(t, player.calls)
  const { root, events } = mountMore(t, player)

  buttonWith(root, 'lyric_menu__title').fire('click')
  assert.deepEqual(events, ['hide', 'lyricSettings'])
  buttonWith(root, 'lyric__select').fire('click')
  buttonWith(root, 'audio_visualization').fire('click')
  buttonWith(root, 'fullscreen').fire('click')
  assert.deepEqual(player.calls, [['select', true], ['visualizer', true], ['fullscreen', true]])
  assert.equal(events.filter(name => name == 'hide').length, 4)

  await new Promise(resolve => setImmediate(resolve))
  player.state.isShowLrcSelectContent.value = true
  await nextTick()
  assert.ok(buttonWith(root, 'fullscreen_exit'), 'in full screen the entry leads back')
  assert.equal(buttonWith(root, 'lyric__select').props['aria-pressed'], true)
})

test('"more" offers the usual speeds, and no visualizer where that feature is off', t => {
  const player = createPlayer({ isVisualizerAllowed: false })
  withPlayerEvents(t, player.calls)
  const { root, events } = mountMore(t, player)
  assert.equal(buttonWith(root, 'audio_visualization'), null)

  const rates = root.findAll(node => node.type == 'button' && node.textContent.includes('×'))
  assert.deepEqual(rates.map(node => node.textContent), ['0.75×', '1×', '1.25×', '1.5×', '2×'])
  assert.deepEqual(rates.map(node => node.props['aria-pressed']), [false, true, false, false, false])
  rates[3].fire('click')
  assert.deepEqual(player.calls, [['rate', 1.5]])
  assert.deepEqual(events, [], 'the popup stays open to try another speed')
})

test('a speed is written without needless zeros and set in steps of a hundredth', t => {
  const calls = []
  withPlayerEvents(t, calls)
  const { formatRate, setRate } = loadModule(path.join(layout, 'PlayDetail/playbackRate.ts'))
  assert.deepEqual([1, 1.5, 0.75, 1.2000000000000002].map(formatRate), ['1×', '1.5×', '0.75×', '1.2×'])
  setRate(1.2349)
  assert.deepEqual(calls, [['rate', 1.23]])
})

const mountLyricMenu = (t, lyricInfo) => {
  const calls = []
  const appSetting = reactive({ 'playDetail.style.fontSize': 140 })
  const LyricMenu = loadVueSfc(path.join(layout, 'PlayDetail/components/LyricMenu.vue'), {
    '@common/utils/vueTools': vue,
    '@common/utils/common': { debounce: fn => fn },
    '@renderer/utils/compositions/useMenuLocation': { __esModule: true, default: () => ({ dom_menu: ref(null), menuStyles: ref({}) }) },
    '@renderer/utils/ipc': {
      saveLyricEdited: async(musicInfo, info) => calls.push(['save', musicInfo.id, info.lyric]),
      removeLyricEdited: async musicInfo => calls.push(['remove', musicInfo.id]),
    },
    '@renderer/store/setting': { appSetting, setPlayDetailLyricFont: size => { appSetting['playDetail.style.fontSize'] = size } },
  }).default
  const isOpen = ref(false)
  const updates = []
  const { root, unmount } = mountNodes({
    render: () => h(LyricMenu, { modelValue: isOpen.value, xy: { x: 0, y: 0 }, lyricInfo, onUpdateLyric: info => updates.push(info.offset) }),
  }, {}, app => {
    app.component('SvgIcon', stub('svg-icon'))
    app.component('BaseSliderBar', stub('slider'))
  })
  t.after(unmount)
  const open = async() => { isOpen.value = true; await nextTick() }
  return { root, open, calls, updates, appSetting }
}

test('the size of the lyrics is set in the lyric menu, and goes back to 100%', async t => {
  const { root, open, appSetting } = mountLyricMenu(t, { lyric: '[00:01.00]a', rawlyric: '[00:01.00]a', musicInfo: { id: 'a' } })
  await open()
  const slider = root.find(node => node.type == 'slider')
  assert.equal(slider.props.value, 140)
  const reset = buttonWith(root, 'lyric_menu__size_reset')
  assert.equal(isOn(reset.props.disabled), false)
  reset.fire('click')
  await nextTick()
  assert.equal(appSetting['playDetail.style.fontSize'], 100)
  assert.equal(reset.props.disabled, true)
})

test('the lyrics are moved in time in the lyric menu, which remembers the offset of the song', async t => {
  const { root, open, calls, updates } = mountLyricMenu(t, { lyric: '[offset:20]\n[00:01.00]a', rawlyric: '[00:01.00]a', musicInfo: { id: 'a' } })
  await open()
  const offset = () => root.findAll(node => node.type == 'output').at(-1).textContent
  assert.equal(offset(), '+20 ms')
  buttonWith(root, '+100').fire('click')
  await nextTick()
  assert.equal(offset(), '+120 ms')
  assert.deepEqual(calls, [['save', 'a', '[offset:120]\n[00:01.00]a']])

  buttonWith(root, 'lyric_menu__offset_reset').fire('click')
  await nextTick()
  assert.equal(offset(), '0 ms')
  assert.deepEqual(calls.at(-1), ['remove', 'a'])
  assert.deepEqual(updates, [120, 0])
})

test('a song without lyrics has no offset to set', async t => {
  const { root, open } = mountLyricMenu(t, { lyric: '', rawlyric: '', musicInfo: { id: 'a' } })
  await open()
  for (const step of ['-100', '-10', '+10', '+100', 'lyric_menu__offset_reset']) assert.equal(buttonWith(root, step).props.disabled, true, step)
})

test('the header of the page has the window buttons where the setting wants them', async t => {
  const appSetting = reactive({ 'common.controlBtnPosition': 'left' })
  const isFullscreen = ref(false)
  const calls = []
  const Header = loadVueSfc(path.join(layout, 'PlayDetail/Header.vue'), {
    '@common/utils/vueTools': vue,
    '@renderer/store': { isFullscreen },
    '@renderer/store/player/action': { setShowPlayerDetail: isShow => calls.push(['page', isShow]) },
    '@renderer/store/setting': { appSetting },
    '@renderer/utils/ipc': { setFullScreen: async isOn => { calls.push(['fullscreen', isOn]); return isOn } },
    '../Aside/ControlBtns.vue': stub('left-buttons'),
    '../Toolbar/ControlBtns.vue': stub('right-buttons'),
  }).default
  const { root, unmount } = mountNodes(Header, {}, app => app.component('SvgIcon', stub('svg-icon')))
  t.after(unmount)
  const content = () => root.children[0].children.map(node => node.label ?? node.type).filter(type => !type.startsWith('#'))
  assert.deepEqual(content(), ['left-buttons', 'player__hide_detail_tip'])

  appSetting['common.controlBtnPosition'] = 'right'
  isFullscreen.value = true
  await nextTick()
  assert.deepEqual(content(), ['player__hide_detail_tip', 'fullscreen_exit', 'right-buttons'])
  button(root, 'fullscreen_exit').fire('click')
  button(root, 'player__hide_detail_tip').fire('click')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, [['fullscreen', false], ['page', false]])
  assert.equal(isFullscreen.value, false)
})
