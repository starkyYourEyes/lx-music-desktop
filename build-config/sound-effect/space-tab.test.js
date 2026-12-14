const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const { createRenderer, defineComponent, h, reactive } = vue
const { loadVueSfc } = require('../../scripts/test-utils/load-vue-sfc')
const loadTsModule = require('../../scripts/test-utils/load-ts-module')

const root = path.resolve(__dirname, '../..')
const dir = path.join(root, 'src/renderer/components/common/SoundEffectBtn')
const reverbs = loadTsModule(path.join(root, 'src/common/soundEffect/reverbs.ts'))
const styleProxy = new Proxy({}, { get: (_, property) => String(property) })
const translate = (key, params) => params ? `${key}:${JSON.stringify(params)}` : key
const GROUPS = ['room', 'hall', 'special']

const camelize = key => key.replace(/-(\w)/g, (_, c) => c.toUpperCase())
// Stubs expose their (camelized) attrs as node props, so tests read props and call handlers directly.
const passthrough = tag => defineComponent({
  inheritAttrs: false,
  setup(_, { attrs, slots }) {
    return () => {
      const props = {}
      for (const [key, value] of Object.entries(attrs)) props[key.startsWith('aria-') || key.startsWith('data-') ? key : camelize(key)] = value
      return h(tag, props, slots.default?.())
    }
  },
})

const createNode = type => ({ type, props: {}, children: [], parent: null })
const findAll = (node, predicate, matches = []) => {
  if (predicate(node)) matches.push(node)
  for (const child of node.children ?? []) findAll(child, predicate, matches)
  return matches
}
const textOf = node => node.type == '#text' ? node.text : (node.children ?? []).map(textOf).join('')

const mountTab = ({ reverb = '', mix = 50, panner = { enable: false, speed: 25, radius: 5 } } = {}) => {
  const state = reactive({ params: { eq: [], space: { reverb, mix, panner: { ...panner } } } })
  const calls = { edit: 0, commit: 0 }
  const SpaceTab = loadVueSfc(path.join(dir, 'SpaceTab.vue'), {
    '@common/utils/vueTools': vue,
    '@common/soundEffect/reverbs': reverbs,
    '@renderer/core/soundEffect/state': {
      soundEffectState: state,
      editParams: mutate => { calls.edit++; mutate(state.params) },
      commitParams: () => { calls.commit++ },
    },
  }).default
  const renderer = createRenderer({
    createElement: createNode,
    createText: text => ({ type: '#text', text, parent: null }),
    createComment: text => ({ type: '#comment', text, parent: null }),
    setText: (node, text) => { node.text = text },
    setElementText: (node, text) => { node.children = [{ type: '#text', text, parent: node }] },
    patchProp: (node, key, _, value) => { node.props[key] = value },
    insert: (node, parent, anchor) => {
      node.parent = parent
      if (anchor) parent.children.splice(parent.children.indexOf(anchor), 0, node)
      else parent.children.push(node)
    },
    remove: node => node.parent?.children.splice(node.parent.children.indexOf(node), 1),
    parentNode: node => node.parent,
    nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1],
  })
  const app = renderer.createApp({ render: () => h(SpaceTab) })
  app.config.globalProperties.$style = styleProxy
  app.config.globalProperties.$t = translate
  app.component('BaseSliderBar', passthrough('slider'))
  app.component('BaseCheckbox', passthrough('checkbox'))
  const container = createNode('#root')
  app.mount(container)
  return { app, container, state, calls }
}

const options = container => findAll(container, n => n.props?.role == 'radio')
const optionOf = (container, file) => options(container).find(n => n.props['data-reverb'] == file)
const sliders = container => findAll(container, n => n.type == 'slider')
const flush = () => new Promise(resolve => setTimeout(resolve, 0))

test('reverb list is grouped with decay times and an off option', () => {
  const tab = mountTab()
  const list = options(tab.container)
  assert.equal(list.length, 1 + reverbs.REVERBS.length)
  assert.equal(textOf(list[0]), 'player__sound_effect_reverb_off')
  const headers = findAll(tab.container, n => n.props?.['data-group'] != null)
  assert.deepEqual(headers.map(n => n.props['data-group']), GROUPS)
  for (const header of headers) assert.equal(textOf(header), `player__sound_effect_reverb_group_${header.props['data-group']}`)
  const hall = optionOf(tab.container, 'bright-hall.wav')
  assert.equal(textOf(hall), 'player__sound_effect_reverb_bright_hall · 3.4 s')
  // Special effects show no decay time
  for (const reverb of reverbs.REVERBS.filter(r => r.group == 'special')) {
    assert.equal(textOf(optionOf(tab.container, reverb.file)), reverb.nameKey)
  }
  const order = list.slice(1).map(n => GROUPS.indexOf(reverbs.REVERBS.find(r => r.file == n.props['data-reverb']).group))
  assert.deepEqual(order, [...order].sort((a, b) => a - b))
  assert.equal(list[0].props['aria-checked'], true)
  assert.equal(hall.props['aria-checked'], false)
  tab.app.unmount()
})

test('choosing a reverb edits the scene space', async() => {
  const tab = mountTab()
  optionOf(tab.container, 'bright-hall.wav').props.onClick()
  assert.equal(tab.state.params.space.reverb, 'bright-hall.wav')
  assert.equal(tab.calls.edit, 1)
  assert.equal(tab.calls.commit, 1)
  await flush()
  assert.equal(optionOf(tab.container, 'bright-hall.wav').props['aria-checked'], true)
  options(tab.container)[0].props.onClick()
  assert.equal(tab.state.params.space.reverb, '')
  assert.equal(tab.calls.commit, 2)
  tab.app.unmount()
})

test('mix slider drafts and commits', () => {
  const tab = mountTab({ reverb: 'bright-hall.wav', mix: 30 })
  const mix = sliders(tab.container)[0]
  assert.equal(mix.props.value, 30)
  assert.equal(mix.props.min, 0)
  assert.equal(mix.props.max, 100)
  assert.equal(mix.props.defaultValue, 50)
  assert.equal(mix.props.keyboard, true)
  mix.props.onChange(70.4)
  assert.equal(tab.state.params.space.mix, 70)
  assert.equal(tab.calls.edit, 1)
  assert.equal(tab.calls.commit, 0)
  mix.props.onCommit(70)
  assert.equal(tab.calls.commit, 1)
  tab.app.unmount()
})

test('mix is disabled when reverb is off', async() => {
  const tab = mountTab({ reverb: '' })
  assert.equal(sliders(tab.container)[0].props.disabled, true)
  tab.state.params.space.reverb = 'bright-hall.wav'
  await flush()
  assert.equal(sliders(tab.container)[0].props.disabled, false)
  tab.app.unmount()
})

test('panner controls edit the scene space', () => {
  const tab = mountTab({ panner: { enable: true, speed: 25, radius: 5 } })
  const toggle = findAll(tab.container, n => n.type == 'checkbox')[0]
  assert.equal(toggle.props.modelValue, true)
  toggle.props['onUpdate:modelValue'](false)
  assert.equal(tab.state.params.space.panner.enable, false)
  assert.equal(tab.calls.commit, 1)
  const [, speed, distance] = sliders(tab.container)
  assert.deepEqual([speed.props.min, speed.props.max, speed.props.defaultValue, speed.props.keyboard], [1, 50, 25, true])
  assert.deepEqual([distance.props.min, distance.props.max, distance.props.defaultValue, distance.props.keyboard], [1, 30, 5, true])
  speed.props.onChange(30)
  assert.equal(tab.state.params.space.panner.speed, 30)
  assert.equal(tab.calls.commit, 1)
  speed.props.onCommit(30)
  distance.props.onChange(8)
  distance.props.onCommit(8)
  assert.equal(tab.state.params.space.panner.radius, 8)
  assert.equal(tab.calls.commit, 3)
  tab.app.unmount()
})
