// 一起听的面板：挂载真正的组件，点按钮、填表单，看发出去的操作和显示的内容
const assert = require('node:assert/strict')
const path = require('node:path')
const { describe, it } = require('node:test')
const vue = require('vue')
const loadTsModule = require('../scripts/test-utils/load-ts-module')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const { mountNodes } = require('../scripts/test-utils/mount-nodes')
const createPartyStore = require('./test-utils/party-store')

const { h } = vue
const renderer = path.resolve(__dirname, '../src/renderer')
const load = (file, mocks) => loadVueSfc(path.join(renderer, 'components', file), {
  '@common/utils/vueTools': vue, '@common/utils/electron': {}, ...mocks,
}).default

const Modal = {
  props: ['show', 'title'],
  setup: (props, { slots }) => () => props.show ? h('section', [slots.default(), h('footer', slots.footer?.())]) : null,
}
const components = {
  MaterialModal: Modal,
  BaseInput: load('base/Input.vue'),
  BaseCheckbox: load('base/Checkbox.vue'),
  SvgIcon: { render: () => h('i') },
}

const song = id => ({ id, source: 'kw', name: `歌${id}`, singer: '歌手', interval: '04:00' })
const createRoom = ({ playback, settings, ...rest } = {}) => ({
  roomId: 'room',
  roomCode: 'ABCD',
  name: '周末',
  ownerClientId: 'me',
  members: [
    { clientId: 'me', displayName: '小明', deviceName: '电脑', isOnline: true, isHost: true },
    { clientId: 'you', displayName: '小红', deviceName: '手机', isOnline: true, isHost: false },
  ],
  settings: { controlMode: 'all', maxMembers: 8, hasPassword: false, ...settings },
  revision: 1,
  playback: {
    currentMusic: null, currentIndex: -1, queue: [], playing: false, waiting: false, nextIndex: -1, songVersion: 1, operator: null, ...playback,
  },
  ...rest,
})
const withQueue = (ids, playback) => createRoom({
  playback: {
    queue: ids.map(id => ({ id, musicInfo: song(id), requestedBy: { displayName: '小红' } })), currentMusic: song(ids[0]), currentIndex: 0, nextIndex: 1, playing: true, ...playback,
  },
})
/** 我是普通成员 */
const asGuest = room => ({
  ...room, ownerClientId: 'you', members: room.members.map(member => ({ ...member, isHost: member.clientId == 'you' })),
})

const open = (t, { room = null, isConnected = true, playing = null } = {}) => {
  const store = createPartyStore()
  const calls = []
  const answers = { confirm: true, error: null, room: undefined }
  store.party.isShowModal = true
  store.setPartyState({ room, selfClientId: 'me', isConnected })
  Object.assign(store.partyPlayer, {
    enter: async request => request(),
    update() {},
    resume: () => { calls.push(['resume']) },
    playQueueItem: index => { calls.push(['play', index]) },
  })
  const actions = loadTsModule(path.join(renderer, 'core/party.ts'), {
    '@common/utils/electron': { clipboardWriteText: text => { calls.push(['copy', text]) } },
    '@renderer/store/party': store,
    '@renderer/store/player/state': { playbackNotice: { value: '' } },
    '@renderer/utils/ipc': {
      async sendPartyAction({ action, data }) {
        calls.push(data === undefined ? [action] : [action, JSON.parse(JSON.stringify(data))])
        if (answers.error) throw new Error(answers.error)
        return { room: answers.room === undefined ? store.party.room : answers.room, selfClientId: 'me', isConnected: true }
      },
    },
  })
  const { root, unmount } = mountNodes(load('layout/PartyModal.vue', {
    '@common/party/room': loadTsModule(path.join(renderer, '../common/party/room.ts')),
    '@renderer/core/party': actions,
    '@renderer/plugins/Dialog': { dialog: { confirm: async() => answers.confirm } },
    '@renderer/store/player/state': { playMusicInfo: { musicInfo: playing } },
    '@renderer/store/party': store,
  }), {}, app => { for (const [name, component] of Object.entries(components)) app.component(name, component) })
  t.after(unmount)

  const settle = async() => { for (let i = 0; i < 20; i++) await Promise.resolve() }
  const buttons = () => root.findAll(node => node.type == 'button')
  const getLabel = node => node.label ?? node.textContent.trim()
  const find = (match, name) => {
    const node = root.find(match)
    assert.ok(node, `没有${name}`)
    return node
  }
  return {
    root,
    store,
    answers,
    takeCalls: () => calls.splice(0),
    labels: () => buttons().map(getLabel),
    isDisabled: label => find(node => node.type == 'button' && getLabel(node) == label, label).props.disabled,
    main: () => buttons().filter(node => node.hasClass('primary')).map(getLabel),
    status: () => root.find(node => node.props.role == 'status')?.textContent,
    fields: () => root.findAll(node => node.type == 'input'),
    async click(label, index = 0) {
      root.findAll(node => node.type == 'button' && getLabel(node) == label)[index].fire('click')
      await settle()
    },
    async type(placeholder, text, index = 0) {
      const input = root.findAll(node => node.type == 'input' && node.props.placeholder == placeholder)[index]
      input.value = text
      input.fire('input')
      await settle()
    },
    async check(id, checked = true) {
      const input = find(node => node.props.id == id, id)
      input.checked = checked
      input.fire('input')
      await settle()
    },
    /** 收到房间的新状态 */
    async update(room) {
      store.setPartyState({ room, selfClientId: 'me', isConnected: true })
      await settle()
    },
    async submit(index = 0) {
      root.findAll(node => node.type == 'form')[index].fire('submit')
      await settle()
    },
  }
}

describe('一起听的面板', () => {
  it('没有连上同步服务，或者连的服务不支持一起听，都说得通', async t => {
    const modal = open(t)
    modal.answers.error = 'Sync service is not connected'
    await modal.submit(0)
    assert.equal(modal.status(), '还没有连上支持一起听的同步服务')
  })

  it('创建和加入房间', async t => {
    const modal = open(t)
    assert.deepEqual([modal.main(), modal.isDisabled('加入房间')], [['创建并加入'], true])
    await modal.submit(0)
    assert.deepEqual(modal.takeCalls(), [['create_room', { controlMode: 'all' }]])
    await modal.type('房间名称（可选）', ' 周末 ')
    await modal.type('房间密码（可选）', '1234')
    await modal.check('party_create_host_only')
    await modal.submit(0)
    assert.deepEqual(modal.takeCalls(), [['create_room', { name: '周末', password: '1234', controlMode: 'host' }]])

    await modal.type('房间号', 'lan 2026')
    assert.deepEqual([modal.main(), modal.isDisabled('加入房间')], [['加入房间'], false])
    await modal.submit(1)
    assert.deepEqual([modal.takeCalls(), modal.status()], [[['join_room', { roomCode: 'LAN2026' }]], '已加入房间'])

    modal.answers.error = 'invalid room password'
    await modal.submit(1)
    assert.equal(modal.status(), '房间密码错误')
    modal.answers.error = 'Sync RPC timeout: party_room_join'
    await modal.submit(1)
    assert.equal(modal.status(), '同步服务没有响应，请稍后再试')
  })

  it('一起听队列里的歌可以播放、前移、移除和清空', async t => {
    const modal = open(t, { room: withQueue(['1', '2', '3']), playing: song('now') })
    assert.match(modal.root.textContent, /正在播放：歌1 - 歌手/)
    assert.match(modal.root.textContent, /歌2歌手，由 小红 添加下一首/)
    // 正在放的、下一首再往前移，就算是放过的了
    assert.deepEqual(['1', '2', '3'].map(id => modal.isDisabled(`把《歌${id}》往前移`)), [true, true, false])
    await modal.click('播放《歌3》')
    await modal.click('把《歌3》往前移')
    await modal.click('从一起听队列移除《歌2》')
    await modal.click('清空')
    await modal.click('加入当前歌曲')
    assert.deepEqual(modal.takeCalls(), [
      ['play', 2],
      ['queue_move', { id: '3', position: 1 }],
      ['queue_remove', ['2']],
      ['queue_remove', ['1', '2', '3']],
      ['queue_append', [{ musicInfo: song('now') }]],
    ])
  })

  it('房主可以改设置、移交房主、移出成员和解散房间', async t => {
    const modal = open(t, { room: createRoom({ settings: { hasPassword: true } }) })
    await modal.submit()
    await modal.type('留空则不更换', '5678')
    await modal.check('party_setting_host_only')
    modal.answers.room = createRoom({ settings: { controlMode: 'host', hasPassword: true } })
    await modal.submit()
    await modal.check('party_setting_remove_password')
    await modal.submit()
    assert.deepEqual(modal.takeCalls(), [
      ['update_room', { name: '周末', maxMembers: 8, controlMode: 'all' }],
      ['update_room', { name: '周末', maxMembers: 8, controlMode: 'host', password: '5678' }],
      ['update_room', { name: '周末', maxMembers: 8, controlMode: 'host', password: null }],
    ])
    // 改完的密码不留在框里，下次保存不会再改一遍
    assert.ok(modal.fields().every(node => node.value != '5678'))

    await modal.click('设为房主')
    assert.equal(modal.status(), '小红 现在是房主')
    await modal.click('移出')
    await modal.click('解散房间')
    assert.deepEqual(modal.takeCalls(), [['transfer_owner', 'you'], ['remove_member', 'you'], ['dismiss_room']])
    modal.answers.confirm = false
    await modal.click('移出')
    await modal.click('解散房间')
    assert.deepEqual(modal.takeCalls(), [])
  })

  it('正在填的设置不会被房间的其他变化冲掉', async t => {
    const modal = open(t, { room: createRoom() })
    await modal.type('留空则不设密码', '5678')
    await modal.check('party_setting_host_only')
    await modal.update({ ...withQueue(['1']), revision: 2 })
    await modal.submit()
    assert.deepEqual(modal.takeCalls(), [['update_room', { name: '周末', maxMembers: 8, controlMode: 'host', password: '5678' }]])

    // 保存以后显示房间真正的设置
    modal.answers.room = createRoom({ name: '晚上', settings: { controlMode: 'host', maxMembers: 4 } })
    await modal.submit()
    await modal.type('留空则不设密码', '9999')
    modal.takeCalls()
    // 换了一个房间，之前填的不算
    await modal.update({ ...modal.answers.room, roomId: 'other' })
    await modal.submit()
    assert.deepEqual(modal.takeCalls(), [['update_room', { name: '晚上', maxMembers: 4, controlMode: 'host' }]])
  })

  it('房间没有了，之前操作的结果不再显示', async t => {
    const modal = open(t, { room: createRoom() })
    await modal.click('复制')
    assert.equal(modal.status(), '房间号已复制')
    await modal.update(null)
    assert.equal(modal.status(), undefined)

    await modal.update(createRoom())
    modal.answers.room = null
    await modal.click('退出房间')
    assert.equal(modal.status(), '已退出房间')
  })

  it('仅房主可控时，成员只能看和退出', async t => {
    const room = asGuest(withQueue(['1', '2']))
    room.settings.controlMode = 'host'
    const modal = open(t, { room, playing: song('now') })
    assert.deepEqual(modal.labels(), ['复制', '加入当前歌曲', '退出房间'])
    assert.equal(modal.isDisabled('加入当前歌曲'), true)
    assert.equal(modal.fields().length, 0)
    assert.match(modal.root.textContent, /只有房主能切歌、暂停、拖动进度和改一起听队列/)
    await modal.click('退出房间')
    assert.deepEqual(modal.takeCalls(), [['leave_room']])

    room.playback.queue = []
    await modal.update({ ...room })
    assert.doesNotMatch(modal.root.textContent, /也能把歌加进来/)
  })

  it('断线时说明情况，只能退出', async t => {
    const modal = open(t, { room: withQueue(['1', '2']), playing: song('now'), isConnected: false })
    assert.match(modal.root.textContent, /和同步服务断开了/)
    for (const label of ['清空', '加入当前歌曲', '播放《歌2》', '设为房主', '移出', '保存设置', '解散房间']) assert.equal(modal.isDisabled(label), true, label)
    assert.equal(modal.isDisabled('退出房间'), false)
  })

  it('还没有放过歌的房间里，断线又连上的人是在线', async t => {
    const room = createRoom({ playback: { songVersion: 0 } })
    room.members[1].failedSongVersion = 0
    const modal = open(t, { room })
    assert.match(modal.root.textContent, /小红 手机在线/)
  })

  it('没有跟着放的人可以接着听，别人也看得到他的状态', async t => {
    const room = createRoom({ playback: { currentMusic: song('1'), playing: false, operator: { displayName: '小红' } } })
    room.members[0].isAway = true
    Object.assign(room.members[1], { failedSongVersion: 1 })
    room.members.push({ clientId: 'he', deviceName: '平板', isOnline: false })
    const modal = open(t, { room })
    // 最后操作的人不一定是按暂停的人
    assert.match(modal.root.textContent, /已暂停：歌1 - 歌手/)
    assert.doesNotMatch(modal.root.textContent, /小红 暂停了/)
    assert.match(modal.root.textContent, /小明 我房主电脑没有在听小红 手机这首放不出来.*平板 离线/)
    await modal.click('接着一起听')
    assert.deepEqual(modal.takeCalls(), [['resume']])
  })
})
