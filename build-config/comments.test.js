const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const loadModule = require('../scripts/test-utils/load-ts-module')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const { mountNodes } = require('../scripts/test-utils/mount-nodes')

const { h, nextTick, reactive } = vue
const comments = path.resolve(__dirname, '../src/renderer/components/layout/PlayDetail/components/MusicComment')
const stub = name => ({ render() { return h(name, this.$slots.default?.()) } })
const settle = async() => { for (let i = 0; i < 20; i++) await Promise.resolve() }

const CANCELLED = 'cancelled'
/** Every request waits to be answered with `requests[n].resolve()` or `.reject()`. */
const createComments = () => {
  const requests = []
  const request = type => (musicInfo, page, limit) => new Promise((resolve, reject) => {
    requests.push({
      type,
      id: musicInfo.id,
      page,
      limit,
      answer: (total, ...texts) => { resolve({ total, comments: texts.map(text => ({ id: text, text })) }) },
      fail: message => { reject(new Error(message)) },
    })
  })
  const sdk = { getHotComment: request('hot'), getComment: request('new') }
  const useComments = loadModule(path.join(comments, 'useComments.ts'), {
    '@common/utils/vueTools': vue,
    '@renderer/utils': { toOldMusicInfo: musicInfo => musicInfo },
    '@renderer/utils/musicSdk': { __esModule: true, default: { wy: { comment: sdk }, kw: { comment: sdk }, mf: {} } },
    '@renderer/utils/message': { requestMsg: { cancelRequest: CANCELLED } },
  }).default
  return { ...useComments(), requests }
}
const texts = list => list.comments.map(comment => comment.text)

test('the first page of both kinds of comments loads, and then the page that is asked for', async() => {
  const { lists, requests, load, showComments } = createComments()
  showComments({ id: 'a', source: 'wy' })
  assert.deepEqual(requests.map(({ type, id, page, limit }) => [type, id, page, limit]), [['hot', 'a', 1, 20], ['new', 'a', 1, 20]])
  assert.ok(lists.hot.isLoading && lists.new.isLoading)
  requests[0].answer(45, 'hot 1')
  requests[1].answer(900, 'new 1')
  await settle()
  assert.deepEqual([texts(lists.hot), lists.hot.total, lists.hot.isLoading], [['hot 1'], 45, false])

  const loading = load('new', 7)
  assert.deepEqual([lists.new.page, lists.new.nextPage], [1, 7], 'the old page stays until the new one is there')
  assert.deepEqual(texts(lists.new), ['new 1'])
  requests[2].answer(900, 'new 7')
  await loading
  assert.deepEqual([lists.new.page, texts(lists.new)], [7, ['new 7']])
})

test('a request is repeated twice before it counts as failed, and the failed page can be asked for again', async t => {
  t.mock.method(console, 'log', () => {})
  const { lists, requests, load, showComments } = createComments()
  showComments({ id: 'a', source: 'wy' })
  const hot = () => requests.filter(request => request.type == 'hot')
  for (let i = 0; i < 3; i++) {
    assert.equal(lists.hot.isLoadError, false)
    hot()[i].fail('timeout')
    await settle()
  }
  assert.equal(hot().length, 3)
  assert.deepEqual([lists.hot.isLoadError, lists.hot.isLoading, lists.hot.nextPage], [true, false, 1])

  const loading = load('hot', lists.hot.nextPage)
  assert.deepEqual([lists.hot.isLoadError, lists.hot.isLoading], [false, true])
  hot()[3].fail(CANCELLED)
  await loading
  assert.equal(hot().length, 4, 'a cancelled request is not repeated')
})

test('late comments on another song are not shown', async() => {
  const { lists, requests, showComments } = createComments()
  showComments({ id: 'a', source: 'wy' })
  requests[0].answer(3, 'on a')
  await settle()
  assert.deepEqual(texts(lists.hot), ['on a'])

  showComments({ id: 'b', source: 'kw' })
  assert.deepEqual([texts(lists.hot), lists.hot.total], [[], 0], 'nothing of the other song stays')
  requests[1].answer(9, 'new on a')
  await settle()
  assert.deepEqual(texts(lists.new), [])
  assert.equal(lists.new.isLoading, true, 'its own request is still on its way')
  requests[3].answer(1, 'new on b')
  await settle()
  assert.deepEqual(texts(lists.new), ['new on b'])
})

test('refreshing keeps the comments that are there until the new ones come', async() => {
  const { lists, requests, showComments } = createComments()
  const song = { id: 'a', source: 'wy' }
  showComments(song)
  requests[0].answer(3, 'old')
  await settle()
  showComments(song)
  assert.deepEqual([texts(lists.hot), lists.hot.isLoading], [['old'], true])
})

test('local songs, sources without comments and no song at all ask for nothing', () => {
  const { isAvailable, requests, song, showComments } = createComments()
  for (const musicInfo of [{ id: 'a', source: 'local' }, { id: 'b', source: 'mf' }, { id: 'c', source: 'unknown' }, null]) {
    showComments(musicInfo)
    assert.equal(isAvailable.value, false)
    assert.equal(song.value, musicInfo)
  }
  showComments({ progress: 100, metadata: { musicInfo: { id: 'd', source: 'local' } } })
  assert.equal(song.value.id, 'd', 'a download stands for its song')
  assert.deepEqual(requests, [])
})

test('a page of comments says what is the matter and offers to try again', async t => {
  const CommentPage = loadVueSfc(path.join(comments, 'CommentPage.vue'), {
    '@common/utils/vueTools': vue,
    './CommentFloor.vue': stub('floor'),
  }).default
  const list = reactive({ comments: [], total: 0, limit: 20, page: 1, nextPage: 3, isLoading: true, isLoadError: false })
  const loads = []
  const { root, unmount } = mountNodes(CommentPage, { list, onLoad: page => loads.push(page) }, app => {
    app.component('CommonEmptyState', { props: ['message'], render() { return h('empty', [this.message, this.$slots.default?.()]) } })
    app.component('BaseBtn', { render() { return h('button', this.$slots.default()) } })
    app.component('MaterialPagination', stub('pagination'))
  })
  t.after(unmount)
  const message = () => root.find(node => node.type == 'empty')?.textContent.trim()
  assert.equal(message(), 'comment__loading')

  Object.assign(list, { isLoading: false, isLoadError: true })
  await nextTick()
  assert.match(message(), /^comment__load_error/)
  root.find(node => node.type == 'button').fire('click')
  assert.deepEqual(loads, [3])

  list.isLoadError = false
  await nextTick()
  assert.equal(message(), 'comment__no_content')

  Object.assign(list, { comments: [{ id: 1, text: 'a' }], total: 60 })
  const page = root.children[0]
  page.scrollTop = 500
  await nextTick()
  assert.equal(message(), undefined)
  assert.equal(page.scrollTop, 0, 'another page is read from its beginning')
  assert.equal(root.find(node => node.type == 'floor').props.comments.length, 1)
  assert.equal(root.find(node => node.type == 'pagination').props.count, 60)
})

test('a comment without a picture of its writer, or with a broken one, shows an icon', async t => {
  const CommentFloor = loadVueSfc(path.join(comments, 'CommentFloor.vue'), { '@common/utils/vueTools': vue }).default
  const { root, unmount } = mountNodes(CommentFloor, {
    comments: [
      { id: 1, userName: 'a', text: 'x', avatar: 'a.jpg', likedCount: 0 },
      { id: 2, userName: 'b', text: 'y', avatar: '', likedCount: null, reply: [{ id: 3, userName: 'c', text: 'z' }] },
    ],
  }, app => {
    app.component('SvgIcon', { props: ['name'], render() { return h('icon', { name: this.name }) } })
  })
  t.after(unmount)
  const icons = () => root.findAll(node => node.type == 'icon').map(node => node.props.name)
  assert.deepEqual(root.findAll(node => node.type == 'img').map(node => node.props.src), ['a.jpg'])
  assert.deepEqual(icons(), ['ui-thumb-up', 'ui-user', 'ui-user'], 'one for b, one for the reply of c')

  root.find(node => node.type == 'img').fire('error')
  await nextTick()
  assert.equal(root.find(node => node.type == 'img'), null)
  assert.deepEqual(icons(), ['ui-user', 'ui-thumb-up', 'ui-user', 'ui-user'])
})
