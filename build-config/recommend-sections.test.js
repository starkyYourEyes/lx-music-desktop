const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const loadModule = require('../scripts/test-utils/load-ts-module')
const { createRecommendPage, renderer, view } = require('../scripts/test-utils/recommend-page')

const { h, nextTick, reactive } = vue
const song = (id, more = {}) => ({ id, name: `Song ${id}`, singer: 'Kite', source: id.split('_')[0], meta: { picUrl: `${id}.jpg`, hash: id, ...more } })
const playlist = (id, source, more = {}) => ({ id, source, name: `List ${id}`, img: `${id}.jpg`, author: 'Kite', ...more })

/** Mounts a component whose props can change, and gives back how to read it. */
const show = (t, page, name, props, slots = {}) => {
  const events = []
  const shown = reactive({ ...props })
  const { root, unmount } = page.mount({
    render: () => h(vue.resolveComponent(name), {
      ...shown,
      ...Object.fromEntries(['refresh', 'play', 'play-all', 'open', 'toggle-play', 'close', 'qr-load']
        .map(event => [`on${event.replace(/(^|-)(\w)/g, (_, dash, letter) => letter.toUpperCase())}`, (...args) => events.push([event, ...args])])),
    }, slots),
  })
  t.after(unmount)
  return { ...view(root), props: shown, events }
}

test('a section loads, fails or has nothing, and says only one of it', async t => {
  const page = createRecommendPage()
  const section = show(t, page, 'CommonPageSection', { title: 'Charts', count: 0 }, {
    default: () => h('article', 'content'),
    placeholder: () => h('b', 'placeholder'),
  })
  assert.equal(section.find('section'), null, 'nothing to show and nothing to say')

  Object.assign(section.props, { loading: true, refreshLabel: 'refresh', emptyText: 'empty' })
  await nextTick()
  const refresh = section.button('refresh')
  assert.deepEqual([!!section.find('b'), section.states(), refresh.props.disabled, refresh.find(node => node.type == 'i').hasClass('turning')], [true, [], true, true])

  Object.assign(section.props, { loading: false, error: 'failed' })
  await nextTick()
  assert.deepEqual([!!section.find('b'), section.states()], [false, ['failedretry']], 'not that it is empty as well')
  section.button('retry').fire('click')
  section.button('refresh').fire('click')
  assert.deepEqual(section.events, [['refresh'], ['refresh']])
  section.props.loading = true
  await nextTick()
  assert.deepEqual([!!section.find('b'), section.states()], [true, []], 'the error of the last try goes with the next one')

  Object.assign(section.props, { loading: false, error: '' })
  await nextTick()
  assert.deepEqual(section.states(), ['empty'])
})

test('a section keeps what it had while it loads again, and when that fails', async t => {
  const page = createRecommendPage()
  const section = show(t, page, 'CommonPageSection', { title: 'Charts', count: 3, loading: true, emptyText: 'empty' }, {
    default: () => h('article', 'content'),
    placeholder: () => h('b', 'placeholder'),
  })
  assert.deepEqual([section.cards().length, section.find('b'), section.states()], [1, null, []])
  Object.assign(section.props, { loading: false, error: 'failed' })
  await nextTick()
  assert.deepEqual([section.cards().length, section.states()], [1, ['failedretry']])
})

test('a shelf turns by whole cards, as many as are in view, and stops at its ends', async t => {
  const page = createRecommendPage()
  const shelf = show(t, page, 'CommonCoverShelf', { title: 'Radar', count: 12 }, {
    default: () => Array.from({ length: 12 }, (_, index) => h('article', { key: index })),
  })
  const row = shelf.cards()[0].parent
  const turns = []
  const size = (scrollLeft, clientWidth) => Object.assign(row, { scrollLeft, clientWidth, scrollWidth: 12 * 180 - 20 })
  row.scrollBy = options => turns.push(options)
  row.children.forEach((node, index) => { node.offsetLeft = 8 + index * 180 }) // here, the ends of the slot are children too
  const ends = () => ['shelf__previous', 'shelf__next'].map(name => shelf.button(name)?.props.disabled)

  size(0, 3000)
  page.resize()
  await nextTick()
  assert.deepEqual(ends(), [undefined, undefined], 'all of them are in view')

  size(0, 880)
  page.resize()
  await nextTick()
  assert.deepEqual(ends(), [true, false])
  shelf.button('shelf__next').fire('click')
  assert.deepEqual(turns, [{ left: 5 * 180, behavior: 'smooth' }])

  size(900, 880)
  row.fire('scroll')
  await nextTick()
  assert.deepEqual(ends(), [false, false])
  shelf.button('shelf__previous').fire('click')
  assert.equal(turns[1].left, -5 * 180)

  size(12 * 180 - 20 - 880, 880)
  row.fire('scroll')
  await nextTick()
  assert.deepEqual(ends(), [false, true])
})

test('a shelf watches the size of its row only while it has one', async t => {
  const page = createRecommendPage()
  const shelf = show(t, page, 'CommonCoverShelf', { title: 'Radar', count: 0, loading: true }, { default: () => [h('article'), h('article')] })
  assert.deepEqual([page.observers.size, shelf.root.findAll(node => node.type == 'span').length], [0, 8])
  Object.assign(shelf.props, { count: 2, loading: false })
  await nextTick()
  assert.equal(page.observers.size, 1)
  shelf.props.count = 0
  await nextTick()
  assert.equal(page.observers.size, 0)
})

const songSection = (t, page, props) => {
  const { default: SongSection } = page.modules['@renderer/views/Recommend/components/SongSection.vue']
  const events = []
  const shown = reactive({ title: 'Style', songs: [song('wy_1'), song('wy_2', { recommendTag: 'Loved by many' })], isSongCurrent: () => false, ...props })
  const { root, unmount } = page.mount({
    render: () => h(SongSection, { ...shown, onPlay: index => events.push(index), onPlayAll: () => events.push('all') }),
  })
  t.after(unmount)
  return { ...view(root), props: shown, events }
}

test('a song plays with one click anywhere on it, except on its heart', async t => {
  const page = createRecommendPage()
  const section = songSection(t, page)
  const [first, second] = section.items()
  assert.match(second.textContent, /Song wy_2.*Loved by many.*Kite/)
  second.fire('click')
  view(second).button('list__play').fire('click')
  assert.deepEqual(section.events, [1, 1], 'once each: the button is a part of the row')
  section.button('list_profile__play_all').fire('click')
  assert.deepEqual(section.events, [1, 1, 'all'])

  const heart = () => view(first).buttons()[1]
  assert.equal(heart(), 'list__favorite')
  view(first).button('list__favorite').fire('click')
  await nextTick()
  assert.deepEqual([heart(), page.favorites, section.events.length], ['list__unfavorite', { wy_1: true, wy_2: false }, 3])
})

test('the playing song of a section is marked, and its button pauses it', async t => {
  const page = createRecommendPage()
  const section = songSection(t, page, { playing: true, isSongCurrent: ({ id }) => id == page.player.playMusicInfo.musicInfo?.id })
  const state = () => section.items().map(item => [item.hasClass('current'), !!item.find(node => node.hasClass('bars')), view(item).buttons()[0]])
  assert.deepEqual(state(), [[false, false, 'list__play'], [false, false, 'list__play']])
  assert.ok(section.button('player__pause'))

  page.play('wy__style', section.props.songs[1])
  await nextTick()
  assert.deepEqual(state(), [[false, false, 'list__play'], [true, true, 'player__pause']])
  page.player.isPlay.value = false
  await nextTick()
  assert.deepEqual(state()[1], [true, true, 'list__play'], 'it is still the song of the player')
})

test('a cover that does not load gives way to a record, until the song has another one', async t => {
  const page = createRecommendPage()
  const section = songSection(t, page)
  const covers = () => section.items().map(item => item.find(node => node.type == 'img')?.props.src)
  assert.deepEqual(covers(), ['wy_1.jpg', 'wy_2.jpg'])
  section.items()[0].find(node => node.type == 'img').fire('error')
  await nextTick()
  assert.deepEqual(covers(), [undefined, 'wy_2.jpg'])
  section.props.songs = [{ ...song('wy_1'), meta: { picUrl: 'new.jpg' } }]
  await nextTick()
  assert.deepEqual(covers(), ['new.jpg'])
})

test('a feature card opens with a click anywhere on it, and its play button only plays', async t => {
  const page = createRecommendPage()
  const { default: FeatureCards } = page.modules['./components/FeatureCards.vue']
  const events = []
  const state = reactive({ playing: false, loading: false })
  const { root, unmount } = page.mount({
    render: () => h(FeatureCards, {
      cards: [{ id: 'daily', name: 'Daily', img: '', desc: '', author: 'Kite' }],
      isCardPlaying: () => state.playing,
      isCardLoading: () => state.loading,
      getCardPlayLabel: ({ name }) => `${state.playing ? 'Pause' : 'Play'} ${name}`,
      onOpen: ({ id }) => events.push(`open ${id}`),
      onTogglePlay: ({ id }) => events.push(`play ${id}`),
    }),
  })
  t.after(unmount)
  const cards = view(root)
  assert.match(cards.items()[0].textContent, /Daily.*Kite/, 'who it is by, for want of a description')
  cards.items()[0].fire('click')
  cards.button('Daily').fire('click')
  cards.button('Play Daily').fire('click')
  assert.deepEqual(events, ['open daily', 'open daily', 'play daily'])

  const icon = () => cards.buttons().map(name => cards.button(name))[0].find(node => node.type == 'i').props.name
  assert.equal(icon(), 'ui-play')
  state.loading = true
  await nextTick()
  assert.deepEqual([icon(), cards.button('Play Daily').props.disabled], ['ui-disc', true])
  Object.assign(state, { loading: false, playing: true })
  await nextTick()
  assert.deepEqual([icon(), cards.button('Pause Daily').props.disabled], ['ui-pause', false])
})

test('the login dialog says how far it is, and keeps its code while it fades out', async t => {
  const page = createRecommendPage()
  const dialog = show(t, page, 'CommonQrLoginModal', { show: true, title: 'Login', instruction: 'Scan it', code: '', status: 'Creating', loading: true })
  assert.deepEqual([dialog.find('img'), dialog.find('i').props.name, dialog.button('qr_login__refresh').props.disabled], [null, 'ui-disc', true])

  Object.assign(dialog.props, { status: 'Failed', loading: false })
  await nextTick()
  assert.deepEqual([dialog.find('i').props.name, dialog.has('Failed')], ['ui-warning', true])
  dialog.button('qr_login__refresh').fire('click')

  Object.assign(dialog.props, { code: 'code.png', status: 'Waiting' })
  await nextTick()
  const load = dialog.find('img').fire('load')
  dialog.find('dialog').fire('close')
  assert.deepEqual(dialog.events, [['refresh'], ['qr-load', load], ['close']])

  const code = dialog.find('img')
  Object.assign(dialog.props, { show: false, code: '' })
  await nextTick()
  assert.equal(code.props.src, 'code.png')
  dialog.props.show = true
  await nextTick()
  assert.equal(dialog.find('img'), null, 'the next login starts without the old code')
})

test('covers are asked for in the size they are shown in, where their server can do that', () => {
  const { getCoverThumbnail } = loadModule(path.join(renderer, 'utils/coverThumbnail.ts'))
  assert.equal(getCoverThumbnail('https://p1.music.126.net/a==/1.jpg'), 'https://p1.music.126.net/a==/1.jpg?param=300y300')
  assert.equal(getCoverThumbnail('http://p2.music.126.net/a==/1.jpg', 'row'), 'http://p2.music.126.net/a==/1.jpg?param=150y150')
  assert.equal(getCoverThumbnail('https://p1.music.126.net/a==/1.jpg?param=130y130'), 'https://p1.music.126.net/a==/1.jpg?param=130y130')
  assert.equal(getCoverThumbnail('https://y.gtimg.cn/music/photo_new/T002R500x500M000abc.jpg'), 'https://y.gtimg.cn/music/photo_new/T002R300x300M000abc.jpg')
  assert.equal(getCoverThumbnail('https://y.gtimg.cn/music/photo_new/T001R800x800M000abc.jpg?max_age=1', 'row'), 'https://y.gtimg.cn/music/photo_new/T001R150x150M000abc.jpg?max_age=1')
  assert.equal(getCoverThumbnail('https://imge.kugou.com/stdmusic/240/1.jpg'), 'https://imge.kugou.com/stdmusic/240/1.jpg')
  assert.equal(getCoverThumbnail('data:image/png;base64,AA'), 'data:image/png;base64,AA')
  assert.deepEqual([getCoverThumbnail(null), getCoverThumbnail(undefined), getCoverThumbnail('')], ['', '', ''])
})

test('the card of a playlist opens and plays it on its own platform', async t => {
  const page = createRecommendPage()
  const { default: PlaylistCard } = page.modules['@renderer/views/songList/PlaylistCard.vue']
  const lists = [playlist('1', 'wy', { img: 'https://p1.music.126.net/a==/1.jpg' }), playlist('1', 'tx'), playlist('1', 'kg')]
  const { root, unmount } = page.mount({ render: () => lists.map(item => h(PlaylistCard, { playlist: item, desc: 'Kite', count: '3021' })) })
  t.after(unmount)
  const cards = view(root).cards()
  assert.deepEqual([cards[0].props.img, cards[0].props.desc, cards[0].props.count], ['https://p1.music.126.net/a==/1.jpg?param=300y300', 'Kite', '3021'])

  for (const card of cards) card.fire('open')
  assert.deepEqual(page.routes.map(({ path: to, query }) => [to, query.source, query.id, query.name, query.fromName]), ['wy', 'tx', 'kg'].map(source => ['/songList/detail', source, '1', 'List 1', 'Page']))
  assert.equal(page.routes[0].query.picUrl, 'https://p1.music.126.net/a==/1.jpg', 'its page has room for the whole picture')

  cards[1].fire('play')
  await nextTick()
  assert.deepEqual(page.player.calls, [['playlist', 'tx', '1']])
  assert.deepEqual(cards.map(({ props }) => [props.playing, props.playLabel]), [[false, 'list__play'], [true, 'player__pause'], [false, 'list__play']])
})

test('one set of songs can follow another in the temporary list, and only the last one counts as playing', () => {
  const state = loadModule(path.join(renderer, 'store/list/state.ts'), { '@common/utils/vueTools': vue, '@renderer/store/list/listManage': {} })
  const playInfo = reactive({ playerListId: 'temp' })
  const daily = loadModule(path.join(renderer, 'store/dailyRecommend/state.ts'), {
    '@common/constants': { LIST_IDS: { TEMP: 'temp' } },
    '@common/utils/vueTools': vue,
    '@renderer/store/list/state': state,
    '@renderer/store/player/state': { playInfo },
  })
  state.tempListMeta.id = daily.DAILY_RECOMMEND_TEMP_LIST_ID
  assert.equal(daily.isDailyRecommendPlayingList.value, true)
  state.tempListMeta.id = 'wy__home_style_songs'
  assert.equal(daily.isDailyRecommendPlayingList.value, false, 'the player stays on the temporary list')
})
