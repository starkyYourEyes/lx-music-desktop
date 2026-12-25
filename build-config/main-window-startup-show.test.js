const assert = require('node:assert/strict')
const test = require('node:test')
const loadMain = require('./test-utils/load-main-window')

// In the packaged app the renderer paints its first frame (ready-to-show) well before the page
// finishes loading (did-finish-load, which resolves loadURL). A listener attached only after
// `await loadURL()` misses the event and the window never shows until the tray is clicked.
test('main window shows when ready-to-show fires before loadURL resolves', async() => {
  const { main, windows, events } = loadMain()
  await main.createWindow()
  assert.equal(windows.length, 1)
  assert.equal(windows[0].showCalls, 1)
  assert.equal(windows[0].visible, true)
  assert.ok(events.includes('ready_to_show'))
})

test('main window started with -hidden stays in the tray even when ready-to-show fires early', async() => {
  const { main, windows, events } = loadMain({ hidden: true })
  await main.createWindow()
  assert.equal(windows[0].showCalls, undefined)
  assert.equal(windows[0].visible, false)
  assert.ok(events.includes('ready_to_show'))
})

// A 4K screen at scale 2 beside a laptop at scale 1.6: KWin leaves the work area at the laptop's scale.
const bounds = { x: 0, y: 0, width: 1920, height: 1080 }
const outdated = { isWorkAreaOutdated: true, display: { bounds, workArea: { ...bounds, height: 922 } } }

test('with an outdated work area the main window opens in the middle of the screen', async() => {
  // Electron centred both in 1920x922; the larger one does not even fit there.
  for (const [opened, expected] of [
    [{ x: 180, y: 0, width: 1560, height: 940 }, 'move to 180,70 (full)'],
    [{ x: 500, y: 161, width: 920, height: 600 }, 'move to 500,240 (full)'],
  ]) {
    const { main, windows } = loadMain({ ...outdated, opened })
    await main.createWindow()
    assert.deepEqual(windows[0].log.slice(0, 2), [expected, 'show (full)'])
  }
})

test('the middle is that of the screen the window opens on', async() => {
  const display = { bounds: { x: 1920, y: 27, width: 1800, height: 1125 }, workArea: { x: 1920, y: 27, width: 1440, height: 900 } }
  const { main, windows } = loadMain({ isWorkAreaOutdated: true, display, opened: { x: 2180, y: 177, width: 920, height: 600 } })
  await main.createWindow()
  assert.equal(windows[0].log[0], 'move to 2360,290 (full)')
})

test('a window larger than the screen keeps its title bar on it', async() => {
  const { main, windows } = loadMain({ ...outdated, opened: { x: 0, y: 0, width: 2000, height: 1200 } })
  await main.createWindow()
  assert.equal(windows[0].log[0], 'move to 0,0 (full)')
})

test('after a start in full screen the main window goes to the middle as well', async() => {
  const { main, windows } = loadMain({ ...outdated, opened: { x: 180, y: 0, width: 1560, height: 940 }, fullscreen: true })
  await main.createWindow()
  assert.deepEqual(windows[0].getBounds(), bounds)
  main.setFullScreen(false)
  assert.deepEqual(windows[0].getBounds(), { x: 180, y: 70, width: 1560, height: 940 })
})

test('a main window that was in the tray while in full screen goes back to its old place', async() => {
  const size = { width: 1560, height: 940 }
  for (const isLinux of [true, false]) {
    const { main, windows } = loadMain({ isLinux, opened: { x: 180, y: 70, ...size }, display: { bounds, workArea: bounds } })
    await main.createWindow()
    const [window] = windows
    const toTheTrayAndBack = () => {
      const before = window.getBounds()
      main.hideWindow()
      // A page that is resized in the tray draws its first frames too small when the window opens again.
      assert.deepEqual(window.getBounds(), before)
      main.showWindow()
      assert.deepEqual(window.getBounds(), before)
    }
    for (const place of [{ x: 100, y: 40, ...size }, { x: 250, y: 90, ...size }]) {
      toTheTrayAndBack()
      window.setBounds(place)
      main.setFullScreen(true)
      assert.deepEqual(window.getBounds(), bounds)
      toTheTrayAndBack()
      toTheTrayAndBack()
      main.setFullScreen(false)
      assert.deepEqual(window.getBounds(), place)
      // Fixed while it is still that of the screen, the size would bring the window to the corner for a moment.
      if (isLinux) assert.deepEqual(window.fixedSize, size)
    }
  }
})

test('it does not go back to a screen that is gone', async() => {
  const laptop = { x: 1920, y: 27, width: 1800, height: 1125 }
  const displays = [{ bounds, workArea: bounds }, { bounds: laptop, workArea: laptop }]
  const { main, windows } = loadMain({ opened: { x: 2040, y: 119, width: 1560, height: 940 }, displays })
  await main.createWindow()
  main.setFullScreen(true)
  main.hideWindow()
  const alone = { ...laptop, x: 0, y: 0 }
  displays.splice(0, 2, { bounds: alone, workArea: alone })
  main.showWindow()
  main.setFullScreen(false)
  assert.deepEqual(windows[0].getBounds(), { x: 240, y: 119, width: 1560, height: 940 })
})

test('otherwise the main window stays where Electron opened it', async() => {
  const opened = { x: 500, y: 218, width: 920, height: 600 }
  const display = { bounds, workArea: { ...bounds, height: 1036 } }
  for (const options of [
    { display },
    { display, fullscreen: true },
    { ...outdated, isLinux: false },
    { ...outdated, isLinux: false, fullscreen: true },
  ]) {
    const { main, windows } = loadMain({ opened, ...options })
    await main.createWindow()
    main.setFullScreen(false)
    assert.deepEqual(windows[0].getBounds(), opened)
  }
})

test('the main window starts in full screen when that is chosen, and only then', async() => {
  for (const isLinux of [true, false]) {
    for (const fullscreen of [true, false]) {
      const { main, windows } = loadMain({ isLinux, fullscreen })
      await main.createWindow()
      assert.equal(windows[0].fullscreen, fullscreen)
    }
  }
})
