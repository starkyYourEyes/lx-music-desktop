const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const { createRenderer, createSSRApp, defineComponent, h, nextTick, reactive } = require('vue')
const { renderToString } = require('@vue/server-renderer')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const loadTsModule = require('../scripts/test-utils/load-ts-module')
const policy = loadTsModule(path.join(__dirname, '../src/common/performance/featurePolicy.ts'))

const root = path.resolve(__dirname, '..')
const componentPath = path.join(root, 'src/renderer/components/common/SoundEffectBtn/SoundEffectMode.vue')
const soundEffectButtonPath = path.join(root, 'src/renderer/components/common/SoundEffectBtn/index.vue')
const styleProxy = new Proxy({}, { get: (_, property) => String(property) })
const BaseTab = loadVueSfc(path.join(root, 'src/renderer/components/base/Tab.vue'), { '@common/utils/vueTools': require('vue') }).default

const createNode = type => ({ type, props: {}, children: [], parent: null })
const findAll = (node, predicate, matches = []) => {
  if (predicate(node)) matches.push(node)
  for (const child of node.children ?? []) findAll(child, predicate, matches)
  return matches
}

const mountMode = ({ mode = 'effects', mediaDeviceId = 'default', hz31 = 7 } = {}) => {
  const appSetting = reactive({
    'player.soundEffect.mode': mode,
    'player.mediaDeviceId': mediaDeviceId,
    'player.soundEffect.biquadFilter.hz31': hz31,
  })
  const updates = []
  const setDeviceCalls = []
  const saveDeviceCalls = []
  const SoundEffectMode = loadVueSfc(componentPath, {
    '@common/utils/vueTools': require('vue'),
    '@renderer/store/setting': {
      appSetting,
      updateSetting(setting) {
        updates.push(setting)
        Object.assign(appSetting, setting)
      },
      saveMediaDeviceId: id => saveDeviceCalls.push(id),
    },
    '@renderer/plugins/player': {
      setMediaDeviceId: async id => { setDeviceCalls.push(id) },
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
  const app = renderer.createApp({ render: () => h(SoundEffectMode) })
  app.config.globalProperties.$style = styleProxy
  app.config.globalProperties.$t = key => key
  app.component('BaseTab', BaseTab)
  const container = createNode('#root')
  app.mount(container)
  return { app, appSetting, container, saveDeviceCalls, setDeviceCalls, updates }
}

test('mode selection persists only the mode and preserves effect settings across a round trip', async() => {
  const mounted = mountMode({ hz31: 7 })
  let buttons = findAll(mounted.container, node => node.type == 'button')
  assert.equal(buttons[0].props['aria-selected'], false)
  assert.equal(buttons[1].props['aria-selected'], true)

  await buttons[0].props.onClick()
  await nextTick()
  assert.deepEqual(mounted.updates[0], { 'player.soundEffect.mode': 'original' })
  assert.equal(mounted.appSetting['player.soundEffect.biquadFilter.hz31'], 7)

  buttons = findAll(mounted.container, node => node.type == 'button')
  assert.equal(buttons[0].props['aria-selected'], true)
  await buttons[1].props.onClick()
  await nextTick()
  assert.deepEqual(mounted.updates[1], { 'player.soundEffect.mode': 'effects' })
  assert.equal(mounted.appSetting['player.soundEffect.biquadFilter.hz31'], 7)
  assert.deepEqual(mounted.setDeviceCalls, [])
  assert.deepEqual(mounted.saveDeviceCalls, [])
  mounted.app.unmount()
})

test('entering effects mode leaves the output device alone', async() => {
  const mounted = mountMode({ mode: 'original', mediaDeviceId: 'speakers' })
  const buttons = findAll(mounted.container, node => node.type == 'button')
  await buttons[1].props.onClick()
  await nextTick()

  assert.deepEqual(mounted.setDeviceCalls, [])
  assert.deepEqual(mounted.saveDeviceCalls, [])
  assert.deepEqual(mounted.updates, [{ 'player.soundEffect.mode': 'effects' }])
  mounted.app.unmount()
})

test('a later original selection wins over an earlier effects selection', async() => {
  const mounted = mountMode({ mode: 'original', mediaDeviceId: 'speakers' })
  const buttons = findAll(mounted.container, node => node.type == 'button')

  const effectsChange = buttons[1].props.onClick()
  await Promise.resolve()
  await buttons[0].props.onClick()
  await effectsChange
  await nextTick()

  assert.deepEqual(mounted.updates.at(-1), { 'player.soundEffect.mode': 'original' })
  assert.equal(mounted.appSetting['player.soundEffect.mode'], 'original')
  mounted.app.unmount()
})

const soundEffectDir = path.join(root, 'src/common/soundEffect')
const eqMath = loadTsModule(path.join(soundEffectDir, 'eqMath.ts'), { './types': loadTsModule(path.join(soundEffectDir, 'types.ts')) })
const flatSpace = () => ({ reverb: '', mix: 50, panner: { enable: false, speed: 25, radius: 5 } })
const createSceneState = () => reactive({
  params: { eq: [{ type: 'peaking', freq: 1000, gain: 0, q: 1.4 }], space: flatSpace() },
  correction: null,
  correctionEnabled: false,
})

test('toolbar icon reflects audible effects from the effective params', async() => {
  const soundEffectUtils = loadTsModule(path.join(root, 'src/renderer/utils/soundEffect.ts'))
  const appSetting = reactive({
    'performance.features.soundEffects': 'onDemand',
    'player.soundEffect.mode': 'effects',
    'player.soundEffect.pitchShifter.playbackRate': 1,
    // Legacy keys no longer count
    'player.soundEffect.biquadFilter.hz1000': 6,
    'player.soundEffect.panner.enable': true,
  })
  const sceneState = createSceneState()
  const marker = name => defineComponent({ render: () => h('span', name) })
  const SoundEffectButton = loadVueSfc(soundEffectButtonPath, {
    '@common/performance/featurePolicy': policy,
    '@common/utils/vueTools': require('vue'),
    '@common/soundEffect/eqMath': eqMath,
    '@renderer/store/setting': { appSetting, updateSetting() {} },
    '@renderer/core/soundEffect/state': { soundEffectState: sceneState },
    '@renderer/utils/soundEffect': soundEffectUtils,
    './SoundEffectMode.vue': marker('mode-selector'),
    './SceneBar.vue': marker('scene-bar'),
    './SpaceTab.vue': marker('space-editor'),
    './PitchShifter.vue': marker('pitch-editor'),
    './EqualizerTab.vue': marker('equalizer-editor'),
  }).default
  const MaterialModal = defineComponent({
    setup(_, { slots }) { return () => h('div', slots.default?.()) },
  })
  const render = () => {
    const app = createSSRApp({ render: () => h(SoundEffectButton) })
    app.config.globalProperties.$style = styleProxy
    app.config.globalProperties.$t = key => key
    app.component('MaterialModal', MaterialModal)
    app.component('SvgIcon', defineComponent({ render: () => h('i') }))
    return renderToString(app)
  }
  const button = html => html.match(/<button[^>]*>/)[0]

  let tag = button(await render())
  assert.doesNotMatch(tag, /active|audible/)

  sceneState.correction = { id: 'c', name: 'c', source: 'import', bands: [{ type: 'peaking', freq: 3000, gain: -3, q: 2 }] }
  tag = button(await render())
  assert.doesNotMatch(tag, /active|audible/, 'a disabled correction is not audible')
  sceneState.correctionEnabled = true
  tag = button(await render())
  assert.match(tag, /class="icon-btn audible"/)
  assert.match(tag, /aria-label="player__sound_effect[^"]*player__sound_effect_active/)
  sceneState.correctionEnabled = false

  sceneState.params.space.reverb = 'bright-hall.wav'
  tag = button(await render())
  assert.match(tag, /class="icon-btn audible"/)

  appSetting['player.soundEffect.mode'] = 'original'
  tag = button(await render())
  assert.doesNotMatch(tag, /active|audible/)
  appSetting['player.soundEffect.mode'] = 'effects'
  sceneState.params.space.reverb = ''
  appSetting['player.soundEffect.pitchShifter.playbackRate'] = 1.2
  tag = button(await render())
  assert.match(tag, /class="icon-btn audible"/)
})

test('original mode conceals effect editors and shows the switch-to-effects message', async() => {
  const appSetting = reactive({
    'performance.features.soundEffects': 'onDemand',
    'player.soundEffect.mode': 'effects',
    'player.mediaDeviceId': 'default',
  })
  const marker = name => defineComponent({ render: () => h('span', name) })
  const SoundEffectButton = loadVueSfc(soundEffectButtonPath, {
    '@common/performance/featurePolicy': policy,
    '@common/utils/vueTools': require('vue'),
    '@common/soundEffect/eqMath': eqMath,
    '@renderer/store/setting': { appSetting, updateSetting() {} },
    '@renderer/core/soundEffect/state': { soundEffectState: createSceneState() },
    '@renderer/utils/soundEffect': loadTsModule(path.join(root, 'src/renderer/utils/soundEffect.ts')),
    './SoundEffectMode.vue': marker('mode-selector'),
    './SceneBar.vue': marker('scene-bar'),
    './SpaceTab.vue': marker('space-editor'),
    './PitchShifter.vue': marker('pitch-editor'),
    './EqualizerTab.vue': marker('equalizer-editor'),
  }).default
  const MaterialModal = defineComponent({
    setup(_, { slots }) { return () => h('div', slots.default?.()) },
  })
  const render = async() => {
    const app = createSSRApp({ render: () => h(SoundEffectButton) })
    app.config.globalProperties.$style = styleProxy
    app.config.globalProperties.$t = key => key
    app.component('MaterialModal', MaterialModal)
    app.component('SvgIcon', defineComponent({ render: () => h('i') }))
    return renderToString(app)
  }

  const effectsHtml = await render()
  assert.match(effectsHtml, /equalizer-editor/)
  assert.doesNotMatch(effectsHtml, /player__sound_effect_mode_original_edit_tip/)

  appSetting['player.soundEffect.mode'] = 'original'
  const originalHtml = await render()
  assert.doesNotMatch(originalHtml, /equalizer-editor|space-editor|pitch-editor/)
  assert.match(originalHtml, /player__sound_effect_mode_original_edit_tip/)
})
