const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const { mountNodes } = require('../scripts/test-utils/mount-nodes')

const { h, nextTick, ref } = vue
const components = path.resolve(__dirname, '../src/renderer/components')
const load = (file, mocks) => loadVueSfc(path.join(components, file), { '@common/utils/vueTools': vue, '@common/utils/electron': { clipboardReadText: () => '' }, ...mocks }).default
const buttons = root => root.findAll(node => node.type == 'button')

const mountPagination = (t, props) => {
  const clicks = []
  const { root, unmount } = mountNodes(load('material/Pagination.vue'), { ...props, onBtnClick: page => clicks.push(page) }, app => {
    app.component('SvgIcon', { render: () => h('i') })
  })
  t.after(unmount)
  const pages = () => root.find(node => node.type == 'nav').children.filter(node => !node.type.startsWith('#')).slice(1, -1).map(node => node.textContent)
  return { root, clicks, pages }
}

test('the pages around the current one show, with the first and the last at the ends', t => {
  const pagesAt = (page, count, btnLength) => mountPagination(t, { count, limit: 10, page, btnLength }).pages().join(' ')
  assert.equal(pagesAt(1, 30), '1 2 3')
  assert.equal(pagesAt(1, 200), '1 2 3 4 5 6 7 … 20')
  assert.equal(pagesAt(10, 200), '1 … 7 8 9 10 11 12 13 … 20')
  assert.equal(pagesAt(20, 200), '1 … 14 15 16 17 18 19 20')
  assert.equal(pagesAt(5, 90), '1 2 3 4 5 6 7 8 9', 'a gap would hide no page here')
  assert.equal(pagesAt(1, 60, 5), '1 2 3 4 5 6')
})

test('one page needs no pagination, and there is nothing before the first page', t => {
  assert.equal(mountPagination(t, { count: 10, limit: 10, page: 1 }).root.find(node => node.type == 'nav'), null)

  const { root, clicks } = mountPagination(t, { count: 30, limit: 10, page: 1 })
  const [prev, first, second, , next] = buttons(root)
  assert.equal(prev.props.disabled, true)
  assert.equal(next.props.disabled, false)
  assert.equal(first.props['aria-current'], 'page')
  first.fire('click')
  second.fire('click')
  next.fire('click')
  assert.deepEqual(clicks, [2, 2], 'the page that is shown is not loaded again')
})

test('tabs are chosen with a click or with the arrow keys', async t => {
  const Tab = load('base/Tab.vue')
  const value = ref('b')
  const changes = []
  const { root, unmount } = mountNodes({
    render: () => h(Tab, {
      modelValue: value.value,
      list: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }],
      'onUpdate:modelValue': id => { value.value = id },
      onChange: id => changes.push(id),
    }),
  })
  t.after(unmount)
  const selected = () => buttons(root).map(node => [node.props['aria-selected'], node.props.tabindex])
  assert.deepEqual(selected(), [[false, -1], [true, 0], [false, -1]], 'the Tab key stops only at the chosen one')

  const press = async key => {
    const event = root.find(node => node.type == 'ul').fire('keydown', { key })
    await nextTick()
    return !!event.defaultPrevented
  }
  buttons(root)[2].fire('click')
  await nextTick()
  assert.equal(await press('ArrowRight'), true)
  await press('ArrowLeft')
  await press('Home')
  await press('End')
  assert.equal(await press('Enter'), false)
  buttons(root)[2].fire('click')
  assert.deepEqual(changes, ['c', 'a', 'c', 'a', 'c'])
})

const mountSelection = (t, value) => {
  global.document = { activeElement: null }
  t.after(() => { delete global.document })
  const changes = []
  const Selection = load('base/Selection.vue')
  const { root, unmount } = mountNodes({
    render: () => h(Selection, {
      modelValue: value.value,
      list: [{ id: 'kw', name: 'KuWo' }, { id: 'kg', name: 'KuGou' }, { id: 'tx', name: 'QQ' }],
      itemKey: 'id',
      itemName: 'name',
      'onUpdate:modelValue': id => { value.value = id },
      onChange: item => changes.push(item.id),
    }),
  }, {}, app => { app.component('SvgIcon', { props: ['name'], render() { return h('i', { name: this.name }) } }) })
  t.after(unmount)
  const panel = root.find(node => node.props.popover)
  const press = async key => {
    const event = global.document.activeElement.fire('keydown', { key })
    await nextTick()
    return !!event.defaultPrevented
  }
  const focused = () => global.document.activeElement?.textContent.trim()
  const open = async() => { panel.showPopover(); await nextTick(); await nextTick() }
  return { root, panel, changes, press, focused, open }
}

test('a selection lists its choices only while it is open and marks the current one', async t => {
  const value = ref('kg')
  const { root, panel, changes, focused, open } = mountSelection(t, value)
  const [trigger] = buttons(root)
  assert.equal(trigger.textContent.trim(), 'KuGou')
  assert.equal(trigger.props.popovertarget, panel.props.id)
  assert.equal(buttons(panel).length, 0)

  await open()
  assert.equal(trigger.props['aria-expanded'], true)
  assert.deepEqual(buttons(panel).map(node => [node.textContent.trim(), node.props['aria-selected'], !!node.find(({ type }) => type == 'i')]), [['KuWo', false, false], ['KuGou', true, true], ['QQ', false, false]])
  assert.equal(focused(), 'KuGou')

  buttons(panel)[1].fire('click')
  await nextTick()
  assert.deepEqual([changes, buttons(panel).length], [[], 0], 'the current one closes the list and changes nothing')

  await open()
  buttons(panel)[2].fire('click')
  await nextTick()
  assert.deepEqual([changes, value.value, trigger.textContent.trim(), buttons(panel).length], [['tx'], 'tx', 'QQ', 0])
})

test('the arrow keys go through the choices of a selection and stop at its ends', async t => {
  const { panel, press, focused, open } = mountSelection(t, ref(''))
  await open()
  assert.equal(focused(), 'KuWo', 'nothing is chosen yet')
  await press('ArrowUp')
  assert.equal(focused(), 'KuWo')
  assert.equal(await press('ArrowDown'), true, 'the page behind does not scroll')
  assert.equal(focused(), 'KuGou')
  await press('End')
  await press('ArrowDown')
  assert.equal(focused(), 'QQ')
  await press('Home')
  assert.equal(focused(), 'KuWo')
  assert.equal(await press('Tab'), false, 'the focus goes on to what follows')
  assert.equal(buttons(panel).length, 0)
})

const mountInput = (t, props) => {
  const Input = load('base/Input.vue')
  const model = ref('')
  const events = []
  const { root, unmount } = mountNodes({
    render: () => h(Input, {
      modelValue: model.value,
      ...props,
      'onUpdate:modelValue': text => { model.value = text },
      onSubmit: text => { events.push(['submit', text]) },
      onChange: text => { events.push(['change', text]) },
    }),
  })
  t.after(unmount)
  const field = root.find(node => node.type == 'input')
  const type = async text => {
    field.value = text
    field.fire('input')
    await nextTick()
  }
  return { field, model, events, type }
}

test('the words of a name can be typed with spaces between them', async t => {
  const { field, model, events, type } = mountInput(t)
  for (const [text, value] of [['My', 'My'], ['My ', 'My'], ['My l', 'My l'], ['My ', 'My']]) {
    await type(text)
    assert.equal(model.value, value)
  }
  assert.equal(field.value, 'My ', 'taking back a letter does not take the space before it as well')

  model.value = 'Other'
  await nextTick()
  assert.equal(field.value, 'Other')
  await type(' Other ')
  field.fire('change')
  assert.deepEqual([field.value, model.value, events], ['Other', 'Other', [['change', 'Other']]])

  const exact = mountInput(t, { trim: false })
  await exact.type('a ')
  assert.equal(exact.model.value, 'a ')
})

test('Enter confirms a text, unless an input method takes it over with that key', async t => {
  const { field, events, type } = mountInput(t)
  await type(' nihao')
  field.fire('keydown', { key: 'Enter', isComposing: true })
  field.fire('keydown', { key: 'Enter', repeat: true })
  field.fire('keydown', { key: 'a' })
  assert.deepEqual(events, [])
  field.fire('keydown', { key: 'Enter' })
  assert.deepEqual(events, [['submit', 'nihao']])
})

test('the search box offers words, to choose with the arrow keys and Enter', async t => {
  global.window = { key_event: { on() {}, off() {} } }
  const SearchInput = load('material/SearchInput.vue', {
    vue: { ...vue, vModelText: {} },
    '@common/hotKey': { HOTKEY_COMMON: { focusSearchInput: { action: 'focus' } } },
    '@renderer/store/setting': { appSetting: {} },
    '@renderer/utils/compositions/useHotKeyName': { __esModule: true, default: () => 'F1' },
  })
  const events = []
  const { root, unmount } = mountNodes(SearchInput, { modelValue: 'night', list: ['night train', 'night drive'], visibleList: true, onEvent: ({ action, data }) => events.push([action, data]) }, app => {
    app.component('SvgIcon', { render: () => h('i') })
  })
  t.after(() => {
    unmount()
    delete global.window
  })
  const field = root.find(node => node.type == 'input')
  const press = async(key, more) => {
    const event = field.fire('keydown', { key, ...more })
    await nextTick()
    return [root.findAll(node => node.type == 'li').findIndex(node => node.hasClass('select')), !!event.defaultPrevented]
  }

  assert.deepEqual(await press('ArrowDown', { isComposing: true }), [-1, false])
  assert.deepEqual(await press('Enter', { isComposing: true }), [-1, false])
  assert.deepEqual(events, [])
  assert.deepEqual(await press('ArrowDown'), [0, true], 'the caret stays where it is')
  assert.deepEqual(await press('ArrowDown', { repeat: true }), [1, true])
  assert.deepEqual(await press('ArrowUp'), [0, true])
  assert.deepEqual(await press('a'), [0, false])
  await press('Enter')
  await press('Enter', { repeat: true })
  assert.deepEqual(events, [['listClick', 0]])
  await press('Enter')
  assert.deepEqual(events.at(-1), ['submit', undefined])

  // Whatever is typed counts from then on, also while the next suggestions are on their way.
  assert.deepEqual(await press('ArrowDown'), [0, true])
  field.fire('input')
  await press('Enter')
  assert.deepEqual(events.slice(-2), [['submit', undefined], ['submit', undefined]])

  // The list may open under a pointer that rests there.
  const row = root.findAll(node => node.type == 'li')[1]
  row.fire('mouseenter')
  assert.deepEqual(await press('a'), [-1, false])
  row.fire('mousemove')
  assert.deepEqual(await press('a'), [1, false])
})
