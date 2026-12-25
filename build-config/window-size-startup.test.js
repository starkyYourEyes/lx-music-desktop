const assert = require('node:assert/strict')
const test = require('node:test')
const loadMain = require('./test-utils/load-main-window')

const screen = (width, height, workArea = {}) => {
  const bounds = { x: 0, y: 0, width, height }
  return { bounds, workArea: { ...bounds, ...workArea } }
}

/**
 * Open the main window and return the size it is created with. That size has to be right from the start:
 * Electron opens a window in the middle, but one larger than the screen in the top left corner, and
 * there it stays when it is made smaller.
 */
const open = async options => {
  const { main, windows } = loadMain({ dt: false, ...options })
  await main.createWindow()
  const { width, height } = windows[0].options
  assert.equal(windows.length, 1)
  return [width, height]
}

test('the main window opens in the chosen size where there is room for it', async() => {
  assert.deepEqual(await open({ sizeId: 7, display: screen(1920, 1080) }), [1560, 940])
  assert.deepEqual(await open({ sizeId: 0, display: screen(1920, 1080) }), [828, 540])
})

test('a screen too small for the chosen size gets the largest one that fits, and the choice is kept', async() => {
  assert.deepEqual(await open({ sizeId: 7, display: screen(1280, 720) }), [1114, 718])
  assert.equal(global.lx.appSetting['common.windowSizeId'], 7)
  assert.deepEqual(await open({ sizeId: 7, display: screen(1536, 864) }), [1440, 840])
  // One that stands upright is only too narrow.
  assert.deepEqual(await open({ sizeId: 7, display: screen(1080, 1920) }), [1020, 660])
})

test('a taskbar leaves less room', async() => {
  for (const isLinux of [true, false]) {
    assert.deepEqual(await open({ sizeId: 6, display: screen(1920, 1080, { height: 1032 }), isLinux }), [1560, 940])
  }
})

test('a work area reported too small does not', async() => {
  // Read on a laptop at scale 1.6 with a 4K screen at scale 2: KWin leaves the work area it gives
  // to X11 apps at the old scale when that screen is connected. Nothing reserves any space there.
  const isWorkAreaOutdated = true
  assert.deepEqual(await open({ sizeId: 7, display: screen(1920, 1080, { height: 922 }), isWorkAreaOutdated }), [1560, 940])
  assert.deepEqual(await open({ sizeId: 7, display: screen(1280, 720, { height: 615 }), isWorkAreaOutdated }), [1114, 718])
})

test('the chosen size may stick out by the transparent margin around the page', async() => {
  // The default size on a 1920x1080 laptop at 125 %, above the taskbar.
  const display = screen(1536, 864, { height: 824 })
  assert.deepEqual(await open({ sizeId: 5, display }), [1440, 840])
  assert.deepEqual(await open({ sizeId: 5, display, dt: true }), [1202, 776])
})

test('the size suits the screen the window opens on', async() => {
  const small = screen(1280, 720)
  const area = { x: 1280, y: 0, width: 1920, height: 1080 }
  const large = { bounds: area, workArea: area }
  assert.deepEqual(await open({ sizeId: 7, displays: [small, large] }), [1114, 718])
  assert.deepEqual(await open({ sizeId: 7, displays: [large, small] }), [1114, 718])
})

test('a start in full screen leaves a window that fits as well', async() => {
  assert.deepEqual(await open({ sizeId: 7, display: screen(1280, 720), fullscreen: true }), [1114, 718])
})

test('a screen too small for every size gets the smallest one', async() => {
  assert.deepEqual(await open({ sizeId: 7, display: screen(800, 480) }), [828, 540])
})
