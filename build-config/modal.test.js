const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const loadTsModule = require('../scripts/test-utils/load-ts-module')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const { mountNodes } = require('../scripts/test-utils/mount-nodes')

const { h, nextTick, reactive } = vue
const src = path.resolve(__dirname, '../src/renderer')

const load = () => {
  const escapeKey = loadTsModule(path.join(src, 'utils/escapeKey.ts'))
  const Modal = loadVueSfc(path.join(src, 'components/material/Modal.vue'), {
    // Without a browser there is nothing to animate.
    vue: { ...vue, Transition: (_, { slots }) => slots.default() },
    '@common/utils/vueTools': vue,
    '@common/utils/common': { getRandom: () => 0 },
    '@renderer/store/setting': { appSetting: { 'common.randomAnimate': false } },
    '@renderer/utils/escapeKey': escapeKey,
  }).default
  return { Modal, escapeKey }
}

const mount = (t, { Modal }, props, slots = { default: () => h('main') }) => {
  const state = reactive({ show: false, ...props })
  const closed = []
  const { root, unmount } = mountNodes({ render: () => h(Modal, { ...state, onClose: () => closed.push(state.title) }, slots) }, {}, app => {
    app.component('SvgIcon', { render: () => h('i') })
  })
  t.after(unmount)
  return {
    root,
    state,
    closed,
    content: () => root.find(node => node.hasClass('content')),
    async open() {
      state.show = true
      for (let i = 0; i < 4; i++) await nextTick()
    },
    async close() {
      state.show = false
      await nextTick()
    },
  }
}

// As a ref to a real element does, one to this gives the element itself and not a reactive copy.
const node = (tagName, props = {}) => ({ [Symbol.toStringTag]: 'HTMLElement', tagName, value: '', blur() { this.isBlurred = true }, focus() { global.document.activeElement = this }, ...props })

test.beforeEach(() => { global.document = { activeElement: null } })
test.after(() => { delete global.document })

test('a dialog with a title is announced by it, and its buttons stand below what it contains', async t => {
  const modules = load()
  const first = mount(t, modules, { title: '添加到歌单' }, { default: () => h('main'), footer: () => h('button', '确定') })
  await first.open()
  const { props } = first.content()
  const heading = first.root.find(item => item.type == 'h2')
  assert.equal(heading.textContent, '添加到歌单')
  assert.deepEqual([props.role, props['aria-modal'], props['aria-labelledby']], ['dialog', 'true', heading.props.id])
  assert.equal(props['aria-label'], undefined, 'it would show up as a tip on everything in the dialog')
  assert.deepEqual(first.content().children.filter(item => !item.type.startsWith('#')).map(item => item.type), ['header', 'main', 'footer'])

  const second = mount(t, modules, {})
  await second.open()
  assert.equal(second.content().props.role, undefined)
  assert.equal(second.root.find(item => ['h2', 'footer'].includes(item.type)), null)

  const third = mount(t, modules, { title: '下载' })
  await third.open()
  assert.notEqual(third.root.find(item => item.type == 'h2').props.id, heading.props.id)
})

test('Escape closes the dialog on top, unless it has to be answered', async t => {
  const modules = load()
  const escape = () => modules.escapeKey.handleEscape(node('DIV'))
  assert.equal(escape(), false, 'nothing is open')

  const below = mount(t, modules, { title: 'below' })
  const top = mount(t, modules, { title: 'top', bgClose: true })
  await below.open()
  await top.open()
  assert.equal(escape(), true)
  assert.deepEqual([below.closed, top.closed], [[], ['top']])
  await top.close()
  escape()
  assert.deepEqual(below.closed, ['below'])
  await below.close()

  const pact = mount(t, modules, { title: 'pact', closeBtn: false })
  await pact.open()
  assert.equal(escape(), true, 'the key does not go on to the page behind the dialog')
  assert.deepEqual(pact.closed, [])
  await pact.close()

  const question = mount(t, modules, { title: 'question', closeBtn: false, escClose: true })
  await question.open()
  escape()
  assert.deepEqual(question.closed, ['question'])
  await question.close()
  assert.equal(escape(), false)
})

test('Escape first leaves what is being typed', async t => {
  const modules = load()
  const { handleEscape } = modules.escapeKey
  const modal = mount(t, modules, { title: 'form' })
  await modal.open()

  const input = node('INPUT', { type: 'text', value: '周末' })
  assert.equal(handleEscape(input), true)
  assert.deepEqual([input.value, input.isBlurred, modal.closed.length], ['', true, 0])
  const textarea = node('TEXTAREA', { value: '写了很久的简介' })
  handleEscape(textarea)
  assert.deepEqual([textarea.value, textarea.isBlurred, modal.closed.length], ['写了很久的简介', true, 0])

  const slider = node('INPUT', { type: 'range', value: '35' })
  handleEscape(slider)
  assert.deepEqual([slider.value, modal.closed.length], ['35', 1], 'a slider holds no text')
  handleEscape(node('INPUT', { type: 'text' }))
  assert.equal(modal.closed.length, 2, 'nothing was typed')
})

test('the keyboard goes on inside the dialog and afterwards where it was before', async t => {
  const modules = load()
  const opener = global.document.activeElement = node('BUTTON')
  const modal = mount(t, modules, { title: 'dialog' })
  await modal.open()
  assert.equal(global.document.activeElement, modal.content())
  await modal.close()
  assert.equal(global.document.activeElement, opener)

  await modal.open()
  const elsewhere = global.document.activeElement = node('INPUT')
  await modal.close()
  assert.equal(global.document.activeElement, elsewhere, 'who has moved on is not called back')
})
