const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const { createRenderer, defineComponent, h, nextTick, reactive } = require('vue')
const { loadVueSfc } = require('../../scripts/test-utils/load-vue-sfc')
const loadTsModule = require('../../scripts/test-utils/load-ts-module')

const root = path.resolve(__dirname, '../..')
const dir = path.join(root, 'src/renderer/components/common/SoundEffectBtn')
const policy = loadTsModule(path.join(root, 'src/common/performance/featurePolicy.ts'))
const styleProxy = new Proxy({}, { get: (_, property) => String(property) })
const SCENE_IMPORT_ERROR = 'player__sound_effect_scene_import_invalid'
const SCENE_LIMIT_ERROR = 'player__sound_effect_scene_limit'
const SCENE_EXPORT_ERROR = 'player__sound_effect_scene_export_failed'
const types = loadTsModule(path.join(root, 'src/common/soundEffect/types.ts'))
const BaseTab = loadVueSfc(path.join(root, 'src/renderer/components/base/Tab.vue'), { '@common/utils/vueTools': require('vue') }).default
const EmptyState = defineComponent({
  props: ['message'],
  setup(props, { slots }) { return () => h('div', { 'data-empty': '' }, [h('p', props.message), slots.default?.()]) },
})

// addEventListener: v-model of the name field asks for it
const createNode = type => ({ type, props: {}, children: [], parent: null, addEventListener() {} })
const findAll = (node, predicate, matches = []) => {
  if (predicate(node)) matches.push(node)
  for (const child of node.children ?? []) findAll(child, predicate, matches)
  return matches
}
const textOf = node => node.text ?? (node.children ?? []).map(textOf).join('')
const buttons = container => findAll(container, n => n.type == 'button')
const buttonByText = (container, text) => buttons(container).find(n => textOf(n).includes(text))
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
  app.config.globalProperties.$t = key => key
  setup?.(app)
  const container = createNode('#root')
  app.mount(container)
  return { app, container }
}

const builtinIds = ['original', 'pop', 'dance', 'rock', 'classical', 'vocal', 'slow', 'electronic', 'subwoofer', 'soft', 'concert', 'ktv', 'cinema', '8d']
const flat = () => ({ eq: [], space: { reverb: '', mix: 50, panner: { enable: false, speed: 25, radius: 5 } } })
const makeScenes = (users = [{ id: 'user:a', name: 'Mine' }]) => [
  ...builtinIds.map(k => ({ id: `builtin:${k}`, name: `player__sound_effect_scene_${k}`, builtIn: true, ...flat() })),
  ...users.map(u => ({ ...u, builtIn: false, ...flat() })),
]

// Stub of the teleporting menu: lists items as <li>, click emits menu-click
const MenuStub = defineComponent({
  props: { modelValue: Boolean, xy: Object, menus: Array },
  emits: ['update:modelValue', 'menu-click'],
  setup(props, { emit }) {
    return () => props.modelValue
      ? h('ul', props.menus.map(item => h('li', { 'data-action': item.action, onClick: () => emit('menu-click', item) }, item.name)))
      : null
  },
})

const mountSceneBar = ({ scenes = makeScenes(), activeSceneId = 'builtin:original', isModified = false, confirmResult = true, importError = null, readText = '{}', writeError = null } = {}) => {
  const state = reactive({ scenes, activeSceneId, isModified })
  const calls = { select: [], delete: [], saveAs: [], overwrite: [], rename: [], export: [], import: [], confirm: [], writes: [], saveDialogs: [] }
  const SceneBar = loadVueSfc(path.join(dir, 'SceneBar.vue'), {
    '@common/utils/vueTools': require('vue'),
    '@renderer/core/soundEffect/state': {
      soundEffectState: state,
      selectScene: id => calls.select.push(id),
      deleteScene: id => calls.delete.push(id),
      saveSceneAs: name => calls.saveAs.push(name),
      overwriteScene: id => calls.overwrite.push(id),
      renameScene: (id, name) => calls.rename.push([id, name]),
      exportScene: (id, name) => { calls.export.push([id, name]); return '{"exported":true}' },
      importScene: json => {
        if (importError) throw new Error(importError)
        calls.import.push(json)
        return { id: 'user:imported', name: 'Imported', builtIn: false }
      },
      SCENE_IMPORT_ERROR,
      SCENE_LIMIT_ERROR,
      SCENE_EXPORT_ERROR,
    },
    '@renderer/plugins/Dialog': { dialog: { confirm: async options => { calls.confirm.push(options); return confirmResult } } },
    '@renderer/plugins/i18n': { useI18n: () => (key, params) => params ? `${key}:${JSON.stringify(params)}` : key },
    '@renderer/utils/ipc': {
      showSelectDialog: async() => ({ canceled: false, filePaths: ['/tmp/in.json'] }),
      openSaveDir: async options => { calls.saveDialogs.push(options); return { canceled: false, filePath: '/tmp/out.json' } },
    },
    '@common/utils/nodejs': {
      readFile: async() => Buffer.from(readText),
      saveStrToFile: async(file, text) => {
        if (writeError) throw new Error(writeError)
        calls.writes.push([file, text])
      },
    },
    '@renderer/components/base/Menu.vue': MenuStub,
    '@common/soundEffect/types': types,
  }).default
  const mounted = mountComponent(SceneBar)
  return { ...mounted, state, calls }
}

const mountPanel = ({ mode = 'effects', panelTab = 'eq', deviceLabel = 'HD 650', advancedEQ = null } = {}) => {
  const appSetting = reactive({
    'performance.features.soundEffects': 'onDemand',
    'player.soundEffect.mode': mode,
    'player.soundEffect.panelTab': panelTab,
    'player.soundEffect.advancedEQ': advancedEQ,
    'player.soundEffect.pitchShifter.playbackRate': 1,
  })
  const updates = []
  const marker = name => defineComponent({ render: () => h('span', name) })
  const Panel = loadVueSfc(path.join(dir, 'index.vue'), {
    '@common/performance/featurePolicy': policy,
    '@common/utils/vueTools': require('vue'),
    '@common/soundEffect/eqMath': { effectiveBands: () => [] },
    '@renderer/store/setting': { appSetting, updateSetting: s => { updates.push(s); Object.assign(appSetting, s) } },
    '@renderer/core/soundEffect/state': { soundEffectState: reactive({ deviceLabel, params: { space: { reverb: '' } } }) },
    '@renderer/utils/soundEffect': { isSoundEffectAudible: () => false },
    './SoundEffectMode.vue': defineComponent({ props: { compact: Boolean }, render() { return h('span', { 'data-compact': String(this.compact) }, 'mode-selector') } }),
    './SceneBar.vue': marker('scene-bar'),
    './SpaceTab.vue': marker('space-editor'),
    './PitchShifter.vue': marker('pitch-editor'),
    './EqualizerTab.vue': marker('equalizer-editor'),
  }).default
  const MaterialModal = defineComponent({
    setup(_, { slots }) { return () => h('div', slots.default?.()) },
  })
  const mounted = mountComponent(Panel, app => {
    app.component('MaterialModal', MaterialModal)
    app.component('BaseTab', BaseTab)
    app.component('CommonEmptyState', EmptyState)
    app.component('SvgIcon', defineComponent({ props: ['name'], render() { return h('i', { 'data-icon': this.name }) } }))
  })
  return { ...mounted, appSetting, updates }
}

test('top row shows mode, device and scenes', async() => {
  const bar = mountSceneBar()
  const chips = buttons(bar.container).filter(n => 'aria-pressed' in n.props)
  assert.equal(chips.length, 15, '14 built-in scenes plus one user scene')
  assert.equal(textOf(chips[0]), 'player__sound_effect_scene_original')
  assert.equal(textOf(chips[14]), 'Mine')
  bar.app.unmount()

  const panel = mountPanel()
  const text = textOf(panel.container)
  assert.match(text, /mode-selector/)
  assert.match(text, /HD 650/)
  assert.match(text, /scene-bar/)
  assert.ok(findAll(panel.container, n => n.props?.['data-icon'] == 'ui-headphones').length > 0)
  panel.app.unmount()

  const empty = mountPanel({ deviceLabel: '' })
  assert.match(textOf(empty.container), /player__sound_effect_device_default/)
  empty.app.unmount()
})

test('clicking a scene selects it once', async() => {
  const bar = mountSceneBar()
  await buttonByText(bar.container, 'player__sound_effect_scene_rock').props.onClick()
  await nextTick()
  assert.deepEqual(bar.calls.select, ['builtin:rock'])
  bar.app.unmount()
})

test('modified marker follows isModified', async() => {
  const bar = mountSceneBar({ activeSceneId: 'builtin:pop' })
  const active = () => buttons(bar.container).find(n => n.props['aria-pressed'] === true)
  assert.equal(textOf(active()), 'player__sound_effect_scene_pop')
  bar.state.isModified = true
  await nextTick()
  assert.match(textOf(active()), /player__sound_effect_scene_pop.*player__sound_effect_scene_modified/)
  const others = buttons(bar.container).filter(n => n.props['aria-pressed'] === false)
  assert.ok(others.every(n => !textOf(n).includes('scene_modified')))
  bar.app.unmount()
})

test('tab choice is remembered', async() => {
  const panel = mountPanel()
  await buttonByText(panel.container, 'player__sound_effect_tab_space').props.onClick()
  await nextTick()
  assert.deepEqual(panel.updates, [{ 'player.soundEffect.panelTab': 'space' }])
  assert.match(textOf(panel.container), /space-editor/)
  assert.doesNotMatch(textOf(panel.container), /equalizer-editor/)
  panel.app.unmount()
})

test('original mode disables the pages and shows the tip', async() => {
  const panel = mountPanel({ mode: 'original' })
  const text = textOf(panel.container)
  assert.match(text, /player__sound_effect_mode_original_edit_tip/)
  assert.doesNotMatch(text, /equalizer-editor|space-editor|pitch-editor/)
  panel.app.unmount()
})

test('the tip in original mode turns the effects on', async() => {
  const panel = mountPanel({ mode: 'original' })
  await buttonByText(panel.container, 'player__sound_effect_mode_turn_on').props.onClick()
  await nextTick()
  assert.deepEqual(panel.updates, [{ 'player.soundEffect.mode': 'effects' }])
  assert.match(textOf(panel.container), /equalizer-editor/)
  assert.doesNotMatch(textOf(panel.container), /player__sound_effect_mode_original_edit_tip/)
  panel.app.unmount()
})

test('the scene equalizer gives way to the advanced one and leads to it', async() => {
  const panel = mountPanel({ advancedEQ: { version: 1 } })
  assert.match(textOf(panel.container), /advanced_eq_active/)
  assert.doesNotMatch(textOf(panel.container), /equalizer-editor/)
  await buttonByText(panel.container, 'advanced_eq_open').props.onClick()
  assert.deepEqual(panel.updates, [{ 'player.soundEffect.panelTab': 'advanced' }])
  panel.app.unmount()
})

const openContextMenu = async(bar, text) => {
  buttonByText(bar.container, text).props.onContextmenu({ preventDefault() {}, clientX: 5, clientY: 6 })
  await nextTick()
}
const menuItem = (bar, action) => findAll(bar.container, n => n.props?.['data-action'] == action)[0]
const openAddMenu = async bar => {
  const add = findAll(bar.container, n => n.props?.['aria-haspopup'])[0]
  add.props.onClick({ currentTarget: { getBoundingClientRect: () => ({ left: 1, bottom: 2 }) } })
  await nextTick()
}

test('deleting a user scene asks first', async() => {
  let bar = mountSceneBar({ confirmResult: false })
  await openContextMenu(bar, 'Mine')
  await menuItem(bar, 'delete').props.onClick()
  await settle()
  assert.equal(bar.calls.confirm.length, 1)
  assert.match(bar.calls.confirm[0].message, /player__sound_effect_scene_remove_confirm.*Mine/)
  assert.deepEqual(bar.calls.delete, [])
  bar.app.unmount()

  bar = mountSceneBar({ confirmResult: true })
  await openContextMenu(bar, 'Mine')
  await menuItem(bar, 'delete').props.onClick()
  await settle()
  assert.deepEqual(bar.calls.delete, ['user:a'])
  bar.app.unmount()
})

test('built-in scenes have no context menu', async() => {
  const bar = mountSceneBar()
  assert.equal(buttonByText(bar.container, 'player__sound_effect_scene_rock').props.onContextmenu, undefined)
  bar.app.unmount()
})

test('overwrite and export use the right scene', async() => {
  const bar = mountSceneBar()
  await openContextMenu(bar, 'Mine')
  await menuItem(bar, 'overwrite').props.onClick()
  await settle()
  assert.deepEqual(bar.calls.overwrite, ['user:a'])
  await openContextMenu(bar, 'Mine')
  await menuItem(bar, 'export').props.onClick()
  await settle()
  assert.deepEqual(bar.calls.writes, [['/tmp/out.json', '{"exported":true}']])
  bar.app.unmount()
})

test('import errors are shown, nothing added', async() => {
  const bar = mountSceneBar({ importError: SCENE_IMPORT_ERROR, readText: 'not json' })
  const before = buttons(bar.container).length
  await openAddMenu(bar)
  await menuItem(bar, 'import').props.onClick()
  await settle()
  await nextTick()
  const alert = findAll(bar.container, n => n.props?.role == 'alert')[0]
  assert.equal(textOf(alert), SCENE_IMPORT_ERROR)
  assert.equal(bar.calls.import.length, 0)
  assert.equal(buttons(bar.container).length, before)
  bar.app.unmount()
})

test('a successful import reads the chosen file', async() => {
  const bar = mountSceneBar({ readText: '{"a":1}' })
  await openAddMenu(bar)
  await menuItem(bar, 'import').props.onClick()
  await settle()
  assert.deepEqual(bar.calls.import, ['{"a":1}'])
  bar.app.unmount()
})

test('the top container is a single row of mode, device and scene bar', async() => {
  const panel = mountPanel()
  const top = findAll(panel.container, n => n.type == 'header' && n.props.class == 'top')[0]
  assert.ok(top, 'top container exists')
  const items = top.children.map(n => n.props?.['data-compact'] != null ? 'mode' : n.props?.class == 'device' ? 'device' : textOf(n) == 'scene-bar' ? 'scene-bar' : '?')
  assert.deepEqual(items, ['mode', 'device', 'scene-bar'])
  assert.equal(top.children[0].props['data-compact'], 'true', 'mode is compact so its description cannot wrap the row')
  panel.app.unmount()

  const source = require('node:fs').readFileSync(path.join(dir, 'index.vue'), 'utf8')
  const rule = source.match(/\.top \{([^}]*)\}/)[1]
  assert.match(rule, /flex-flow:\s*row nowrap/)
  assert.doesNotMatch(rule, /column/)
})

test('compact mode keeps the mode buttons and drops the description', async() => {
  const { createSSRApp } = require('vue')
  const { renderToString } = require('@vue/server-renderer')
  const appSetting = reactive({ 'player.soundEffect.mode': 'effects' })
  const Mode = loadVueSfc(path.join(dir, 'SoundEffectMode.vue'), {
    '@common/utils/vueTools': require('vue'),
    '@renderer/store/setting': { appSetting, updateSetting() {} },
  }).default
  const render = compact => {
    const app = createSSRApp({ render: () => h(Mode, { compact }) })
    app.config.globalProperties.$style = styleProxy
    app.config.globalProperties.$t = key => key
    app.component('BaseTab', BaseTab)
    return renderToString(app)
  }
  const full = await render(false)
  const compact = await render(true)
  assert.match(full, /player__sound_effect_mode_effects_desc/)
  assert.doesNotMatch(compact, /_desc/)
  assert.match(compact, /player__sound_effect_mode_original/)
  assert.match(compact, /player__sound_effect_mode_effects/)
})

test('the scene group is labelled as the scene list', async() => {
  const bar = mountSceneBar()
  const group = findAll(bar.container, n => n.props?.role == 'group')[0]
  assert.equal(group.props['aria-label'], 'player__sound_effect_scene_list')
  bar.app.unmount()
})

const nameField = bar => findAll(bar.container, n => n.type == 'input')[0]

test('Escape in the name field ends the naming and nothing else', async() => {
  const bar = mountSceneBar()
  await openAddMenu(bar)
  await menuItem(bar, 'saveAs').props.onClick()
  await settle()
  assert.ok(nameField(bar))
  assert.ok(findAll(bar.container, n => n.props?.role == 'group')[0].props.class.includes('hidden'), 'the scenes make room for the name')

  const event = { key: 'Escape' }
  nameField(bar).props.onKeydown(event)
  await nextTick()
  assert.equal(event.lx_handled, true, 'the panel around it stays open')
  assert.equal(nameField(bar), undefined)
  assert.deepEqual(bar.calls.saveAs, [])
  assert.doesNotMatch(findAll(bar.container, n => n.props?.role == 'group')[0].props.class, /hidden/)
  bar.app.unmount()
})

test('Enter saves the name, but not while an input method uses it', async() => {
  const bar = mountSceneBar()
  await openAddMenu(bar)
  await menuItem(bar, 'saveAs').props.onClick()
  await settle()
  const field = nameField(bar).props
  field['onUpdate:modelValue'](' 夜里听 ')
  field.onKeydown({ key: 'Enter', isComposing: true })
  assert.deepEqual(bar.calls.saveAs, [])
  field.onKeydown({ key: 'Enter' })
  await nextTick()
  assert.deepEqual([bar.calls.saveAs, nameField(bar)], [['夜里听'], undefined])
  bar.app.unmount()
})

test('a mouse wheel moves the scenes sideways', () => {
  const bar = mountSceneBar()
  const { onWheel } = findAll(bar.container, n => n.props?.role == 'group')[0].props
  const currentTarget = { scrollLeft: 100 }
  onWheel({ deltaX: 0, deltaY: 60, currentTarget })
  assert.equal(currentTarget.scrollLeft, 160)
  onWheel({ deltaX: 40, deltaY: 60, currentTarget })
  assert.equal(currentTarget.scrollLeft, 160, 'a touchpad already scrolls sideways by itself')
  bar.app.unmount()
})

test('the add menu can overwrite the modified custom scene', async() => {
  let bar = mountSceneBar({ activeSceneId: 'user:a', isModified: true })
  await openAddMenu(bar)
  const item = menuItem(bar, 'overwriteActive')
  assert.ok(item)
  assert.match(textOf(item), /player__sound_effect_scene_overwrite_current.*Mine/)
  await item.props.onClick()
  await settle()
  assert.deepEqual(bar.calls.overwrite, ['user:a'])
  bar.app.unmount()

  for (const options of [{ activeSceneId: 'user:a', isModified: false }, { activeSceneId: 'builtin:rock', isModified: true }]) {
    bar = mountSceneBar(options)
    await openAddMenu(bar)
    assert.equal(menuItem(bar, 'overwriteActive'), undefined)
    bar.app.unmount()
  }
})

test('an imported scene is selected', async() => {
  const bar = mountSceneBar({ readText: '{"a":1}' })
  await openAddMenu(bar)
  await menuItem(bar, 'import').props.onClick()
  await settle()
  assert.deepEqual(bar.calls.select, ['user:imported'])
  bar.app.unmount()
})

test('a full scene list is reported on import', async() => {
  const bar = mountSceneBar({ importError: SCENE_LIMIT_ERROR })
  await openAddMenu(bar)
  await menuItem(bar, 'import').props.onClick()
  await settle()
  await nextTick()
  const alert = findAll(bar.container, n => n.props?.role == 'alert')[0]
  assert.equal(textOf(alert), `${SCENE_LIMIT_ERROR}:{"num":200}`)
  bar.app.unmount()
})

test('export failures are shown and the suggested file name is safe', async() => {
  const scenes = makeScenes()
  scenes.find(scene => scene.id == 'user:a').name = 'a/b:c*?'
  const bar = mountSceneBar({ scenes, writeError: 'disk full' })
  await openContextMenu(bar, 'a/b:c*?')
  await menuItem(bar, 'export').props.onClick()
  await settle()
  await nextTick()
  assert.equal(bar.calls.saveDialogs[0].defaultPath, 'a_b_c__.json')
  const alert = findAll(bar.container, n => n.props?.role == 'alert')[0]
  assert.equal(textOf(alert), SCENE_EXPORT_ERROR)
  bar.app.unmount()
})

test('advanced EQ can be selected without opening its editor while the panel is closed', async() => {
  const panel = mountPanel()
  const tab = buttonByText(panel.container, 'player__sound_effect_tab_advanced')
  assert.ok(tab)
  tab.props.onClick()
  await nextTick()
  assert.equal(panel.appSetting['player.soundEffect.panelTab'], 'advanced')
  assert.doesNotMatch(textOf(panel.container), /equalizer-editor|pitch-editor/)
  panel.app.unmount()
})

// Compiled value of one declaration of a CSS module class
const styleOf = async(file, className, property) => {
  const less = require('less')
  const postcss = require('postcss')
  const { compileStyleAsync, parse } = require('@vue/compiler-sfc')
  const filename = path.join(root, file)
  const style = parse(require('node:fs').readFileSync(filename, 'utf8'), { filename }).descriptor.styles.find(block => block.module)
  class RendererAlias extends less.FileManager {
    supports(name) { return name.startsWith('@renderer/') }
    loadFile(name, _, options, environment) {
      return super.loadFile(path.join(root, 'src/renderer', name.slice('@renderer/'.length)), '', options, environment)
    }
  }
  const compiled = await compileStyleAsync({
    filename,
    source: style.content,
    id: 'data-v-layer',
    modules: true,
    preprocessLang: style.lang,
    preprocessOptions: { plugins: [{ install: (_, manager) => manager.addFileManager(new RendererAlias()) }] },
  })
  assert.deepEqual(compiled.errors, [])
  let value
  postcss.parse(compiled.code).walkRules(`.${compiled.modules[className]}`, rule => {
    rule.walkDecls(property, declaration => { value = declaration.value })
  })
  return value
}

// Both are teleported into #root, so the z-index alone decides which one is on top and gets the click.
test('the scene menus open above the panel they belong to', async() => {
  const menu = Number(await styleOf('src/renderer/components/base/Menu.vue', 'menu', 'z-index'))
  const panel = Number(await styleOf('src/renderer/components/material/Modal.vue', 'container', 'z-index'))
  assert.ok(menu > panel, `menu layer ${menu} is behind panel layer ${panel}`)
})
