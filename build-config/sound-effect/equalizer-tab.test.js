const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const { createRenderer, defineComponent, h, nextTick, reactive } = vue
const { loadVueSfc } = require('../../scripts/test-utils/load-vue-sfc')
const loadTsModule = require('../../scripts/test-utils/load-ts-module')

const root = path.resolve(__dirname, '../..')
const dir = path.join(root, 'src/renderer/components/common/SoundEffectBtn')
const types = loadTsModule(path.join(root, 'src/common/soundEffect/types.ts'))
const eqMath = loadTsModule(path.join(root, 'src/common/soundEffect/eqMath.ts'), { './types': types })
const parser = loadTsModule(path.join(root, 'src/common/soundEffect/autoEqParser.ts'), { '@common/soundEffect/types': types })
const geometry = loadTsModule(path.join(root, 'src/renderer/core/soundEffect/curveGeometry.ts'), { '@common/soundEffect/types': types })
const styleProxy = new Proxy({}, { get: (_, property) => String(property) })
const translate = (key, params) => params ? `${key}:${JSON.stringify(params)}` : key

const createNode = type => ({ type, props: {}, children: [], parent: null })
const findAll = (node, predicate, matches = []) => {
  if (predicate(node)) matches.push(node)
  for (const child of node.children ?? []) findAll(child, predicate, matches)
  return matches
}
const textOf = node => node.text ?? (node.children ?? []).map(textOf).join('')
const byAttr = (container, name, value) => findAll(container, n => n.props?.[name] == value)[0]
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

const mountComponent = (component, setup) => {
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
  app.config.globalProperties.$t = translate
  app.component('BaseBtn', defineComponent({ setup(_, { slots }) { return () => h('button', slots.default?.()) } }))
  setup?.(app)
  const container = createNode('#root')
  app.mount(container)
  return { app, container }
}

const peak = (freq, gain = 0, q = 1.4) => ({ type: 'peaking', freq, gain, q })
const tenBands = () => [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000].map(f => peak(f))
const VALID_AUTOEQ = 'Preamp: -6.2 dB\nFilter 1: ON LSC Fc 105 Hz Gain 5.5 dB Q 0.70\nFilter 2: ON PK Fc 99999 Hz Gain -30 dB Q 0.05\nFilter 3: ON PK Fc 60 Hz Gain 18 dB Q 0.18\n'

const CORRECTION_LIMIT_ERROR = 'player__sound_effect_correction_limit'

const mountTab = ({ eq = tenBands(), correction = null, correctionEnabled = false, corrections = [], readText = 'not an autoeq file', filePath = '/music/HD 650 ParametricEQ.txt', database = [], preamp = 1, correctionFull = false, confirmResult = true } = {}) => {
  const state = reactive({
    deviceKey: 'A',
    activeSceneId: 'builtin:pop',
    params: { eq, space: { reverb: '', mix: 50, panner: { enable: false, speed: 25, radius: 5 } } },
    correction,
    correctionEnabled,
    corrections,
    preamp,
  })
  const calls = { edit: 0, commit: 0, reset: 0, setCorrection: [], enabled: [], remove: [], load: 0, dialog: [], confirm: [], autoPreamp: 0 }
  const stateModule = {
    soundEffectState: state,
    CORRECTION_LIMIT_ERROR,
    editParams: mutate => { calls.edit++; mutate(state.params) },
    commitParams: () => { calls.commit++ },
    resetScene: () => { calls.reset++ },
    setCorrection: c => {
      if (correctionFull && c) throw new Error(CORRECTION_LIMIT_ERROR)
      calls.setCorrection.push(c)
    },
    setCorrectionEnabled: enabled => { calls.enabled.push(enabled) },
    removeCorrection: id => { calls.remove.push(id) },
  }
  const dialogModule = { dialog: { confirm: async options => { calls.confirm.push(options); return confirmResult } } }
  // The panel reads the preamp the player applies; it never recomputes it.
  const countingEqMath = { ...eqMath, autoPreamp: (...args) => { calls.autoPreamp++; return eqMath.autoPreamp(...args) } }
  const vueTools = vue
  const EqCurve = loadVueSfc(path.join(dir, 'EqCurve.vue'), {
    '@common/utils/vueTools': vueTools,
    '@common/soundEffect/eqMath': countingEqMath,
    '@common/soundEffect/types': types,
    '@renderer/core/soundEffect/curveGeometry': geometry,
    '@renderer/plugins/i18n': { useI18n: () => translate },
  }).default
  const BandInspector = loadVueSfc(path.join(dir, 'BandInspector.vue'), {
    '@common/utils/vueTools': vueTools,
    '@common/soundEffect/eqMath': eqMath,
    '@renderer/plugins/i18n': { useI18n: () => translate },
  }).default
  const CorrectionPicker = loadVueSfc(path.join(dir, 'CorrectionPicker.vue'), {
    '@common/utils/vueTools': vueTools,
    '@common/soundEffect/types': types,
    '@renderer/core/soundEffect/state': stateModule,
    '@renderer/plugins/Dialog': dialogModule,
    '@renderer/core/soundEffect/autoEqDatabase': {
      loadAutoEqDatabase: async() => { calls.load++ },
      searchHeadphones: query => database.filter(d => d.name.toLowerCase().includes(query.toLowerCase())),
      getHeadphoneCorrection: id => ({ id, name: id.slice(7), source: 'autoeq', bands: [peak(1000, -2, 1)] }),
    },
    '@renderer/plugins/i18n': { useI18n: () => translate },
  }).default
  const EqualizerTab = loadVueSfc(path.join(dir, 'EqualizerTab.vue'), {
    '@common/utils/vueTools': vueTools,
    '@common/soundEffect/eqMath': countingEqMath,
    '@common/soundEffect/types': types,
    '@common/soundEffect/autoEqParser': parser,
    '@renderer/core/soundEffect/state': stateModule,
    '@renderer/plugins/player': { getEffectsSampleRate: () => null },
    '@renderer/plugins/i18n': { useI18n: () => translate },
    '@renderer/utils/ipc': { showSelectDialog: async options => { calls.dialog.push(options); return { canceled: false, filePaths: [filePath] } } },
    '@common/utils/nodejs': { readFile: async() => Buffer.from(readText) },
    './EqCurve.vue': EqCurve,
    './BandInspector.vue': BandInspector,
    './CorrectionPicker.vue': CorrectionPicker,
  }).default
  const mounted = mountComponent(EqualizerTab)
  const svg = findAll(mounted.container, n => n.type == 'svg')[0]
  svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 150 })
  return { ...mounted, state, calls, svg }
}

const nodes = container => findAll(container, n => n.props?.['data-band'] != null)
const field = (container, name) => byAttr(container, 'data-field', name)

test('renders one focusable node per band', async() => {
  const tab = mountTab()
  const list = nodes(tab.container)
  assert.equal(list.length, 10)
  assert.ok(list.every(n => String(n.props.tabindex) == '0'))
  assert.match(list[5].props['aria-label'], /player__sound_effect_eq_band_label:\{"num":6\}: 1k Hz 0\.0 dB/)
  tab.state.params.eq.pop()
  await nextTick()
  assert.equal(nodes(tab.container).length, 9)
  tab.app.unmount()
})

test('dragging a node edits while moving and commits once on release', async() => {
  const tab = mountTab()
  const node = nodes(tab.container)[5]
  const x = geometry.freqToX(1000, 600)
  node.props.onPointerdown({ button: 0, pointerId: 1, clientX: x, clientY: 75 })
  tab.svg.props.onPointermove({ pointerId: 1, clientX: 300, clientY: 45 })
  tab.svg.props.onPointermove({ pointerId: 1, clientX: 310, clientY: 40 })
  tab.svg.props.onPointerup({ pointerId: 1 })
  tab.svg.props.onLostpointercapture?.({ pointerId: 1 })
  await nextTick()
  assert.ok(tab.calls.edit >= 1)
  assert.equal(tab.calls.commit, 1)
  const band = tab.state.params.eq[5]
  assert.ok(Math.abs(band.freq - geometry.xToFreq(310, 600)) < 1)
  assert.ok(Math.abs(band.gain - geometry.yToGain(40, 150)) < 0.06)
  tab.app.unmount()
})

test('a click without movement only selects; jitter under 3 px does not edit', async() => {
  const tab = mountTab()
  const x = geometry.freqToX(1000, 600)
  nodes(tab.container)[5].props.onPointerdown({ button: 0, pointerId: 1, clientX: x + 3, clientY: 76 })
  tab.svg.props.onPointerup({ pointerId: 1 })
  nodes(tab.container)[5].props.onPointerdown({ button: 0, pointerId: 2, clientX: x + 3, clientY: 76 })
  tab.svg.props.onPointermove({ pointerId: 2, clientX: x + 4.5, clientY: 77.5 })
  tab.svg.props.onPointerup({ pointerId: 2 })
  await nextTick()
  assert.equal(tab.calls.edit, 0)
  assert.equal(tab.calls.commit, 0)
  assert.deepEqual(tab.state.params.eq[5], peak(1000))
  assert.ok(field(tab.container, 'freq'), 'the node is selected')
  tab.app.unmount()
})

test('a cancelled pointer ends the drag', async() => {
  const tab = mountTab()
  const x = geometry.freqToX(1000, 600)
  nodes(tab.container)[5].props.onPointerdown({ button: 0, pointerId: 1, clientX: x, clientY: 75 })
  tab.svg.props.onPointermove({ pointerId: 1, clientX: x + 20, clientY: 60 })
  tab.svg.props.onPointercancel({ pointerId: 1 })
  assert.equal(tab.calls.commit, 1)
  const edits = tab.calls.edit
  tab.svg.props.onPointermove({ pointerId: 1, clientX: x + 60, clientY: 30 })
  assert.equal(tab.calls.edit, edits)
  // A press that never moves commits nothing.
  nodes(tab.container)[2].props.onPointerdown({ button: 0, pointerId: 2, clientX: geometry.freqToX(125, 600), clientY: 75 })
  tab.svg.props.onPointercancel({ pointerId: 2 })
  assert.equal(tab.calls.commit, 1)
  tab.app.unmount()
})

test('a device switch during a drag drops the selection and ends the drag', async() => {
  const tab = mountTab()
  const x = geometry.freqToX(1000, 600)
  nodes(tab.container)[5].props.onPointerdown({ button: 0, pointerId: 1, clientX: x, clientY: 75 })
  tab.svg.props.onPointermove({ pointerId: 1, clientX: x + 20, clientY: 60 })
  await nextTick()
  assert.ok(field(tab.container, 'freq'))
  const edits = tab.calls.edit
  tab.state.deviceKey = 'B'
  await nextTick()
  assert.equal(field(tab.container, 'freq'), undefined)
  tab.svg.props.onPointermove({ pointerId: 1, clientX: x + 80, clientY: 20 })
  tab.svg.props.onPointerup({ pointerId: 1 })
  assert.equal(tab.calls.edit, edits)
  // The drag of the previous device's band is not committed into the new one.
  assert.equal(tab.calls.commit, 0)
  tab.app.unmount()
})

test('a drag keeps the offset between the pointer and the node centre', async() => {
  const tab = mountTab()
  const x = geometry.freqToX(1000, 600)
  nodes(tab.container)[5].props.onPointerdown({ button: 0, pointerId: 1, clientX: x + 4, clientY: 77 })
  tab.svg.props.onPointermove({ pointerId: 1, clientX: x + 14, clientY: 77 })
  tab.svg.props.onPointerup({ pointerId: 1 })
  const band = tab.state.params.eq[5]
  assert.ok(Math.abs(band.freq - geometry.xToFreq(x + 10, 600)) < 1, `${band.freq}`)
  assert.equal(band.gain, 0)
  assert.equal(tab.calls.commit, 1)
  tab.app.unmount()
})

test('a right-button press does not start a drag', async() => {
  const tab = mountTab()
  nodes(tab.container)[0].props.onPointerdown({ button: 2, pointerId: 1, clientX: 0, clientY: 0 })
  tab.svg.props.onPointermove({ pointerId: 1, clientX: 300, clientY: 45 })
  tab.svg.props.onPointerup({ pointerId: 1 })
  assert.equal(tab.calls.edit, 0)
  assert.equal(tab.calls.commit, 0)
  tab.app.unmount()
})

test('double-clicking empty space adds a peaking node there', async() => {
  const tab = mountTab()
  const background = byAttr(tab.container, 'data-role', 'background')
  background.props.onDblclick({ clientX: 300, clientY: 30 })
  await nextTick()
  assert.equal(nodes(tab.container).length, 11)
  const added = tab.state.params.eq.at(-1)
  assert.equal(added.type, 'peaking')
  assert.equal(added.q, 1.4)
  assert.ok(Math.abs(added.gain - geometry.yToGain(30, 150)) < 0.06)
  assert.ok(Math.abs(added.freq - geometry.xToFreq(300, 600)) < 1)
  assert.ok(tab.calls.commit >= 1)
  tab.app.unmount()
})

test('a full curve refuses another node and says why', async() => {
  const eq = Array.from({ length: 16 }, (_, i) => peak(20 * 2 ** (i * 0.6)))
  const tab = mountTab({ eq })
  byAttr(tab.container, 'data-role', 'background').props.onDblclick({ clientX: 300, clientY: 30 })
  await nextTick()
  assert.equal(nodes(tab.container).length, 16)
  assert.equal(tab.calls.edit, 0)
  const alert = findAll(tab.container, n => n.props?.role == 'alert')[0]
  assert.match(textOf(alert), /player__sound_effect_eq_band_full/)
  tab.app.unmount()
})

test('Delete removes the selected node, and so does a right-click', async() => {
  const tab = mountTab()
  const node = nodes(tab.container)[2]
  node.props.onFocus()
  await nextTick()
  node.props.onKeydown({ key: 'Delete', preventDefault() {} })
  await nextTick()
  assert.equal(nodes(tab.container).length, 9)
  assert.ok(!tab.state.params.eq.some(b => b.freq == 125))
  nodes(tab.container)[0].props.onContextmenu({ preventDefault() {} })
  await nextTick()
  assert.equal(nodes(tab.container).length, 8)
  assert.equal(tab.state.params.eq[0].freq, 62)
  tab.app.unmount()
})

test('consecutive Deletes remove only the visibly selected node', async() => {
  const tab = mountTab()
  const selectedFreq = () => field(tab.container, 'freq')?.props.value
  const selectedNodes = () => nodes(tab.container).filter(n => n.props.class.includes('selected'))
  const node = nodes(tab.container)[2]
  node.props.onFocus()
  await nextTick()
  node.props.onKeydown({ key: 'Delete', preventDefault() {} })
  await nextTick()
  assert.deepEqual(tab.state.params.eq.map(b => b.freq), [31, 62, 250, 500, 1000, 2000, 4000, 8000, 16000])
  assert.equal(selectedFreq(), '250', 'selection moves to the neighbour')
  assert.equal(selectedNodes().length, 1)
  assert.equal(selectedNodes()[0].props['data-band'], 2)
  // The same element keeps focus and now shows the selection; Delete removes exactly that band
  nodes(tab.container)[2].props.onKeydown({ key: 'Delete', preventDefault() {} })
  await nextTick()
  assert.deepEqual(tab.state.params.eq.map(b => b.freq), [31, 62, 500, 1000, 2000, 4000, 8000, 16000])
  assert.equal(selectedFreq(), '500')

  // Deleting the last band selects the new last one
  const last = nodes(tab.container)[7]
  last.props.onFocus()
  await nextTick()
  const focused = []
  for (const n of nodes(tab.container)) n.focus = () => focused.push(n.props['data-band'])
  last.props.onKeydown({ key: 'Delete', preventDefault() {} })
  await nextTick()
  assert.equal(selectedFreq(), '8000')
  assert.deepEqual(focused, [6], 'focus moves to the newly selected node')
  tab.app.unmount()
})

test('Delete on a focused but unselected node selects it instead of removing it', async() => {
  const tab = mountTab()
  const node = nodes(tab.container)[4]
  node.props.onFocus()
  await nextTick()
  byAttr(tab.container, 'data-role', 'background').props.onPointerdown({ button: 0 })
  await nextTick()
  assert.equal(field(tab.container, 'freq'), undefined)
  node.props.onKeydown({ key: 'Delete', preventDefault() {} })
  await nextTick()
  assert.equal(tab.state.params.eq.length, 10)
  assert.equal(field(tab.container, 'freq').props.value, '500')
  tab.app.unmount()
})

test('removing another node keeps the selected band selected', async() => {
  const tab = mountTab()
  nodes(tab.container)[3].props.onFocus()
  await nextTick()
  nodes(tab.container)[0].props.onContextmenu({ preventDefault() {} })
  await nextTick()
  assert.equal(field(tab.container, 'freq').props.value, '250')
  nodes(tab.container)[8].props.onContextmenu({ preventDefault() {} })
  await nextTick()
  assert.equal(field(tab.container, 'freq').props.value, '250')
  tab.app.unmount()
})

test('handled node keys are kept from the app hotkeys; Backspace acts like Delete', async() => {
  const tab = mountTab()
  const node = nodes(tab.container)[5]
  node.props.onFocus()
  await nextTick()
  for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
    const down = { key, preventDefault() {} }
    node.props.onKeydown(down)
    assert.equal(down.lx_handled, true, `${key} down`)
    const up = { key }
    node.props.onKeyup(up)
    assert.equal(up.lx_handled, true, `${key} up`)
  }
  // Backspace (the Mac delete key) removes the node and never reaches the song list's back hotkey.
  const backspace = { key: 'Backspace', preventDefault() {} }
  node.props.onKeydown(backspace)
  assert.equal(backspace.lx_handled, true)
  const backspaceUp = { key: 'Backspace' }
  node.props.onKeyup(backspaceUp)
  assert.equal(backspaceUp.lx_handled, true)
  await nextTick()
  assert.equal(tab.state.params.eq.length, 9)
  const del = { key: 'Delete', preventDefault() {} }
  nodes(tab.container)[5].props.onKeydown(del)
  assert.equal(del.lx_handled, true)
  await nextTick()
  assert.equal(tab.state.params.eq.length, 8)
  tab.app.unmount()
})

test('arrow keys step frequency by 1/12 octave and gain by 0.5 dB', async() => {
  const tab = mountTab()
  const node = nodes(tab.container)[5]
  node.props.onFocus()
  node.props.onKeydown({ key: 'ArrowRight', preventDefault() {} })
  assert.ok(Math.abs(tab.state.params.eq[5].freq - 1000 * 2 ** (1 / 12)) < 1)
  node.props.onKeydown({ key: 'ArrowUp', preventDefault() {} })
  node.props.onKeydown({ key: 'ArrowUp', preventDefault() {} })
  node.props.onKeydown({ key: 'ArrowDown', preventDefault() {} })
  assert.equal(tab.state.params.eq[5].gain, 0.5)
  tab.app.unmount()
})

test('the wheel changes Q of peaking nodes only', async() => {
  const tab = mountTab({ eq: [peak(1000, 0, 1), { type: 'lowshelf', freq: 100, gain: 3, q: 0.7 }] })
  let prevented = 0
  nodes(tab.container)[0].props.onWheel({ deltaY: -100, preventDefault() { prevented++ } })
  assert.ok(Math.abs(tab.state.params.eq[0].q - 1.1) < 1e-9)
  assert.equal(prevented, 1)
  nodes(tab.container)[1].props.onWheel({ deltaY: -100, preventDefault() { prevented++ } })
  assert.equal(tab.state.params.eq[1].q, 0.7)
  assert.equal(prevented, 1, 'shelf nodes let the page scroll')
  tab.app.unmount()
})

test('the inspector disables Q for shelf nodes and clamps typed values', async() => {
  const tab = mountTab({ eq: [{ type: 'lowshelf', freq: 100, gain: 3, q: 0.7 }, peak(1000, 2, 1)] })
  assert.equal(field(tab.container, 'freq'), undefined, 'no inspector before a node is selected')
  nodes(tab.container)[0].props.onFocus()
  await nextTick()
  assert.equal(field(tab.container, 'q').props.disabled, true)
  assert.equal(field(tab.container, 'type').props.value, 'lowshelf')

  nodes(tab.container)[1].props.onFocus()
  await nextTick()
  assert.equal(field(tab.container, 'q').props.disabled, false)
  const target = { value: '99999' }
  field(tab.container, 'freq').props.onChange({ target })
  await nextTick()
  assert.equal(tab.state.params.eq[1].freq, 20000)
  assert.equal(target.value, '20000')
  const commits = tab.calls.commit
  field(tab.container, 'type').props.onChange({ target: { value: 'highshelf' } })
  await nextTick()
  assert.equal(tab.state.params.eq[1].type, 'highshelf')
  assert.equal(tab.calls.commit, commits + 1)
  assert.equal(field(tab.container, 'q').props.disabled, true)

  byAttr(tab.container, 'data-action', 'delete-band').props.onClick()
  await nextTick()
  assert.equal(nodes(tab.container).length, 1)
  tab.app.unmount()
})

test('preamp readout shows the preamp the player applies', async() => {
  const eq = [peak(1000, 6, 1), peak(4000, 3, 2)]
  const correction = { id: 'autoeq:X', name: 'X', source: 'autoeq', bands: [peak(100, 4, 1)] }
  const tab = mountTab({ eq, correction, correctionEnabled: true, preamp: 10 ** (-7.25 / 20) })
  assert.match(textOf(tab.container), /player__sound_effect_eq_preamp:\{"db":"−7\.3"\}/)
  tab.state.preamp = 10 ** (-3 / 20)
  await nextTick()
  assert.match(textOf(tab.container), /player__sound_effect_eq_preamp:\{"db":"−3\.0"\}/)
  // Dragging never recomputes it in the panel.
  const x = geometry.freqToX(1000, 600)
  nodes(tab.container)[0].props.onPointerdown({ button: 0, pointerId: 1, clientX: x, clientY: 75 })
  tab.svg.props.onPointermove({ pointerId: 1, clientX: x + 30, clientY: 50 })
  tab.svg.props.onPointerup({ pointerId: 1 })
  await nextTick()
  assert.equal(tab.calls.autoPreamp, 0)
  assert.ok(byAttr(tab.container, 'data-curve', 'total'), 'correction on: total curve drawn')
  tab.state.correctionEnabled = false
  await nextTick()
  assert.equal(byAttr(tab.container, 'data-curve', 'total'), undefined)
  assert.ok(byAttr(tab.container, 'data-curve', 'scene'))
  tab.app.unmount()

  const flat = mountTab({ eq: [peak(1000, -3)] })
  assert.match(textOf(flat.container), /player__sound_effect_eq_preamp:\{"db":"0\.0"\}/)
  flat.app.unmount()
})

test('importing a bad AutoEq file shows the error and changes nothing', async() => {
  const tab = mountTab({ readText: 'Filter 1: ON PK Fc abc Hz' })
  byAttr(tab.container, 'data-action', 'import-autoeq').props.onClick()
  await settle()
  await nextTick()
  const alert = findAll(tab.container, n => n.props?.role == 'alert')[0]
  assert.equal(textOf(alert), 'player__sound_effect_correction_import_invalid')
  assert.equal(tab.calls.setCorrection.length, 0)
  assert.deepEqual(tab.calls.dialog[0].filters[0].extensions, ['txt'])
  tab.app.unmount()
})

test('a good AutoEq file becomes a clamped, enabled correction', async() => {
  const tab = mountTab({ readText: VALID_AUTOEQ })
  byAttr(tab.container, 'data-action', 'import-autoeq').props.onClick()
  await settle()
  assert.equal(tab.calls.setCorrection.length, 1)
  const c = tab.calls.setCorrection[0]
  assert.equal(c.name, 'HD 650')
  assert.equal(c.source, 'import')
  assert.match(c.id, /^import:/)
  assert.deepEqual(c.bands, [
    { type: 'lowshelf', freq: 105, gain: 5.5, q: 0.7 },
    // Clamped to the correction limits, which keep measured wide-Q and large-gain bands.
    { type: 'peaking', freq: 20000, gain: -24, q: 0.1 },
    { type: 'peaking', freq: 60, gain: 18, q: 0.18 },
  ])
  tab.app.unmount()
})

test('the correction picker loads the database only when opened', async() => {
  const database = [{ id: 'autoeq:Sennheiser HD 650', name: 'Sennheiser HD 650', source: 'oratory1990' }]
  const saved = { id: 'import:a', name: 'My file', source: 'import', bands: [peak(1000, -1)] }
  const tab = mountTab({ database, corrections: [saved] })
  assert.equal(tab.calls.load, 0)
  byAttr(tab.container, 'data-action', 'open-correction').props.onClick()
  await settle()
  await nextTick()
  assert.equal(tab.calls.load, 1)

  byAttr(tab.container, 'data-field', 'search').props.onInput({ target: { value: 'hd 6' } })
  await nextTick()
  const result = findAll(tab.container, n => n.props?.['data-headphone'] != null)
  assert.equal(result.length, 1)
  assert.match(textOf(result[0]), /Sennheiser HD 650/)
  result[0].props.onClick()
  await nextTick()
  assert.equal(tab.calls.setCorrection.at(-1).id, 'autoeq:Sennheiser HD 650')
  assert.equal(byAttr(tab.container, 'data-field', 'search'), undefined, 'picking closes the picker')

  byAttr(tab.container, 'data-action', 'open-correction').props.onClick()
  await settle()
  await nextTick()
  await byAttr(tab.container, 'data-remove-correction', 'import:a').props.onClick()
  await settle()
  assert.deepEqual(tab.calls.remove, ['import:a'])
  tab.app.unmount()
})

test('the picker is a region, and removing an imported correction asks first', async() => {
  const imported = { id: 'import:a', name: 'My file', source: 'import', bands: [peak(1000, -1)] }
  const picked = { id: 'autoeq:B', name: 'B', source: 'autoeq', bands: [peak(1000, -1)] }
  let tab = mountTab({ corrections: [imported, picked], confirmResult: false })
  byAttr(tab.container, 'data-action', 'open-correction').props.onClick()
  await settle()
  const picker = findAll(tab.container, n => n.props?.role == 'region')[0]
  assert.ok(picker)
  assert.equal(findAll(tab.container, n => n.props?.role == 'dialog').length, 0)
  assert.equal(byAttr(tab.container, 'data-action', 'open-correction').props['aria-haspopup'], undefined)
  await byAttr(tab.container, 'data-remove-correction', 'import:a').props.onClick()
  await settle()
  assert.equal(tab.calls.confirm.length, 1)
  assert.match(tab.calls.confirm[0].message, /player__sound_effect_correction_remove_confirm.*My file/)
  assert.deepEqual(tab.calls.remove, [])
  // Database picks can be picked again, so they go without asking.
  await byAttr(tab.container, 'data-remove-correction', 'autoeq:B').props.onClick()
  await settle()
  assert.deepEqual(tab.calls.remove, ['autoeq:B'])
  assert.equal(tab.calls.confirm.length, 1)
  tab.app.unmount()

  tab = mountTab({ corrections: [imported], confirmResult: true })
  byAttr(tab.container, 'data-action', 'open-correction').props.onClick()
  await settle()
  await byAttr(tab.container, 'data-remove-correction', 'import:a').props.onClick()
  await settle()
  assert.deepEqual(tab.calls.remove, ['import:a'])
  tab.app.unmount()
})

test('the saved list starts with the way back to no correction', async() => {
  const saved = { id: 'import:a', name: 'My file', source: 'import', bands: [peak(1000, -1)] }
  const tab = mountTab({ corrections: [saved], correction: saved, correctionEnabled: true })
  byAttr(tab.container, 'data-action', 'open-correction').props.onClick()
  await settle()
  const detach = byAttr(tab.container, 'data-action', 'detach-correction')
  assert.equal(detach.props['aria-pressed'], false)
  assert.equal(findAll(tab.container, n => n.type == 'button' && n.props['aria-pressed'] === true).map(textOf).join(), 'My file')
  detach.props.onClick()
  await nextTick()
  assert.deepEqual(tab.calls.setCorrection, [null])
  assert.equal(byAttr(tab.container, 'data-field', 'search'), undefined, 'the list closes')
  tab.app.unmount()
})

test('Escape in the headphone search closes the list and nothing else', async() => {
  const tab = mountTab()
  const open = () => byAttr(tab.container, 'data-action', 'open-correction')
  open().props.onClick()
  await settle()
  assert.equal(open().props['aria-expanded'], true)
  const event = { key: 'Escape' }
  byAttr(tab.container, 'data-field', 'search').props.onKeydown(event)
  await nextTick()
  assert.equal(event.lx_handled, true, 'the panel around it stays open')
  assert.equal(byAttr(tab.container, 'data-field', 'search'), undefined)
  assert.equal(open().props['aria-expanded'], false)
  tab.app.unmount()
})

test('a full correction list is reported instead of adding', async() => {
  let tab = mountTab({ readText: VALID_AUTOEQ, correctionFull: true })
  byAttr(tab.container, 'data-action', 'import-autoeq').props.onClick()
  await settle()
  await nextTick()
  assert.match(textOf(findAll(tab.container, n => n.props?.role == 'alert')[0]), /player__sound_effect_correction_limit:\{"num":100\}/)
  tab.app.unmount()

  const database = [{ id: 'autoeq:Sennheiser HD 650', name: 'Sennheiser HD 650', source: 'oratory1990' }]
  tab = mountTab({ database, correctionFull: true })
  byAttr(tab.container, 'data-action', 'open-correction').props.onClick()
  await settle()
  await nextTick()
  byAttr(tab.container, 'data-field', 'search').props.onInput({ target: { value: 'hd' } })
  await nextTick()
  findAll(tab.container, n => n.props?.['data-headphone'] != null)[0].props.onClick()
  await nextTick()
  assert.ok(byAttr(tab.container, 'data-field', 'search'), 'the picker stays open')
  assert.match(textOf(tab.container), /player__sound_effect_correction_limit:\{"num":100\}/)
  tab.app.unmount()
})

test('the correction switch toggles the layer', async() => {
  const correction = { id: 'autoeq:X', name: 'X', source: 'autoeq', bands: [peak(100, 4, 1)] }
  const tab = mountTab({ correction, correctionEnabled: true })
  const toggle = byAttr(tab.container, 'role', 'switch')
  assert.equal(toggle.props['aria-checked'], true)
  toggle.props.onClick()
  assert.deepEqual(tab.calls.enabled, [false])
  byAttr(tab.container, 'data-action', 'reset').props.onClick()
  assert.equal(tab.calls.reset, 1)
  tab.app.unmount()
})

test('filled switches and scene chips use the theme contrast colour for text', () => {
  const fs = require('node:fs')
  for (const [file, selector] of [['EqualizerTab.vue', '&.on'], ['SceneBar.vue', '&.active']]) {
    const source = fs.readFileSync(path.join(dir, file), 'utf8')
    const rule = source.slice(source.indexOf(`${selector} {`)).match(/\{([^}]*)\}/)[1]
    assert.match(rule, /background-color:\s*var\(--color-accent\)/, file)
    assert.match(rule, /(?:^|\s)color:\s*var\(--color-on-accent\)/, file)
  }
})
