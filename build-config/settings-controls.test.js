const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const loadTsModule = require('../scripts/test-utils/load-ts-module')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const { mountNodes } = require('../scripts/test-utils/mount-nodes')

const { h, nextTick, reactive, ref } = vue
const src = path.resolve(__dirname, '../src')
const loadModule = (file, mocks) => loadTsModule(path.join(src, file), mocks)
const loadComponent = (file, mocks) => loadVueSfc(path.join(src, 'renderer/views/Setting/components', file), { vue, '@common/utils/vueTools': vue, ...mocks }).default

const constants = loadModule('common/constants.ts')
const errorMessage = loadModule('renderer/utils/errorMessage.ts')
const featurePolicy = loadModule('common/performance/featurePolicy.ts')
const settingsDraft = loadModule('common/performance/settingsDraft.ts')
const i18n = { useI18n: () => key => key }

const isType = type => node => node.type == type
const settle = async(times = 6) => { for (let i = 0; i < times; i++) await nextTick() }

const show = (t, component, props = {}, slots = {}) => {
  const { root, unmount } = mountNodes({ render: () => h(component, props, slots) }, {}, app => {
    app.component('SvgIcon', { props: ['name'], render() { return h('i', { name: this.name }) } })
    app.component('BaseBtn', { render() { return h('button', this.$slots.default?.()) } })
    app.component('RouterLink', { render() { return h('a', this.$slots.default?.()) } })
  })
  t.after(unmount)
  const buttons = () => root.findAll(isType('button'))
  const button = text => buttons().find(node => [node.textContent.trim(), node.label].includes(text))
  return { root, buttons, button, has: text => root.textContent.includes(text) }
}

const recorder = names => {
  const events = []
  const listeners = Object.fromEntries(names.map(name => [`on${name[0].toUpperCase()}${name.slice(1)}`, (...args) => { events.push([name, ...args]) }]))
  return { events, listeners }
}

test('a theme is chosen with a click, and changed with its pencil or the right mouse button', t => {
  const { events, listeners } = recorder(['select', 'edit', 'contextmenu'])
  const calls = () => events.splice(0).map(([name]) => name)
  const { root, buttons, button } = show(t, loadComponent('ThemeOption.vue'), { name: 'Ink', active: true, editLabel: 'Edit theme', ...listeners })

  assert.equal(button('Ink').props['aria-pressed'], true)
  button('Ink').fire('click')
  assert.deepEqual(calls(), ['select'])
  button('Edit theme').fire('click')
  assert.deepEqual(calls(), ['edit'])
  buttons()[0].fire('contextmenu')
  assert.deepEqual(calls(), ['contextmenu'])
  assert.equal(root.children[0].type, 'li')
})

test('a theme that cannot be changed has no pencil', t => {
  const { buttons, button } = show(t, loadComponent('ThemeOption.vue'), { name: 'Green' })
  assert.equal(buttons().length, 1)
  assert.equal(button('Green').props['aria-pressed'], false)
})

test('in a list with an order the ends cannot move further out', t => {
  const { events, listeners } = recorder(['move', 'remove'])
  const items = [{ id: 'a', name: 'First', note: 'Note' }, { id: 'b', name: 'Second' }, { id: 'c', name: 'Third' }]
  const { root, buttons } = show(t, loadComponent('common/OrderList.vue'), { items, removable: true, ...listeners })

  const rows = root.findAll(isType('li'))
  assert.deepEqual(rows.map(row => row.textContent), ['1FirstNote', '2Second', '3Third'])
  const labels = ['setting__order_move_up', 'setting__order_move_down', 'setting__order_remove']
  assert.deepEqual(buttons().map(node => node.label), [...labels, ...labels, ...labels])
  assert.deepEqual(buttons().map(node => !!node.props.disabled), [true, false, false, false, false, false, false, true, false])
  for (const node of rows[1].findAll(isType('button'))) node.fire('click')
  assert.deepEqual(events, [['move', 'b', -1], ['move', 'b', 1], ['remove', 'b']])
})

test('a list whose entries always stay has no buttons to remove them', t => {
  const { buttons } = show(t, loadComponent('common/OrderList.vue'), { items: [{ id: 'a', name: 'Only' }] })
  assert.deepEqual(buttons().map(node => [node.label, node.props.disabled]), [['setting__order_move_up', true], ['setting__order_move_down', true]])
})

const tag = (categoryId, tagId, tagName, categoryName) => ({ categoryId, tagId, tagName, categoryName })
const CATEGORIES = [
  { categoryId: 1, categoryName: 'Style', tags: [tag(1, 11, 'Folk', 'Style'), tag(1, 12, 'Rock', 'Style')] },
  { categoryId: 2, categoryName: 'Mood', tags: [tag(2, 21, 'Quiet', 'Mood')] },
]

const showRecommend = (t, { loggedIn = true, load = async() => CATEGORIES, tagKeys = null } = {}) => {
  const appSetting = reactive({
    'recommend.qqGuessLikeApiVersion': 'new',
    'recommend.homeSectionOrder': [...constants.RECOMMEND_HOME_SECTION_IDS],
    'recommend.dailySongCategoryTagKeys': tagKeys,
  })
  const isLoggedIn = ref(loggedIn)
  const calls = []
  const SettingRow = loadComponent('common/SettingRow.vue')
  const page = show(t, loadComponent('SettingRecommend.vue', {
    '@common/constants': constants,
    '@common/utils/neteaseDailySongCategory': loadModule('common/utils/neteaseDailySongCategory.ts'),
    '@renderer/plugins/i18n': i18n,
    '@renderer/store/setting': { appSetting, updateSetting: patch => { Object.assign(appSetting, patch) } },
    '@renderer/store/netease': { isLoggedIn },
    '@renderer/utils/errorMessage': errorMessage,
    '@renderer/utils/ipc': { getNeteaseDailySongCategories: async() => { calls.push('load'); return load(calls.length) } },
    '@renderer/utils/recommendSectionOrder': loadModule('renderer/utils/recommendSectionOrder.ts', { '@common/constants': constants }),
    './common/SettingGroup.vue': { __esModule: true, default: loadComponent('common/SettingGroup.vue') },
    './common/SettingRow.vue': { __esModule: true, default: SettingRow },
    './common/SettingSegmented.vue': { __esModule: true, default: loadComponent('common/SettingSegmented.vue') },
    './common/FeatureStatusRow.vue': { __esModule: true, default: { render: () => null } },
    './common/OrderList.vue': { __esModule: true, default: loadComponent('common/OrderList.vue') },
  }))
  const chosen = () => page.buttons().filter(node => node.props['aria-pressed']).map(node => node.textContent.trim())
  return { ...page, appSetting, isLoggedIn, calls, chosen }
}

test('without a login the tags of the daily songs say what is missing, and come after it', async t => {
  const { has, button, calls, isLoggedIn, chosen } = showRecommend(t, { loggedIn: false })
  await settle()
  assert.deepEqual(calls, [])
  assert(has('setting__recommend_daily_song_category_login'))
  assert(!has('setting__recommend_daily_song_category_selected'))

  isLoggedIn.value = true
  await nextTick()
  assert(has('setting__recommend_daily_song_category_loading'))
  await settle()
  assert.deepEqual(calls, ['load'])
  assert(!has('setting__recommend_daily_song_category_login'))
  assert(button('Quiet'))
  assert.deepEqual(chosen(), ['Folk', 'Rock'], 'the first category is the default')
})

test('tags that did not load can be asked for again', async t => {
  const { has, button, calls } = showRecommend(t, { load: async count => { if (count == 1) throw new Error('network is down'); return CATEGORIES } })
  await settle()
  assert(has('setting__recommend_daily_song_category_failed'))
  assert(has('network is down'))
  assert(!button('Folk'))

  button('retry').fire('click')
  await settle()
  assert.deepEqual(calls, ['load', 'load'])
  assert(!has('setting__recommend_daily_song_category_failed'))
  assert(button('Folk'))
})

test('tags are chosen with a click and keep the order they are given', async t => {
  const { root, has, button, chosen, appSetting } = showRecommend(t, { tagKeys: [] })
  await settle()
  assert.deepEqual(chosen(), [])
  assert(has('setting__recommend_daily_song_category_empty'))
  assert.equal(button('setting__recommend_daily_song_category_clear').props.disabled, true)

  button('Quiet').fire('click')
  await nextTick()
  button('Folk').fire('click')
  await nextTick()
  const saved = [...appSetting['recommend.dailySongCategoryTagKeys']]
  assert.equal(saved.length, 2)
  assert.deepEqual(chosen(), ['Folk', 'Quiet'])

  const order = () => root.findAll(isType('ol')).at(-1).findAll(isType('li'))
  assert.deepEqual(order().map(row => row.textContent), ['1QuietMood', '2FolkStyle'])
  order()[0].findAll(isType('button'))[1].fire('click')
  await nextTick()
  assert.deepEqual([...appSetting['recommend.dailySongCategoryTagKeys']], saved.toReversed())

  button('Quiet').fire('click')
  await nextTick()
  assert.deepEqual(chosen(), ['Folk'])
  button('setting__recommend_daily_song_category_clear').fire('click')
  await nextTick()
  assert.deepEqual(chosen(), [])
  button('setting__recommend_daily_song_category_reset').fire('click')
  await nextTick()
  assert.equal(appSetting['recommend.dailySongCategoryTagKeys'], null)
  assert.deepEqual(chosen(), ['Folk', 'Rock'])
})

const showPerformance = async(t, { invoke = async(name, patch) => name == 'performance_apply' ? patch : {} } = {}) => {
  const appSetting = reactive(featurePolicy.migratePerformanceSettings({}))
  const calls = []
  const idle = () => ({ loaded: false, active: false, draining: false, restartRequired: false, activeCount: 0 })
  const featureRuntimeStates = reactive(Object.fromEntries(featurePolicy.FEATURE_IDS.map(id => [id, idle()])))
  const names = new Proxy({}, { get: (_, name) => name })
  const runtime = { featureRuntimeStates, prepareFeature: async() => {} }
  const store = loadModule('renderer/store/performance.ts', {
    '@common/utils/vueTools': vue,
    '@common/rendererIpc': { rendererInvoke: async(name, params) => { calls.push([name, params]); return invoke(name, params) } },
    '@common/ipcNames': { WIN_MAIN_RENDERER_EVENT_NAME: names },
    '@common/performance/featurePolicy': featurePolicy,
    '@common/performance/settingsDraft': settingsDraft,
    './setting': { appSetting, mergeSetting: patch => { Object.assign(appSetting, patch) } },
    '@renderer/core/features/runtime': runtime,
  })
  const page = show(t, loadComponent('SettingPerformance.vue', {
    '@renderer/plugins/i18n': i18n,
    '@common/performance/featurePolicy': featurePolicy,
    '@renderer/store/setting': { appSetting },
    '@renderer/core/features/runtime': runtime,
    '@renderer/store/performance': store,
    './common/SettingGroup.vue': { __esModule: true, default: loadComponent('common/SettingGroup.vue') },
    './common/SettingRow.vue': { __esModule: true, default: loadComponent('common/SettingRow.vue') },
    './common/SettingSwitch.vue': { __esModule: true, default: loadComponent('common/SettingSwitch.vue') },
  }))
  await settle()
  const choose = async(id, value) => {
    const node = page.root.find(node => node.props.id == id)
    node.value = value
    node.fire('change')
    await nextTick()
  }
  return { ...page, appSetting, choose, applied: () => calls.filter(([name]) => name == 'performance_apply').map(([, patch]) => patch) }
}

test('the bar of the performance page is there as long as something waits to be applied', async t => {
  const { button, has, choose, applied, appSetting } = await showPerformance(t)
  assert(!button('performance_apply'))

  await choose('policy-download', 'resident')
  assert(has('performance_unsaved'))
  button('performance_revert').fire('click')
  await nextTick()
  assert(!button('performance_apply'))
  assert.deepEqual(applied(), [])

  await choose('policy-download', 'resident')
  button('performance_apply').fire('click')
  await settle(12)
  assert.deepEqual(applied(), [{ 'performance.features.download': 'resident' }])
  assert.equal(appSetting['performance.features.download'], 'resident')
  assert(!button('performance_apply'))
})

test('a change that could not be saved stays in the bar with the reason', async t => {
  const { button, has, choose, applied } = await showPerformance(t, { invoke: async name => { if (name == 'performance_apply') throw new Error('disk full'); return {} } })
  await choose('performance_source_idle', '15')
  button('performance_apply').fire('click')
  await settle(12)
  assert.deepEqual(applied(), [{ 'performance.sourceIdleMinutes': 15 }])
  assert(has('performance_save_error'))
  assert.equal(button('performance_apply').props.disabled, false)
})

test('a setting that was changed elsewhere meanwhile has to be confirmed before it is overwritten', async t => {
  const { button, has, choose, applied, appSetting } = await showPerformance(t)
  await choose('performance_cache_profile', 'generous')
  appSetting['performance.cacheProfile'] = 'balanced'
  await settle()
  assert(has('performance_conflict'))
  assert.equal(button('performance_apply').props.disabled, true)

  button('performance_confirm_draft').fire('click')
  await nextTick()
  assert(!has('performance_conflict'))
  button('performance_apply').fire('click')
  await settle(12)
  assert.deepEqual(applied(), [{ 'performance.cacheProfile': 'generous' }])
})
