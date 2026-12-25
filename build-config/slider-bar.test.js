const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const { createRenderer, defineComponent, h } = require('vue')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')

const componentPath = path.resolve(__dirname, '../src/renderer/components/base/SliderBar.vue')
const styleProxy = new Proxy({}, { get: (_, property) => String(property) })

const createNode = type => ({ type, props: {}, children: [], parent: null })
const findAll = (node, predicate, matches = []) => {
  if (predicate(node)) matches.push(node)
  for (const child of node.children ?? []) findAll(child, predicate, matches)
  return matches
}

const mountSlider = props => {
  const emitted = { change: [], commit: [] }
  const documentStub = { addEventListener() {}, removeEventListener() {} }
  const previousDocument = global.document
  global.document = documentStub
  try {
    const SliderBar = loadVueSfc(componentPath, {
      '@common/utils/vueTools': require('vue'),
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
    const Host = defineComponent({
      render: () => h(SliderBar, {
        ...props,
        onChange: value => emitted.change.push(value),
        onCommit: value => emitted.commit.push(value),
      }),
    })
    const app = renderer.createApp(Host)
    app.config.globalProperties.$style = styleProxy
    const container = createNode('#root')
    app.mount(container)
    const root = container.children[0]
    const fill = findAll(container, node => node.props.class?.includes?.('sliderBar') || node.props.class == 'sliderBar')[0]
    return { app, container, emitted, fill, root }
  } finally {
    global.document = previousDocument
  }
}

test('without new props the fill keeps the scaleX transform', () => {
  const { emitted, fill, root } = mountSlider({ value: 0.5, min: 0, max: 1 })
  assert.deepEqual(fill.props.style, { transform: 'scaleX(0.5)' })
  assert.equal(root.props.role, undefined)
  assert.equal(root.props.tabindex, undefined)
  root.props.onKeydown({ key: 'ArrowRight', preventDefault() {} })
  assert.deepEqual(emitted.change, [])
  assert.deepEqual(emitted.commit, [])
})

test('origin draws a bipolar fill', () => {
  let mounted = mountSlider({ value: -3, min: -15, max: 15, origin: 0 })
  assert.equal(mounted.fill.props.style.left, '40%')
  assert.equal(mounted.fill.props.style.width, '10%')
  assert.notEqual(mounted.fill.props.style.transform, 'scaleX(0.4)')
  mounted = mountSlider({ value: 6, min: -15, max: 15, origin: 0 })
  assert.equal(mounted.fill.props.style.left, '50%')
  assert.equal(mounted.fill.props.style.width, '20%')
})

test('keyboard steps emit change then commit', () => {
  const { emitted, root } = mountSlider({ value: 0, min: -15, max: 15, step: 0.5, keyboard: true })
  assert.equal(root.props.role, 'slider')
  assert.equal(root.props.tabindex, 0)
  assert.equal(root.props['aria-valuenow'], 0)
  let prevented = 0
  const preventDefault = () => { prevented++ }
  root.props.onKeydown({ key: 'ArrowRight', preventDefault })
  assert.deepEqual(emitted.change, [0.5])
  assert.deepEqual(emitted.commit, [0.5])
  root.props.onKeydown({ key: 'Home', preventDefault })
  assert.deepEqual(emitted.change, [0.5, -15])
  assert.deepEqual(emitted.commit, [0.5, -15])
  root.props.onKeydown({ key: 'ArrowDown', preventDefault })
  assert.deepEqual(emitted.change.at(-1), -0.5)
  root.props.onKeydown({ key: 'End', preventDefault })
  assert.deepEqual(emitted.change.at(-1), 15)
  assert.equal(prevented, 4)
  root.props.onKeydown({ key: 'a', preventDefault })
  assert.equal(prevented, 4)
  assert.equal(emitted.change.length, 4)
})

test('double click resets to defaultValue', () => {
  let mounted = mountSlider({ value: 4, min: 0, max: 50, defaultValue: 25 })
  mounted.root.props.onDblclick()
  assert.deepEqual(mounted.emitted.change, [25])
  assert.deepEqual(mounted.emitted.commit, [25])
  mounted = mountSlider({ value: 4, min: 0, max: 50 })
  mounted.root.props.onDblclick()
  assert.deepEqual(mounted.emitted.change, [])
  assert.deepEqual(mounted.emitted.commit, [])
})

test('disabled ignores keyboard and double click', () => {
  const { emitted, root } = mountSlider({ value: 4, min: 0, max: 50, defaultValue: 25, keyboard: true, disabled: true })
  assert.equal(root.props.tabindex, -1)
  assert.equal(root.props['aria-disabled'], true)
  root.props.onKeydown({ key: 'ArrowRight', preventDefault() {} })
  root.props.onDblclick()
  assert.deepEqual(emitted.change, [])
  assert.deepEqual(emitted.commit, [])
})

// The fill of a slider with an origin only covers what lies between the origin and the value.
for (const { value, fillWidth } of [{ value: 0, fillWidth: 0 }, { value: 6, fillWidth: 24 }]) {
  test(`a click lands under the pointer with an origin and the value ${value}`, () => {
    const { container, emitted, fill } = mountSlider({ value, min: -12, max: 12, origin: 0 })
    fill.clientWidth = fillWidth
    fill.parent.clientWidth = 96
    const mask = findAll(container, node => typeof node.props.onMousedown == 'function')[0]
    mask.props.onMousedown({ clientX: 72, offsetX: 72 })
    assert.deepEqual(emitted.change, [6])
  })
}

test('the thumb sits at the value', () => {
  const thumbOf = mounted => findAll(mounted.container, node => node.props.class == 'thumb')[0]
  assert.equal(thumbOf(mountSlider({ value: 0.25, min: 0, max: 1 })).props.style.left, '25%')
  assert.equal(thumbOf(mountSlider({ value: 6, min: -12, max: 12, origin: 0 })).props.style.left, '75%')
  assert.equal(thumbOf(mountSlider({ value: 5, min: 0, max: 1 })).props.style.left, '100%')
})
