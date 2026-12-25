const assert = require('node:assert/strict')
const test = require('node:test')
const loadMain = require('./test-utils/load-main-window')

/** The window manager answers a little later. */
const settle = () => new Promise(resolve => setImmediate(resolve))

const open = async options => {
  const app = loadMain(options)
  await app.main.createWindow()
  await settle()
  return { ...app, window: app.windows[0] }
}

const enterAndLeave = async({ main }) => {
  main.setFullScreen(true)
  await settle()
  main.setFullScreen(false)
  await settle()
}

const enterAndLeaveByTheTray = async({ main }) => {
  main.setFullScreen(true)
  await settle()
  main.hideWindow()
  await settle()
  main.showWindow()
  await settle()
  main.setFullScreen(false)
  await settle()
}

// A 2880x1800 laptop screen. KWin gives X11 apps 1.59375 for its scale of 1.6.
const laptopAt = scale => ({ x: 0, y: 0, width: Math.ceil(2880 / scale), height: Math.ceil(1800 / scale) })
const scales = [1, 1.25, 1.5, 1.59375, 1.75, 2]
const openOnLaptop = async(scale, options) => {
  const bounds = laptopAt(scale)
  const opened = { x: 184, y: 45, width: 1114, height: 718 }
  return open({ scale, opened, display: { bounds, workArea: bounds }, ...options })
}

test('full screen leaves the window with the size and the place it had, at any scale', async() => {
  for (const scale of scales) {
    const app = await openOnLaptop(scale)
    const { window } = app
    for (const [x, y] of [[window.pixels.x, window.pixels.y], [301, 203], [150, 77]]) {
      window.put({ ...window.pixels, x, y })
      await settle()
      const before = window.pixels
      for (let i = 0; i < 3; i++) {
        await enterAndLeave(app)
        assert.deepEqual(window.pixels, before, `scale ${scale}, time ${i + 1}`)
        assert.equal(window.isResizable(), false)
      }
    }
  }
})

test('so does full screen with a stay in the tray, as far as whole units can name the place', async() => {
  for (const scale of scales) {
    const app = await openOnLaptop(scale)
    const { window } = app
    for (const [x, y] of [[window.pixels.x, window.pixels.y], [301, 203], [150, 77]]) {
      window.put({ ...window.pixels, x, y })
      await settle()
      const before = window.pixels
      await enterAndLeaveByTheTray(app)
      const after = window.pixels
      assert.deepEqual([after.width, after.height], [before.width, before.height], `scale ${scale}`)
      assert.ok(Math.abs(after.x - x) <= 1 && Math.abs(after.y - y) <= 1, `scale ${scale}: ${x},${y} became ${after.x},${after.y}`)
      for (let i = 0; i < 3; i++) {
        await enterAndLeaveByTheTray(app)
        assert.deepEqual(window.pixels, after, `scale ${scale}, time ${i + 2}`)
        assert.equal(window.isResizable(), false)
      }
    }
  }
})

test('a second request for full screen changes nothing', async() => {
  const app = await openOnLaptop(1.59375)
  const before = app.window.pixels
  app.main.setFullScreen(true)
  await enterAndLeave(app)
  assert.deepEqual(app.window.pixels, before)
})

test('a stay in the tray before full screen makes no difference', async() => {
  const app = await openOnLaptop(1.59375)
  const { main, window } = app
  main.hideWindow()
  main.showWindow()
  window.put({ ...window.pixels, x: 301, y: 203 })
  await settle()
  const before = window.pixels
  await enterAndLeave(app)
  assert.deepEqual(window.pixels, before)
})

const bounds = { x: 0, y: 0, width: 1920, height: 1080 }
const display = { bounds, workArea: bounds }
const opened = { x: 180, y: 70, width: 1560, height: 940 }
/** How the window was seen, apart from in full screen. */
const seenSmaller = window => window.seen.filter(({ width }) => width != bounds.width)

test('on the way out of full screen the window does not show up anywhere else, nor any larger', async() => {
  for (const leave of [enterAndLeave, enterAndLeaveByTheTray]) {
    const app = await open({ display, opened })
    app.window.seen.length = 0
    await leave(app)
    const seen = seenSmaller(app.window)
    assert.ok(seen.length)
    assert.ok(seen.every(({ x, y }) => x == opened.x && y == opened.y))
    // One that stands at the bottom of the screen would be moved up.
    assert.ok(seen.every(({ width, height }) => width <= opened.width && height <= opened.height))
  }
})

test('started with -hidden, a window that is to start in full screen waits in the tray', async() => {
  for (const isLinux of [true, false]) {
    for (const action of ['showWindow', 'toggleHide', 'toggleMinimize']) {
      const { main, window, events } = await open({ display, opened, isLinux, hidden: true, fullscreen: true })
      assert.equal(window.isVisible(), false)
      assert.deepEqual(events, ['ready_to_show', 'created'])
      main[action]()
      assert.equal(window.isVisible(), true)
      assert.equal(window.isFullScreen(), true)
      assert.deepEqual(seenSmaller(window), [], 'the page is laid out for the whole screen before it can be seen')
      main.setFullScreen(false)
      await settle()
      assert.deepEqual(window.getBounds(), opened)
    }
  }
})

test('a window that starts in full screen opens with its first picture, like any other', async() => {
  for (const isLinux of [true, false]) {
    const { window, events } = await open({ display, opened, isLinux, fullscreen: true })
    assert.deepEqual(window.log, ['show (full)'])
    assert.deepEqual(events, ['show', 'ready_to_show', 'created'])
    assert.equal(window.isFullScreen(), true)
    assert.deepEqual(seenSmaller(window), [])
  }
})

test('after a start in full screen the window has the chosen size, at any scale', async() => {
  for (const scale of scales) {
    const { window: { pixels: expected } } = await openOnLaptop(scale)
    const app = await openOnLaptop(scale, { fullscreen: true })
    app.main.setFullScreen(false)
    await settle()
    const { pixels } = app.window
    assert.deepEqual([pixels.width, pixels.height], [expected.width, expected.height], `scale ${scale}`)
    assert.ok(Math.abs(pixels.x - expected.x) <= 1 && Math.abs(pixels.y - expected.y) <= 1, `scale ${scale}`)
    await enterAndLeave(app)
    assert.deepEqual(app.window.pixels, pixels, `scale ${scale}`)
  }
})
