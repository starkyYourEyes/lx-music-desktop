const assert = require('node:assert/strict')
const test = require('node:test')
const loadMain = require('../test-utils/load-main-window')

const TRAY_DELAY_MS = 2 * 60_000
// The one-pixel frame takes 5.5 s, and 2 s later comes the next step, twice.
const RELEASE_MS = 10_000

// Advance mocked time in small steps so that the promises between two timers can settle.
const advance = async(t, ms, step = ms) => {
  for (let elapsed = 0; elapsed < ms; elapsed += step) {
    t.mock.timers.tick(step)
    for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve))
  }
}

const hiddenToTray = async(t, options) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const app = loadMain(options)
  await app.main.createWindow()
  app.main.hideWindow()
  const [window] = app.windows
  window.log.length = 0
  app.events.length = 0
  return { ...app, window }
}

test('a window left in the tray releases its memory once, and nothing else notices the one-pixel frame', async t => {
  const { window, events } = await hiddenToTray(t)
  await advance(t, TRAY_DELAY_MS)
  await advance(t, RELEASE_MS, 8)
  const released = ['show inactive (one pixel)', 'hide (one pixel)', 'trim (full)', 'driver cache (full)']
  assert.deepEqual(window.log, released)
  assert.deepEqual(events, [], 'the tray menu is not told that the window was shown or hidden')
  await advance(t, TRAY_DELAY_MS * 5, TRAY_DELAY_MS)
  assert.deepEqual(window.log, released)
})

test('a window that started in full screen releases as much', async t => {
  const { window } = await hiddenToTray(t, { fullscreen: true })
  await advance(t, TRAY_DELAY_MS)
  await advance(t, RELEASE_MS, 8)
  assert.deepEqual(window.log, ['show inactive (one pixel)', 'hide (one pixel)', 'trim (full)', 'driver cache (full)'])
})

test('a window that waits in the tray for its start in full screen stays there', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { main, windows } = loadMain({ hidden: true, fullscreen: true })
  await main.createWindow()
  const [window] = windows
  await advance(t, TRAY_DELAY_MS)
  await advance(t, RELEASE_MS, 8)
  assert.deepEqual(window.log, ['trim (full)', 'driver cache (full)'], 'showing it, even as one pixel, would take it into full screen')
  assert.equal(window.isFullScreen(), false)
  main.showWindow()
  assert.equal(window.isFullScreen(), true)
})

for (const action of ['showWindow', 'toggleHide', 'toggleMinimize']) {
  test(`${action} during the one-pixel frame opens the window at its full size`, async t => {
    const { main, window, events } = await hiddenToTray(t)
    await advance(t, TRAY_DELAY_MS)
    assert.deepEqual(window.log, ['show inactive (one pixel)'])
    main[action]()
    await advance(t, 16, 8)
    assert.deepEqual(window.log, ['show inactive (one pixel)', 'hide (one pixel)', 'show (full)'])
    assert.deepEqual(events, ['show'])
    await advance(t, TRAY_DELAY_MS * 2, TRAY_DELAY_MS)
    assert.equal(window.log.length, 3, 'an open window is not trimmed')
  })
}

test('on other platforms a window in the tray is only trimmed', async t => {
  const { window } = await hiddenToTray(t, { isLinux: false })
  await advance(t, TRAY_DELAY_MS)
  await advance(t, RELEASE_MS, 8)
  assert.deepEqual(window.log, ['trim (full)'])
})
