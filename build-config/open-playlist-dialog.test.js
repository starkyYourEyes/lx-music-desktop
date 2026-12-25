const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const { mountNodes } = require('../scripts/test-utils/mount-nodes')

const { h, nextTick, reactive } = vue
const dialogPath = path.join(__dirname, '../src/renderer/views/songList/List/components/OpenListModal.vue')

test.beforeEach(() => { global.document = { activeElement: null } })
test.after(() => { delete global.document })

/** The dialog as the sidebar shows it, on the page `route`. What it asks the router for ends up in `visits`. */
const showDialog = (t, route = { path: '/list', query: { id: 'love' } }) => {
  const openSongListInputInfo = { text: '', source: '' }
  const visits = []
  const state = reactive({ visible: false })
  const Dialog = loadVueSfc(dialogPath, {
    vue,
    '@common/utils/vueTools': vue,
    '@common/utils/electron': { openUrl() {} },
    '@common/projectIdentity': { PROJECT_IDENTITY: { repositoryUrl: 'https://example.com' } },
    '@common/utils/vueRouter': {
      useRoute: () => route,
      useRouter: () => ({
        push: to => { visits.push(['push', to]) },
        replace: to => { visits.push(['replace', to]) },
      }),
    },
    '@renderer/store': { sourceNames: vue.ref({ kw: 'Kuwo', kg: 'KuGou', tx: 'QQ', wy: 'NetEase', mg: 'Migu' }) },
    '@renderer/store/songList/state': { sources: ['kw', 'kg', 'tx', 'wy', 'mg'], openSongListInputInfo },
    '@renderer/store/songList/action': { setOpenSongListInputInfo: (text, source) => { Object.assign(openSongListInputInfo, { text, source }) } },
  }).default
  const { root, unmount } = mountNodes({
    render: () => h(Dialog, { modelValue: state.visible, 'onUpdate:model-value': visible => { state.visible = visible } }),
  }, {}, app => {
    app.component('MaterialModal', { props: ['show'], render() { return this.show ? h('section', [this.$slots.default(), this.$slots.footer()]) : null } })
    app.component('BaseSelection', {
      props: ['modelValue', 'list'],
      emits: ['update:modelValue'],
      render() { return h('select', { chosen: this.modelValue, names: this.list.map(item => item.name).join(), onPick: ({ id }) => this.$emit('update:modelValue', id) }) },
    })
    app.component('BaseInput', {
      props: ['modelValue'],
      emits: ['update:modelValue', 'submit'],
      render() { return h('input', { shown: this.modelValue, onType: ({ text }) => this.$emit('update:modelValue', text), onEnter: () => this.$emit('submit') }) },
    })
  })
  t.after(unmount)
  const find = type => root.find(node => node.type == type)
  return {
    state,
    visits,
    find,
    open: async() => {
      state.visible = true
      await nextTick()
    },
    type: async text => {
      find('input').fire('type', { text })
      await nextTick()
    },
    pick: async id => {
      find('select').fire('pick', { id })
      await nextTick()
    },
    platform: () => find('select').props.chosen,
    confirm: () => root.findAll(node => node.type == 'button').at(-1),
  }
}

test('a pasted link chooses its platform by itself', async t => {
  const { open, type, platform, find } = showDialog(t)
  await open()
  assert.equal(find('select').props.names, 'Kuwo,KuGou,QQ,NetEase,Migu')
  const links = {
    wy: ['https://music.163.com/#/playlist?id=2829883282', 'https://y.music.163.com/m/playlist?id=1&creatorId=2', '分享歌单: http://163cn.tv/AbC12 (来自@网易云音乐)'],
    tx: ['https://y.qq.com/n/ryqq/playlist/7217720898', 'https://i.y.qq.com/n2/m/share/details/taoge.html?id=7217720898', 'https://c6.y.qq.com/base/fcgi-bin/u?__=abc'],
    kg: ['https://www.kugou.com/yy/special/single/1067062.html', 'https://t1.kugou.com/abc', 'https://www.kugou.com/songlist/gcid_x/?chl=qq_client'],
    kw: ['http://www.kuwo.cn/playlist_detail/2886046289', 'https://m.kuwo.cn/h5app/playlist/2736267853?t=qqfriend'],
    mg: ['https://music.migu.cn/v3/music/playlist/161044573?page=1', 'https://h5.nf.migu.cn/app/v4/p/share/playlist/index.html?id=184187437'],
  }
  for (const [source, urls] of Object.entries(links)) {
    for (const url of urls) {
      await type(url)
      assert.equal(platform(), source, url)
    }
  }
})

test('an ID or an unknown link leaves the platform as it was chosen', async t => {
  const { open, type, pick, platform } = showDialog(t)
  await open()
  await pick('tx')
  for (const text of ['7217720898', 'https://example.com/playlist?id=1', '163', '']) {
    await type(text)
    assert.equal(platform(), 'tx', text)
  }
  await type('https://music.163.com/playlist?id=1')
  await pick('kg')
  assert.equal(platform(), 'kg', 'the choice of the user is the last word')
})

test('it starts with the platform of the page, and later with the one used last', async t => {
  assert.equal(await (async() => {
    const { open, platform } = showDialog(t, { path: '/songList/list', query: { source: 'mg' } })
    await open()
    return platform()
  })(), 'mg')

  const { state, open, type, pick, platform, confirm } = showDialog(t, { path: '/search', query: { source: 'all' } })
  await open()
  assert.equal(platform(), 'kw', 'a search in all platforms is none of them')
  await pick('wy')
  await type('123')
  confirm().fire('click')
  await nextTick()
  assert.equal(state.visible, false)
  await open()
  assert.equal(platform(), 'wy')
})

test('opening a playlist leaves an empty dialog behind, giving up keeps what was typed', async t => {
  const { state, visits, open, type, pick, platform, find, confirm } = showDialog(t)
  await open()
  assert.equal(confirm().props.disabled, true)
  find('input').fire('enter')
  assert.deepEqual([visits, state.visible], [[], true], 'there is nothing to open yet')

  await type('8')
  await pick('mg')
  state.visible = false
  await nextTick()
  await open()
  assert.deepEqual([find('input').props.shown, platform()], ['8', 'mg'])

  const url = 'https://music.163.com/playlist?id=1'
  await type(url)

  find('input').fire('enter')
  await nextTick()
  assert.deepEqual(visits, [['push', { path: '/songList/detail', query: { source: 'wy', id: url, refresh: 'true' } }]])
  assert.equal(state.visible, false)
  await open()
  assert.equal(find('input').props.shown, '')
})

test('Escape closes the dialog at once, also with a link in its field, and the link is still there the next time', async t => {
  const { state, open, type, platform, find } = showDialog(t)
  await open()
  await type('https://y.qq.com/n/ryqq/playlist/8')
  const input = find('input')
  assert.equal(input.hasClass('ignore-esc'), true, 'elsewhere Escape empties a field, without telling anyone')
  input.fire('keydown', { key: 'Escape', isComposing: true })
  assert.equal(state.visible, true, 'this one belongs to the input method')
  input.fire('keydown', { key: 'Escape' })
  await nextTick()
  assert.equal(state.visible, false)
  await open()
  assert.deepEqual([find('input').props.shown, platform()], ['https://y.qq.com/n/ryqq/playlist/8', 'tx'])
})

test('the keyboard does not go back to the button of the dialog once a playlist is open', async t => {
  const left = []
  global.document = { activeElement: { blur: () => { left.push(state.visible) } } }
  const { state, open, type, find } = showDialog(t)
  await open()
  await type('8')
  assert.deepEqual(left, [])
  find('input').fire('enter')
  assert.deepEqual(left, [true], 'the dialog hands it back only while it is inside')
})

test('a playlist opened on the page of another one takes its place', async t => {
  const { visits, open, type, find } = showDialog(t, { path: '/songList/detail', query: { source: 'kg', id: '5' } })
  await open()
  await type('8')
  find('input').fire('enter')
  assert.deepEqual(visits, [['replace', { path: '/songList/detail', query: { source: 'kg', id: '8', refresh: 'true' } }]])
})
