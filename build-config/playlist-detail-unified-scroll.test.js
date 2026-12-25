const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const { renderToString } = require('@vue/server-renderer')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const { classNames, mountNodes } = require('../scripts/test-utils/mount-nodes')
const { registerSongList, useI18n } = require('../scripts/test-utils/song-list-components')

const { createSSRApp, defineComponent, h, nextTick, reactive, ref } = vue
const detailPath = path.join(__dirname, '../src/renderer/views/songList/Detail/index.vue')

const loadDetail = ({ listDetailInfo, userLists = [], playState = ref('none') }) => {
  const calls = { loads: [], plays: [], collects: [], visible: [], leaves: [] }
  const Detail = loadVueSfc(detailPath, {
    '@common/utils/vueTools': vue,
    '@renderer/plugins/i18n': { useI18n },
    '@renderer/store/list/state': { userLists },
    '@renderer/store/songList/state': { listDetailInfo },
    '@renderer/store/songList/action': {
      clearListDetail() {},
      setVisibleListDetail: visible => { calls.visible.push(visible) },
    },
    '@renderer/router': { unlessOutdated: guard => guard },
    '@common/utils/vueRouter': {
      useRouter: () => ({
        back: () => { calls.leaves.push('one step back') },
        replace: async({ name }) => { calls.leaves.push(name) },
      }),
    },
    '@renderer/store/qqMusic': {
      isLoggedIn: ref(false),
      profile: ref(null),
    },
    '../usePlaylistPlayback': {
      usePlaylistPlayback: () => ({
        getPlayState: () => playState.value,
        togglePlaylist: async(...args) => { calls.plays.push(args) },
      }),
    },
    './action': {
      addSongListDetail: async(...args) => { calls.collects.push(args) },
      getTempListId: (id, source) => `${source}__${id}`,
    },
    './useList': () => ({
      listRef: ref(null),
      listDetailInfo,
      getListData: async(...args) => { calls.loads.push(args) },
      handlePlayList() {},
    }),
    './useKeyBack': () => {},
    './useQQDailyRecommendAccount': {
      useQQDailyRecommendDetailAccount() {},
      useQQDailyRecommendDetailCover: () => ref('cover.jpg'),
    },
    '@renderer/store/qqDailyRecommend/state': {
      QQ_DAILY_RECOMMEND_LIST_ID: 'qq_daily_30',
    },
  }).default
  return { Detail, calls }
}

const createListDetailInfo = more => reactive({
  id: 'playlist-id',
  source: 'kw',
  page: 1,
  limit: 30,
  total: 1,
  list: [{ id: 'song-id' }],
  noItemLabel: '',
  info: {
    name: 'My Playlist',
    desc: 'Playlist Description',
    img: 'cover.jpg',
  },
  ...more,
})

const open = async(Detail, query) => {
  const previous = global.window
  global.window = { lx: { songListInfo: {} } }
  try {
    await Detail.beforeRouteEnter({ path: '/songList/detail', query }, {}, () => {})
  } finally { global.window = previous }
}

test('playlist detail renders its metadata inside the online list scroll header', async() => {
  const { Detail } = loadDetail({ listDetailInfo: createListDetailInfo() })
  await open(Detail, { source: 'kw', id: 'playlist-id' })

  const observed = { sourceTag: false, confirmListPlay: false, loadPageForLocate: null }
  const MaterialOnlineList = defineComponent({
    inheritAttrs: false,
    props: {
      sourceTag: {
        type: Boolean,
        default: false,
      },
      confirmListPlay: Boolean,
      loadPageForLocate: Function,
    },
    setup(props, { slots }) {
      observed.sourceTag = props.sourceTag
      observed.confirmListPlay = props.confirmListPlay
      observed.loadPageForLocate = props.loadPageForLocate
      return () => h('main', { class: 'online-scroll-root' }, [
        ...(slots.header?.() ?? []),
        h('div', { class: 'song-list-marker' }, 'Song Rows'),
      ])
    },
  })
  const app = createSSRApp({ render: () => h(Detail) })
  app.config.globalProperties.$style = classNames
  app.config.globalProperties.$t = key => key
  registerSongList(app)
  app.component('SvgIcon', { render: () => h('i') })
  app.component('MaterialOnlineList', MaterialOnlineList)

  const html = await renderToString(app)
  const scrollRoot = html.indexOf('<main class="online-scroll-root">')
  const playlistName = html.indexOf('My Playlist')
  const songRows = html.indexOf('Song Rows')
  const scrollRootEnd = html.indexOf('</main>', scrollRoot)

  assert.ok(scrollRoot > -1)
  assert.ok(scrollRoot < playlistName)
  assert.ok(playlistName < songRows)
  assert.ok(songRows < scrollRootEnd)
  assert.equal((html.match(/<h2/g) ?? []).length, 1)
  assert.equal(observed.sourceTag, true)
  assert.equal(observed.confirmListPlay, true)
  assert.equal(typeof observed.loadPageForLocate, 'function')
})

const mountDetail = async(t, options, query) => {
  const { Detail, calls } = loadDetail(options)
  await open(Detail, query)
  const { root, unmount } = mountNodes(Detail, {}, app => {
    registerSongList(app)
    app.component('SvgIcon', { props: ['name'], render() { return h('i', { name: this.name }) } })
    app.component('MaterialOnlineList', {
      emits: ['togglePage', 'retry'],
      render() { return h('main', { onPage: ({ page }) => this.$emit('togglePage', page), onRetry: () => this.$emit('retry') }, this.$slots.header()) },
    })
  })
  t.after(unmount)
  const button = label => root.find(node => node.type == 'button' && node.textContent.trim() == label)
  return { Detail, calls, root, button, list: root.find(node => node.type == 'main'), title: () => root.find(node => node.type == 'h2').textContent }
}

test('a playlist has its own name while it loads, not what the page showed before', async t => {
  const listDetailInfo = createListDetailInfo({ id: 'another', noItemLabel: 'list__loading' })
  const { title, root, button } = await mountDetail(t, { listDetailInfo }, { source: 'tx', id: '7', name: 'Late night radio' })
  assert.equal(title(), 'Late night radio')
  assert.doesNotMatch(root.textContent, /Playlist Description|list_profile__song_count/)
  assert.equal(button('list_profile__play_all').props.disabled, true)

  Object.assign(listDetailInfo, { id: '7', noItemLabel: '', total: 230, info: { name: 'Late Night Radio', desc: 'For the night', author: 'Kite' } })
  await nextTick()
  assert.equal(title(), 'Late Night Radio')
  assert.match(root.textContent, /Kite.*list_profile__song_count.*For the night/)
  assert.equal(button('list_profile__play_all').props.disabled, false)
})

test('playing starts at the first song of the playlist, also from a later page', async t => {
  const listDetailInfo = createListDetailInfo({ id: '7', source: 'tx', total: 90 })
  const playState = ref('none')
  const { calls, button } = await mountDetail(t, { listDetailInfo, playState }, { source: 'tx', id: '7' })
  button('list_profile__play_all').fire('click')
  listDetailInfo.page = 2
  button('list_profile__play_all').fire('click')
  assert.deepEqual(calls.plays, [['7', 'tx', [{ id: 'song-id' }]], ['7', 'tx', undefined]])

  playState.value = 'playing'
  await nextTick()
  assert.ok(button('player__pause'))
  playState.value = 'paused'
  await nextTick()
  assert.ok(button('list_profile__resume'))
})

test('trying again loads the page that failed', async t => {
  const listDetailInfo = createListDetailInfo({ id: '7', source: 'tx', total: 90 })
  const { calls, list } = await mountDetail(t, { listDetailInfo }, { source: 'tx', id: '7' })
  list.fire('page', { page: 3 })
  Object.assign(listDetailInfo, { id: '', page: 1, noItemLabel: 'list__load_failed' })
  list.fire('retry')
  assert.deepEqual(calls.loads.map(([source, id, page]) => [source, id, page]), [['tx', '7', 1], ['tx', '7', 3], ['tx', '7', 3]])
})

test('the heart is filled for a playlist that is in the sidebar already', async t => {
  const heart = async userLists => {
    const { root, calls, button } = await mountDetail(t, { listDetailInfo: createListDetailInfo({ id: '7', source: 'tx' }), userLists }, { source: 'tx', id: '7' })
    button('list__collect').fire('click')
    assert.deepEqual(calls.collects, [['7', 'tx', 'My Playlist']])
    return root.findAll(node => node.type == 'i').map(node => node.props.name).find(name => name.startsWith('ui-heart'))
  }
  assert.equal(await heart([]), 'ui-heart')
  assert.equal(await heart([{ id: 'platform:qq:1', source: 'tx', sourceListId: '7' }]), 'ui-heart', 'the account has it, the user\'s own lists do not')
  assert.equal(await heart([{ id: 'tx_7', source: 'tx', sourceListId: '7' }]), 'ui-heart-fill')
})

test('only going to the list of playlists ends the visit of a playlist', async() => {
  const { Detail, calls } = loadDetail({ listDetailInfo: createListDetailInfo() })
  await open(Detail, { source: 'kw', id: 'playlist-id' })
  assert.deepEqual(calls.visible, [true])
  Detail.beforeRouteLeave({ path: '/search' })
  assert.deepEqual(calls.visible, [true])
  Detail.beforeRouteLeave({ path: '/songList/list' })
  assert.deepEqual(calls.visible, [true, false])
})

test('Back leads to where the playlist was opened, not to where an earlier one was', async t => {
  const page = await mountDetail(t, { listDetailInfo: createListDetailInfo({ id: '7', source: 'tx' }) }, { source: 'tx', id: '7' })
  const previous = global.window
  global.window = { lx: { songListInfo: { fromName: '' } } }
  t.after(() => { global.window = previous })
  const visit = async(hook, from, query) => {
    await page.Detail[hook]({ path: '/songList/detail', query: { source: 'tx', id: '7', ...query } }, { path: from }, () => {})
  }
  const goBack = () => {
    page.button('back').fire('click')
    return page.calls.leaves.at(-1)
  }

  await visit('beforeRouteEnter', '/recommend', { fromName: 'Recommend' })
  assert.equal(goBack(), 'Recommend')
  await visit('beforeRouteUpdate', '/songList/detail', { id: '8' })
  assert.equal(goBack(), 'Recommend', 'another one opened in its place leaves the same way')
  await visit('beforeRouteEnter', '/list')
  assert.equal(goBack(), 'one step back', 'opened from the sidebar or by another program')
})
