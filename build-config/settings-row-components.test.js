const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const { createSSRApp, h, nextTick, reactive } = require('vue')
const { renderToString } = require('@vue/server-renderer')
const { parse } = require('@vue/compiler-sfc')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')

const root = path.resolve(__dirname, '..')
const commonDir = path.join(root, 'src/renderer/views/Setting/components/common')
const NAMES = ['SettingGroup', 'SettingRow', 'SettingSwitch', 'SettingSegmented', 'SettingSelect', 'FeatureStatusRow']
const styleProxy = new Proxy({}, { get: (_, property) => String(property) })

const appSetting = reactive({})
const mocks = {
  '@renderer/store/setting': { appSetting },
  '@root/lang': { useI18n: () => key => key },
}
const load = name => loadVueSfc(path.join(commonDir, `${name}.vue`), mocks).default
mocks['./SettingRow.vue'] = { __esModule: true, default: load('SettingRow') }

const render = async(component, props = {}, slots = {}) => {
  const app = createSSRApp({ render: () => h(component, props, slots) })
  app.config.globalProperties.$style = styleProxy
  app.config.globalProperties.$t = key => key
  app.component('SettingRow', load('SettingRow'))
  app.component('RouterLink', { props: ['to'], setup: (p, { slots: s }) => () => h('a', { href: p.to }, s.default?.()) })
  return renderToString(app)
}

// Runs the component's setup() and records emitted events.
const setupOf = (component, props) => {
  const emitted = []
  const emit = (...args) => emitted.push(args)
  const result = component.setup(props, { emit })
  return { result, emitted }
}

test('switch renders a native switch input', async() => {
  const html = await render(load('SettingSwitch'), { modelValue: false, id: 's1' })
  assert(html.includes('type="checkbox"'))
  assert(html.includes('role="switch"'))
  assert(html.includes('id="s1"'))
})

test('switch emits the new value and snaps back to the model', async() => {
  const component = load('SettingSwitch')
  const props = { modelValue: false, id: 's1' }
  const { result, emitted } = setupOf(component, props)
  const target = { checked: true }
  result.handleChange({ target })
  assert.deepEqual(emitted, [['update:modelValue', true], ['change', true]])
  await nextTick()
  assert.equal(target.checked, false)
})

test('switch enter key toggles unless disabled', () => {
  const component = load('SettingSwitch')
  const enabled = setupOf(component, { modelValue: false, id: 's1', disabled: false })
  enabled.result.handleEnter()
  assert.deepEqual(enabled.emitted, [['update:modelValue', true], ['change', true]])
  const disabled = setupOf(component, { modelValue: false, id: 's1', disabled: true })
  disabled.result.handleEnter()
  assert.deepEqual(disabled.emitted, [])
})

const options = [{ value: 12, label: 'A', id: 'o1' }, { value: 14, label: 'B', id: 'o2' }, { value: 16, label: 'C', id: 'o3' }]

test('segmented renders one radio per option in a radiogroup', async() => {
  const html = await render(load('SettingSegmented'), { modelValue: '14', options, name: 'size' })
  assert(html.includes('role="radiogroup"'))
  assert.equal(html.match(/type="radio"/g).length, 3)
  for (const option of options) assert(html.includes(`id="${option.id}"`))
  assert.equal(html.match(/name="size"/g).length, 3)
  const checked = [...html.matchAll(/<input[^>]*>/g)].map(match => match[0]).filter(tag => /\bchecked\b/.test(tag))
  assert.equal(checked.length, 1)
  assert(checked[0].includes('id="o2"'))
})

test('segmented emits the typed value and honours disabled', async() => {
  const component = load('SettingSegmented')
  const { result, emitted } = setupOf(component, { modelValue: 14, options, name: 'size' })
  result.select(16)
  assert.deepEqual(emitted, [['update:modelValue', 16], ['change', 16]])
  assert.strictEqual(emitted[0][1], 16)
  const html = await render(component, { modelValue: 14, options, name: 'size', disabled: true })
  assert.equal(html.match(/<input[^>]*\bdisabled\b/g).length, 3)
})

test('segmented snaps the radios back when the model does not change', async() => {
  const component = load('SettingSegmented')
  const radios = options.map(option => ({ value: String(option.value), checked: option.value == 16 }))
  const group = { querySelectorAll: () => radios }
  const target = { closest: selector => (selector == '[role=radiogroup]' ? group : null) }
  const { result, emitted } = setupOf(component, { modelValue: 14, options, name: 'size' })
  result.select(16, { target })
  assert.deepEqual(emitted, [['update:modelValue', 16], ['change', 16]])
  await nextTick()
  assert.deepEqual(radios.map(radio => radio.checked), [false, true, false])
})

test('select renders a native select and snaps back to the model', async() => {
  const component = load('SettingSelect')
  const selectOptions = [{ value: 1, label: 'One', id: 'o1' }, { value: 2, label: 'Two', id: 'o2' }]
  const html = await render(component, { modelValue: 1, id: 'd1', options: selectOptions, disabled: true })
  assert(/<select[^>]*id="d1"/.test(html))
  assert(html.includes('id="o1"'))
  assert(/<select[^>]*\bdisabled\b/.test(html))
  const { result, emitted } = setupOf(component, { modelValue: 1, id: 'd1', options: selectOptions })
  const target = { selectedIndex: 1 }
  result.handleChange({ target })
  assert.deepEqual(emitted, [['update:modelValue', 2], ['change', 2]])
  assert.strictEqual(emitted[0][1], 2)
  await nextTick()
  assert.equal(target.selectedIndex, 0)
})

test('row renders label, ids, modifiers and description', async() => {
  const Row = load('SettingRow')
  const html = await render(Row, { label: 'Name', labelFor: 'x', labelId: 'lid', indent: true, disabled: true, description: 'Hint' })
  assert(/<label[^>]*for="x"/.test(html))
  assert(/id="lid"/.test(html))
  assert(html.includes('indent'))
  assert(html.includes('disabled'))
  assert(html.includes('Hint'))
  const plain = await render(Row, { label: 'Name', labelId: 'lid' })
  assert(!plain.includes('<label'))
  assert(/<span[^>]*id="lid"/.test(plain))
  assert(!plain.includes('indent'))
})

test('group renders a card with an identified heading', async() => {
  const Group = load('SettingGroup')
  const html = await render(Group, { title: 'T', titleId: 'tid' })
  assert(html.startsWith('<dd class="setting-group'))
  assert(/<h3[^>]*id="tid"/.test(html))
  assert(!(await render(Group)).includes('<h3'))
})

test('feature status row shows the current mode and links to Performance', async() => {
  appSetting['performance.features.download'] = 'onDemand'
  const html = await render(load('FeatureStatusRow'), { features: [{ id: 'download' }] })
  assert(html.includes('performance_mode_onDemand'))
  assert(html.includes('/setting?name=SettingPerformance'))
  assert(html.includes('setting__feature_change'))
})

test('row components use theme variables only', () => {
  for (const name of NAMES) {
    const { descriptor } = parse(fs.readFileSync(path.join(commonDir, `${name}.vue`), 'utf8'))
    for (const style of descriptor.styles) assert(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(style.content), `${name} hardcodes a colour`)
  }
})

test('feature-row copy exists in every locale', () => {
  const expected = {
    'zh-cn': ['加载方式', '修改', '已在「功能与内存」中关闭'],
    'zh-tw': ['載入方式', '修改', '已在「功能與記憶體」中關閉'],
    'en-us': ['Loading', 'Change', 'Turned off in Features & memory'],
  }
  for (const [locale, values] of Object.entries(expected)) {
    const messages = require(`../src/lang/${locale}.json`)
    assert.deepEqual(
      [messages.setting__feature_load_mode, messages.setting__feature_change, messages.setting__feature_off_hint],
      values,
      locale,
    )
  }
})

test('switch space key toggles like enter, ignores repeats and honours disabled', () => {
  const component = load('SettingSwitch')
  const source = fs.readFileSync(path.join(commonDir, 'SettingSwitch.vue'), 'utf8')
  assert.match(source, /@keydown\.space\.prevent="handleEnter"/)
  const enabled = setupOf(component, { modelValue: false, id: 's1', disabled: false })
  enabled.result.handleEnter({ repeat: true })
  assert.deepEqual(enabled.emitted, [])
  enabled.result.handleEnter({ repeat: false })
  assert.deepEqual(enabled.emitted, [['update:modelValue', true], ['change', true]])
  const disabled = setupOf(component, { modelValue: false, id: 's1', disabled: true })
  disabled.result.handleEnter({ repeat: false })
  assert.deepEqual(disabled.emitted, [])
})

test('segmented space key selects the focused option unless checked, repeated or disabled', () => {
  const component = load('SettingSegmented')
  const source = fs.readFileSync(path.join(commonDir, 'SettingSegmented.vue'), 'utf8')
  assert.match(source, /@keydown\.space\.prevent="selectByKey\(option\.value, \$event\)"/)
  const enabled = setupOf(component, { modelValue: 14, options, name: 'size' })
  enabled.result.selectByKey(16, { repeat: true })
  enabled.result.selectByKey(14, { repeat: false })
  assert.deepEqual(enabled.emitted, [])
  enabled.result.selectByKey(16, { repeat: false })
  assert.deepEqual(enabled.emitted, [['update:modelValue', 16], ['change', 16]])
  const disabled = setupOf(component, { modelValue: 14, options, name: 'size', disabled: true })
  disabled.result.selectByKey(16, { repeat: false })
  assert.deepEqual(disabled.emitted, [])
})

test('switch off state is a strong neutral and row disabling dims only the text', () => {
  const styleOf = name => parse(fs.readFileSync(path.join(commonDir, `${name}.vue`), 'utf8')).descriptor.styles[0].content
  const switchCss = styleOf('SettingSwitch')
  // 42% ink on any paper: visible in every theme, and clearly not the accent of the "on" state.
  assert.match(switchCss, /\.switch\s*\{[^&]*background:\s*color-mix\(in srgb, var\(--color-1000\) 42%, transparent\)/)
  assert.match(switchCss, /&:checked\s*\{[^&]*background:\s*var\(--color-accent\)/)
  const rowCss = styleOf('SettingRow')
  assert(!/\.disabled\s*\{/.test(rowCss), 'disabled row must not dim the whole row (control slot included)')
  assert.match(rowCss, /\.disabled\s+\.text\s*\{\s*opacity:/)
})

test('row control slot can shrink and wrap', () => {
  const css = parse(fs.readFileSync(path.join(commonDir, 'SettingRow.vue'), 'utf8')).descriptor.styles[0].content
  assert.match(css, /\.main\s*\{[^}]*flex-wrap:\s*wrap/)
  assert.match(css, /\.control\s*\{[^}]*flex:\s*0 1 auto[^}]*min-width:\s*0[^}]*max-width:\s*100%[^}]*flex-wrap:\s*wrap/)
})
