const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const { createRenderer, defineComponent, h, reactive } = require('vue')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const root = path.resolve(__dirname, '..')
const panelDir = path.join(root, 'src/renderer/components/common/SoundEffectBtn')
const soundEffectUtils = loadTsModule(path.join(root, 'src/renderer/utils/soundEffect.ts'))
const styleProxy = new Proxy({}, { get: (_, property) => String(property) })

const camelize = key => key.replace(/-(\w)/g, (_, c) => c.toUpperCase())
const t = (key, params) => params ? `${key}:${JSON.stringify(params)}` : key

// Stubs expose their (camelized) attrs as node props, so tests read props and call handlers directly.
const passthrough = tag => defineComponent({
  inheritAttrs: false,
  setup(_, { attrs, slots }) {
    return () => {
      const props = {}
      for (const [key, value] of Object.entries(attrs)) props[key.startsWith('aria-') ? key : camelize(key)] = value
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

const mountPanel = (file, { setting = {} } = {}) => {
  const appSetting = reactive({ ...setting })
  const drafts = reactive({})
  const calls = { updates: [], drafts: [], commits: [] }
  const component = loadVueSfc(path.join(panelDir, file), {
    '@common/utils/vueTools': require('vue'),
    '@renderer/plugins/i18n': { useI18n: () => t },
    '@renderer/store/setting': {
      appSetting,
      updateSetting(patch) {
        calls.updates.push(patch)
        Object.assign(appSetting, patch)
      },
    },
    '@renderer/store/soundEffectDraft': {
      getEffectValue: key => drafts[key] === undefined ? appSetting[key] : drafts[key],
      setEffectDraft(patch) {
        calls.drafts.push(patch)
        Object.assign(drafts, patch)
      },
      commitEffectDraft(keys) { calls.commits.push(keys) },
    },
    '@renderer/utils/soundEffect': soundEffectUtils,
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
  const app = renderer.createApp({ render: () => h(component) })
  app.config.globalProperties.$style = styleProxy
  app.config.globalProperties.$t = t
  app.component('BaseBtn', passthrough('button'))
  app.component('BaseSliderBar', passthrough('slider'))
  app.component('SvgIcon', passthrough('svg-icon'))
  const container = createNode('#root')
  app.mount(container)
  return { app, appSetting, calls, container }
}

const sliders = mounted => findAll(mounted.container, node => node.type == 'slider')
const buttons = mounted => findAll(mounted.container, node => node.type == 'button')

const pitchKey = 'player.soundEffect.pitchShifter.playbackRate'
const mountPitch = factor => mountPanel('PitchShifter.vue', { setting: { [pitchKey]: factor } })
const labelOf = mounted => textOf(findAll(mounted.container, node => node.type == 'span' && node.props.class == 'label')[0])

test('pitch slider works in semitones', () => {
  const mounted = mountPitch(1)
  const [slider] = sliders(mounted)
  assert.equal(slider.props.min, -12)
  assert.equal(slider.props.max, 12)
  assert.equal(slider.props.step, 1)
  assert.equal(slider.props.defaultValue, 0)
  assert.equal(slider.props.origin, 0)
  assert.equal(slider.props.keyboard, true)
  slider.props.onChange(2)
  assert.deepEqual(mounted.calls.drafts, [{ [pitchKey]: 2 ** (2 / 12) }])
  slider.props.onCommit(2)
  assert.deepEqual(mounted.calls.commits, [[pitchKey]])
  assert.deepEqual(mounted.calls.updates, [])
  mounted.app.unmount()
})

test('pitch label shows the original key or signed semitones', () => {
  for (const [factor, expected] of [
    [1, 'player__sound_effect_pitch_shifter_original'],
    [2 ** (2 / 12), 'player__sound_effect_pitch_shifter_preset_semitones:{"num":"+2"}'],
    [0.7, 'player__sound_effect_pitch_shifter_preset_semitones:{"num":"-6.2"}'],
  ]) {
    const mounted = mountPitch(factor)
    assert.equal(labelOf(mounted), expected)
    mounted.app.unmount()
  }
})

test('opening the panel does not rewrite an off-grid pitch', () => {
  const mounted = mountPitch(0.7)
  assert.deepEqual(mounted.calls.drafts, [])
  assert.deepEqual(mounted.calls.updates, [])
  assert.equal(sliders(mounted)[0].props.value, -6.2)
  mounted.app.unmount()
})

test('pitch reset still sets the original key', () => {
  const mounted = mountPitch(0.7)
  buttons(mounted)[0].props.onClick()
  assert.deepEqual(mounted.calls.updates, [{ [pitchKey]: 1 }])
  mounted.app.unmount()
})
