const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const Vue = require('vue')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')

const componentPath = path.join(__dirname, '../src/renderer/components/base/VirtualizedList.vue')

const createHarness = (headerHeight, options = {}) => {
  let mounted
  let beforeUnmount
  let onScroll
  let resizeCallback
  let scrollTarget
  const originalWindow = global.window
  const originalRequestAnimationFrame = global.requestAnimationFrame

  global.requestAnimationFrame = callback => callback()
  global.window = {
    setTimeout: options.asyncScroll ? setTimeout : callback => callback(),
    addEventListener() {},
    removeEventListener() {},
    ResizeObserver: class {
      constructor(callback) {
        resizeCallback = callback
      }

      observe() {}
      disconnect() {}
    },
  }

  const component = loadVueSfc(componentPath, {
    vue: {
      ...Vue,
      nextTick: callback => Promise.resolve(callback()),
      onMounted: callback => { mounted = callback },
      onBeforeUnmount: callback => { beforeUnmount = callback },
      watch() {},
    },
  }).default
  const props = {
    list: Array.from({ length: 10 }, (_, index) => ({ id: String(index) })),
    itemHeight: 50,
    keyName: 'id',
    containerEl: 'div',
    containerClass: 'scroll',
    contentEl: 'div',
    contentClass: 'list',
  }
  const container = {
    clientHeight: 100,
    scrollTop: 0,
    addEventListener: (name, callback) => { if (name == 'scroll') onScroll = callback },
    removeEventListener() {},
    scrollTo: value => { scrollTarget = value },
  }
  const bindings = component.setup(props, { emit() {} })
  bindings.dom_scrollContainer.value = container
  if (bindings.dom_header) {
    bindings.dom_header.value = headerHeight == null ? null : { offsetHeight: headerHeight }
  }
  if (options.columnsHeight) bindings.dom_columns.value = { offsetHeight: options.columnsHeight }
  if (bindings.dom_stickyHeader) {
    bindings.dom_stickyHeader.value = options.stickyHeaderHeight == null ? null : { offsetHeight: options.stickyHeaderHeight }
  }
  mounted()
  resizeCallback?.()

  return {
    bindings,
    scroll: value => {
      container.scrollTop = value
      onScroll({})
    },
    scrollTarget: () => scrollTarget,
    cleanup: () => {
      beforeUnmount()
      global.window = originalWindow
      global.requestAnimationFrame = originalRequestAnimationFrame
    },
  }
}

test('measured header offsets visible rows and index scrolling', () => {
  const harness = createHarness(80)
  try {
    harness.scroll(130)
    assert.equal(harness.bindings.views.value[0].index, 1)

    harness.bindings.scrollToIndex(2)
    assert.deepEqual(harness.scrollTarget(), { top: 180, behavior: 'instant' })

    harness.bindings.scrollTo(0)
    assert.deepEqual(harness.scrollTarget(), { top: 0, behavior: 'instant' })
    assert.equal(harness.bindings.contentStyle.value.position, 'relative')
  } finally {
    harness.cleanup()
  }
})

test('column headings that scroll with the rows count as part of the header', () => {
  const harness = createHarness(120, { columnsHeight: 40 })
  try {
    harness.scroll(210)
    assert.equal(harness.bindings.views.value[0].index, 1)

    // Unlike a sticky header they leave the view, so the row lands at its top.
    harness.bindings.scrollToIndex(2)
    assert.deepEqual(harness.scrollTarget(), { top: 260, behavior: 'instant' })
  } finally {
    harness.cleanup()
  }
})

test('missing header preserves zero-offset behavior', () => {
  const harness = createHarness(null)
  try {
    harness.scroll(50)
    assert.equal(harness.bindings.views.value[0].index, 1)

    harness.bindings.scrollToIndex(2)
    assert.deepEqual(harness.scrollTarget(), { top: 100, behavior: 'instant' })
  } finally {
    harness.cleanup()
  }
})

test('unmounting during animated location cancels scrolling without a missing-callback error', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const harness = createHarness(80, { asyncScroll: true })
  const results = []
  harness.bindings.scrollToIndex(8, 0, true, result => results.push(result))
  await Promise.resolve()
  harness.cleanup()
  assert.doesNotThrow(() => t.mock.timers.runAll())
  assert.deepEqual(results, ['canceled'])
})

test('sticky header combines with header height for visibility and clears itself on scrollToIndex', () => {
  const harness = createHarness(120, { stickyHeaderHeight: 40 })
  try {
    // Total header offset is 160px; scrollTop 210px means 50px into rows -> index 1.
    harness.scroll(210)
    assert.equal(harness.bindings.views.value[0].index, 1)

    // Scrolling to index 2 lands right below the 40px sticky header: (160 - 40) + 2 * 50 = 220.
    harness.bindings.scrollToIndex(2)
    assert.deepEqual(harness.scrollTarget(), { top: 220, behavior: 'instant' })
    assert.equal(harness.bindings.getClientHeight(), 100)
  } finally {
    harness.cleanup()
  }
})
