const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')
const test = require('node:test')
const babel = require('@babel/core')
const { compileScript, parse } = require('@vue/compiler-sfc')
const vue = require('vue')

const dir = path.join(__dirname, '../../src/renderer/views/Setting/components')
const pickerFile = path.join(dir, 'FallbackSourcePicker.vue')
const pickerSource = fs.readFileSync(pickerFile, 'utf8')
const fallbackSource = fs.readFileSync(path.join(dir, 'ApiFallbackSources.vue'), 'utf8')

// Compiles only the script, so setup() can run without rendering the pug template.
const loadSetup = filename => {
  const { descriptor, errors } = parse(fs.readFileSync(filename, 'utf8'), { filename })
  assert.deepEqual(errors, [])
  const script = compileScript(descriptor, { id: 'test', genDefaultAs: '__sfc__' })
  const { code } = babel.transformSync(`${script.content}\nexport default __sfc__`, {
    babelrc: false,
    configFile: false,
    filename: `${filename}.ts`,
    presets: [[require.resolve('@babel/preset-typescript'), { allExtensions: true }]],
    plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')],
  })
  const loaded = new Module(filename, module)
  loaded.filename = filename
  loaded.paths = Module._nodeModulePaths(dir)
  const originalLoad = Module._load
  Module._load = (request, parent, isMain) => request == '@common/utils/vueTools'
    ? vue
    : originalLoad(request, parent, isMain)
  try {
    loaded._compile(code, filename)
  } finally {
    Module._load = originalLoad
  }
  return loaded.exports.default
}
const Picker = loadSetup(pickerFile)

const sources = () => [
  { id: 'gd', label: 'GD 音乐台', shortName: 'GD 音乐台', group: 'other', subGroup: '' },
  { id: 'i1', label: '裤佬SVIP音源 · ikun', shortName: '裤佬SVIP音源', group: 'ikun', subGroup: '推荐' },
  { id: 'g1', label: 'aya · guoyue', shortName: 'aya', desc: 'v1.0.2', group: 'guoyue', subGroup: '一般' },
  { id: 'g2', label: 'fish_music · guoyue', shortName: 'fish_music', group: 'guoyue', subGroup: '一般' },
  { id: 'g3', label: '星海音乐源 · guoyue', shortName: '星海音乐源', group: 'guoyue', subGroup: '优质' },
]
const groups = [
  { id: 'pdone', name: 'pdone' },
  { id: 'ikun', name: 'ikun' },
  { id: 'guoyue', name: 'guoyue' },
  { id: 'other', name: '其他' },
]

const mount = (overrides = {}) => {
  const props = vue.reactive({ show: false, sources: sources(), groups, ...overrides })
  const events = []
  let exposed
  const scope = vue.effectScope()
  scope.run(() => Picker.setup(props, {
    emit: (...args) => events.push(args),
    expose: value => { exposed = value },
    attrs: {},
    slots: {},
  }))
  return { props, events, vm: exposed }
}
const sectionsOf = vm => vm.sections.value.map(section => [section.name, section.items.map(item => item.id)])

test('only groups with addable sources get a tab, with counts', () => {
  const { vm } = mount()
  assert.deepEqual(vm.tabs.value.map(tab => [tab.id, tab.count]), [['ikun', 1], ['guoyue', 3], ['other', 1]])
})

test('opening resets search and selection and lands on the first non-empty tab', async() => {
  const { props, vm } = mount()
  vm.query.value = 'x'
  vm.selectedIds.value = ['g1']
  props.show = true
  await vue.nextTick()
  assert.equal(vm.query.value, '')
  assert.deepEqual(vm.selectedIds.value, [])
  assert.equal(vm.activeTab.value, 'ikun')
})

test('a repository tab is split into collapsible folders', async() => {
  const { props, vm } = mount()
  props.show = true
  await vue.nextTick()
  vm.activeTab.value = 'guoyue'
  assert.deepEqual(sectionsOf(vm), [['一般', ['g1', 'g2']], ['优质', ['g3']]])
  vm.toggleSection('guoyue:一般')
  assert.deepEqual([...vm.collapsedSections.value], ['guoyue:一般'])
  vm.toggleSection('guoyue:一般')
  assert.deepEqual([...vm.collapsedSections.value], [])
})

test('search spans every group, matches all words and ignores case', () => {
  const { vm } = mount()
  vm.query.value = '  GUOYUE  一般 '
  assert.deepEqual(sectionsOf(vm), [['', ['g1', 'g2']]])
  vm.query.value = 'svip'
  assert.deepEqual(sectionsOf(vm), [['', ['i1']]])
  vm.query.value = 'nothing-like-this'
  assert.deepEqual(vm.sections.value, [])
})

test('confirm adds the ticked sources in list order and closes', () => {
  const { events, vm } = mount()
  vm.selectedIds.value = ['g3', 'gd', 'g1']
  vm.confirm()
  assert.deepEqual(events, [['add', ['gd', 'g1', 'g3']], ['update:show', false]])
})

test('confirm with nothing ticked does nothing', () => {
  const { events, vm } = mount()
  vm.confirm()
  assert.deepEqual(events, [])
})

test('the list scrolls inside the dialog instead of growing past the window', () => {
  assert.match(pickerSource, /div\.scroll\(:class="\$style\.list"\)/)
  assert.match(pickerSource, /\.list \{\n {2}flex: auto;\n {2}min-height: 0;\n {2}overflow-y: auto;/)
})

test('the add button opens the picker and adds the picked ids one after another', () => {
  assert.match(fallbackSource, /FallbackSourcePicker\(v-model:show="isShowPicker" :sources="availableSources" :groups="sourceGroups" @add="addSources"\)/)
  assert.doesNotMatch(fallbackSource, /base-menu/)
})

test('the picker strings exist in every language', () => {
  for (const lang of ['zh-cn', 'zh-tw', 'en-us']) {
    const messages = JSON.parse(fs.readFileSync(path.join(__dirname, `../../src/lang/${lang}.json`), 'utf8'))
    for (const key of ['search', 'no_match', 'cancel', 'confirm']) {
      assert.equal(typeof messages[`setting__basic_source_fallback_${key}`], 'string', `${lang} ${key}`)
    }
    assert.match(messages.setting__basic_source_fallback_confirm, /\{count\}/, lang)
  }
})
