const assert = require('node:assert/strict')
const test = require('node:test')
const { defineComponent, h, nextTick, reactive, ref } = require('vue')
const { mountNodes } = require('../scripts/test-utils/mount-nodes')
const { registerSongList } = require('../scripts/test-utils/song-list-components')

const song = {
  id: 'tx_1',
  name: 'Rain',
  singer: 'Nan',
  source: 'tx',
  interval: '03:48',
  meta: { songId: '1', albumName: 'Night', _qualitys: { flac: {} } },
}
const ACTIONS = ['favorite', 'playNext', 'listAdd', 'download', 'more']

const mountRow = (props = {}, options = {}) => {
  const state = reactive({ musicInfo: song, number: 7, artworkSize: 44, actions: ACTIONS, ...props })
  const events = []
  const Page = defineComponent({
    setup: () => () => h(app.component('MaterialSongRow'), {
      ...state,
      onClick: () => events.push('click'),
      onPlay: () => events.push('play'),
      onAction: (action, position) => events.push([action, position]),
    }),
  })
  let app
  const page = mountNodes(Page, {}, target => {
    app = registerSongList(target, options)
    app.component('MaterialMusicTitleCell', (props, { slots }) => h('h4', [h('b', props.title), h('i', props.artist), slots.default()]))
    app.component('SvgIcon', props => h('svg', { icon: props.name }))
  })
  const row = page.root.find(node => node.hasClass('row'))
  const icons = node => node.findAll(child => child.type == 'svg').map(child => child.props.icon)
  return {
    ...page,
    state,
    events,
    row,
    title: row.find(node => node.type == 'b'),
    play: row.find(node => node.hasClass('play')),
    /** What the first column shows while the pointer is elsewhere. */
    index: () => row.find(node => node.hasClass('index')).children.filter(node => !node.hasClass('play') && node.type != '#comment' && node.type != '#text')[0],
    actions: () => row.findAll(node => node.hasClass('button')),
    action: label => row.find(node => node.hasClass('button') && node.label == label),
    icons,
  }
}

test('a row has its action buttons only while the pointer or the focus is on it', async t => {
  const page = mountRow()
  t.after(page.unmount)
  assert.deepEqual(page.actions(), [])

  page.row.fire('pointerenter')
  await nextTick()
  assert.deepEqual(page.actions().map(button => button.label), [
    'list__favorite', 'list__play_next', 'list__add_to', 'list__download', 'list__more',
  ])
  page.row.fire('pointerleave')
  await nextTick()
  assert.deepEqual(page.actions(), [])

  page.play.fire('focusin')
  await nextTick()
  assert.equal(page.actions().length, 5)
  page.play.fire('focusout')
  await nextTick()
  assert.deepEqual(page.actions(), [])

  page.state.actionsVisible = true
  await nextTick()
  assert.equal(page.actions().length, 5)
})

test('the first column shows the number, the playing marker or the check of a selection', async t => {
  const isPlay = ref(false)
  const toggles = []
  const page = mountRow({}, { isPlay, togglePlay: () => toggles.push('toggle') })
  t.after(page.unmount)
  assert.equal(page.index().textContent, '7')
  assert.equal(page.play.label, 'list__play')
  page.play.fire('click')
  assert.deepEqual(page.events, ['play'])

  page.state.playing = true
  await nextTick()
  assert.ok(page.index().hasClass('bars'))
  assert.equal(page.row.props['aria-current'], true)
  // Paused on this song: the button goes on instead of starting it again from the beginning.
  assert.equal(page.play.label, 'list__play')
  page.play.fire('click')
  isPlay.value = true
  await nextTick()
  assert.equal(page.play.label, 'player__pause')
  assert.deepEqual(page.icons(page.play), ['ui-pause'])
  page.play.fire('click')
  assert.deepEqual(toggles, ['toggle', 'toggle'])
  assert.deepEqual(page.events, ['play'])

  page.state.selected = true
  await nextTick()
  assert.equal(page.index().props.icon, 'ui-check')
})

test('clicks select the row unless they are for one of its buttons', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = mountRow({ actionsVisible: true })
  t.after(page.unmount)
  page.title.fire('click')
  assert.deepEqual(page.events, ['click'])

  // The icon is what the pointer hits.
  page.play.find(node => node.type == 'svg').fire('click')
  assert.deepEqual(page.events, ['click', 'play'])
  page.action('list__add_to').find(node => node.type == 'svg').fire('click')
  t.mock.timers.runAll()
  assert.deepEqual(page.events.map(event => Array.isArray(event) ? event[0] : event), ['click', 'play', 'listAdd'])
})

test('the menu opens below its button, once the click that asks for it is over', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = mountRow({ actionsVisible: true })
  t.after(page.unmount)
  const more = page.action('list__more')
  more.rect = { left: 640, bottom: 212 }
  more.fire('click')
  assert.deepEqual(page.events, [], 'a menu opened during the click would be closed by it')
  t.mock.timers.runAll()
  assert.deepEqual(page.events, [['more', { pageX: 640, pageY: 216 }]])
})

test('a double click does not select the word under the pointer', t => {
  const page = mountRow()
  t.after(page.unmount)
  assert.notEqual(page.title.fire('mousedown', { detail: 1 }).defaultPrevented, true, 'text can still be selected by dragging')
  assert.equal(page.title.fire('mousedown', { detail: 2 }).defaultPrevented, true)
})

test('the heart follows the favorites and looks a song up only when its button is needed', async t => {
  const favorites = reactive(new Set())
  const calls = []
  const page = mountRow({}, {
    favorites: {
      isFavoriteSong: id => favorites.has(id),
      lookUpFavoriteSong: id => calls.push(['look up', id]),
      toggleFavoriteSong: async musicInfo => calls.push(['toggle', musicInfo.id]),
    },
  })
  t.after(page.unmount)
  assert.deepEqual(calls, [])
  page.row.fire('pointerenter')
  await nextTick()
  assert.deepEqual(calls, [['look up', 'tx_1']])
  assert.equal(page.action('list__favorite').props['aria-pressed'], false)

  page.action('list__favorite').fire('click')
  assert.deepEqual(calls.at(-1), ['toggle', 'tx_1'])
  favorites.add('tx_1')
  await nextTick()
  const button = page.action('list__unfavorite')
  assert.equal(button.props['aria-pressed'], true)
  assert.deepEqual(page.icons(button), ['ui-heart-fill'])

  // A list uses its rows again for other songs. One answer for each song that is shown is enough.
  page.state.actionsVisible = true
  await nextTick()
  page.state.musicInfo = { ...song, id: 'tx_2' }
  await nextTick()
  assert.deepEqual(calls.slice(2), [['look up', 'tx_2']])
})

test('the buttons stay while the focus is elsewhere in a hovered row, and while the menu of the row is open', async t => {
  const page = mountRow()
  t.after(page.unmount)
  page.row.fire('pointerenter')
  page.row.fire('focusin')
  page.row.fire('focusout')
  await nextTick()
  assert.equal(page.actions().length, ACTIONS.length)

  // The menu takes the focus, and the pointer moves on to it.
  page.state.menuOpen = true
  page.row.fire('pointerleave')
  await nextTick()
  assert.equal(page.actions().length, ACTIONS.length)
  assert.equal(page.row.hasClass('highlighted'), true)

  page.state.menuOpen = false
  await nextTick()
  assert.deepEqual(page.actions(), [])
  assert.equal(page.row.hasClass('highlighted'), false)
})

test('playing next is confirmed on the button for a moment', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = mountRow({ actionsVisible: true })
  t.after(page.unmount)
  const icon = () => page.icons(page.action('list__play_next'))[0]
  page.action('list__play_next').fire('click')
  await nextTick()
  assert.equal(icon(), 'ui-check')
  t.mock.timers.tick(1200)
  await nextTick()
  assert.equal(icon(), 'ui-play-next')
  assert.equal(page.events[0][0], 'playNext')
})

test('buttons for what a song cannot do are switched off', async t => {
  const page = mountRow({ actionsVisible: true, playable: false, downloadable: false })
  t.after(page.unmount)
  const disabled = () => page.row.findAll(node => node.type == 'button' && node.props.disabled).map(node => node.label)
  assert.deepEqual(disabled(), ['list__play', 'list__play_next', 'list__download'])

  // A song of the play history that is gone: its text is still known.
  Object.assign(page.state, { musicInfo: null, title: 'Gone', artist: '--/--', duration: '02:05', downloadable: true })
  await nextTick()
  assert.deepEqual(disabled(), ['list__play', 'list__favorite', 'list__play_next', 'list__add_to', 'list__download', 'list__more'])
  assert.match(page.row.textContent, /Gone--\/--/)
  assert.match(page.row.textContent, /02:05/)
})

test('a song carries the short code of its source and its best quality', async t => {
  const page = mountRow({ showSource: true })
  t.after(page.unmount)
  const badges = () => page.row.findAll(node => node.hasClass('badge')).map(node => [node.textContent, node.props.class])
  assert.deepEqual(badges(), [
    ['tx', 'no-select badge badge-theme-tertiary'],
    ['tag__lossless', 'no-select badge badge-theme-primary'],
  ])
  page.state.showSource = false
  await nextTick()
  assert.deepEqual(badges().map(([text]) => text), ['tag__lossless'])
  assert.equal(page.row.find(node => node.hasClass('song-col-source')), null)
  page.state.source = 'QQ'
  await nextTick()
  assert.equal(page.row.find(node => node.hasClass('song-col-source')).textContent, 'QQ')
})
