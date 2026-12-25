const assert = require('node:assert/strict')
const test = require('node:test')
const vm = require('node:vm')
const load = require('../../scripts/test-utils/load-ts-module')

const loadModule = () => load('src/main/services/hiddenWindowMemory.ts')

const createClock = () => {
  let now = 0
  let next = 1
  const timers = new Map()
  return {
    setTimeout: (callback, ms) => { const id = next++; timers.set(id, { at: now + ms, callback }); return id },
    clearTimeout: id => { timers.delete(id) },
    advance(ms) {
      now += ms
      for (const [id, timer] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
        if (timer.at > now) continue
        timers.delete(id)
        timer.callback()
      }
    },
    get pending() { return timers.size },
  }
}

const flush = async() => { for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve)) }

const createTarget = ({ attached = false, destroyed = false } = {}) => {
  const calls = []
  const target = {
    destroyed,
    isDestroyed: () => target.destroyed,
    executeJavaScript: async code => { calls.push(['script', code]) },
    debugger: {
      attachedState: attached,
      isAttached: () => target.debugger.attachedState,
      attach: version => { calls.push(['attach', version]); target.debugger.attachedState = true },
      detach: () => { calls.push(['detach']); target.debugger.attachedState = false },
      sendCommand: async(method, params) => { calls.push(['send', method, params]); return {} },
    },
  }
  return { target, calls }
}

test('a critical pressure notification is sent through a temporary debugger session', async() => {
  const { trimRendererMemory } = loadModule()
  const { target, calls } = createTarget()
  assert.equal(await trimRendererMemory(target), true)
  assert.deepEqual(calls, [
    ['attach', '1.3'],
    ['send', 'Memory.simulatePressureNotification', { level: 'critical' }],
    ['detach'],
  ])
})

test('an existing debugger session (open DevTools) is reused and left attached', async() => {
  const { trimRendererMemory } = loadModule()
  const { target, calls } = createTarget({ attached: true })
  await trimRendererMemory(target)
  assert.deepEqual(calls, [['send', 'Memory.simulatePressureNotification', { level: 'critical' }]])
  assert.equal(target.debugger.isAttached(), true)
})

test('a failed command still detaches; destroyed contents are skipped', async() => {
  const { trimRendererMemory } = loadModule()
  const { target, calls } = createTarget()
  target.debugger.sendCommand = async() => { throw new Error('target closed') }
  await assert.rejects(trimRendererMemory(target), /target closed/)
  assert.deepEqual(calls.at(-1), ['detach'])
  const gone = createTarget({ destroyed: true })
  assert.equal(await trimRendererMemory(gone.target), false)
  assert.deepEqual(gone.calls, [])
})

test('only a window that stays hidden for the whole delay is trimmed, once per hidden period', async() => {
  const { createHiddenWindowMemoryTrimmer, HIDDEN_WINDOW_TRIM_DELAY_MS } = loadModule()
  const clock = createClock()
  const { target } = createTarget()
  let hidden = true
  const trims = []
  const trimmer = createHiddenWindowMemoryTrimmer({
    getTarget: () => target,
    isHidden: () => hidden,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    logError: () => {},
    trim: async value => { trims.push(value); return true },
  })

  trimmer.hidden()
  clock.advance(HIDDEN_WINDOW_TRIM_DELAY_MS - 1)
  hidden = false
  trimmer.shown()
  clock.advance(HIDDEN_WINDOW_TRIM_DELAY_MS)
  assert.equal(trims.length, 0, 'a quick hide/show cycle never trims')

  hidden = true
  trimmer.hidden()
  trimmer.hidden()
  assert.equal(clock.pending, 1, 'repeated hide events keep one timer')
  clock.advance(HIDDEN_WINDOW_TRIM_DELAY_MS)
  assert.deepEqual(trims, [target])
  clock.advance(HIDDEN_WINDOW_TRIM_DELAY_MS * 10)
  assert.equal(trims.length, 1)

  hidden = false
  trimmer.hidden()
  clock.advance(HIDDEN_WINDOW_TRIM_DELAY_MS)
  assert.equal(trims.length, 1, 'a window that became visible without a show event is not trimmed')
  trimmer.hidden()
  trimmer.dispose()
  assert.equal(clock.pending, 0)
})

test('trim failures are logged, never thrown', async() => {
  const { createHiddenWindowMemoryTrimmer } = loadModule()
  const clock = createClock()
  const errors = []
  const trimmer = createHiddenWindowMemoryTrimmer({
    getTarget: () => createTarget().target,
    isHidden: () => true,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    logError: (message, reason) => errors.push([message, reason.message]),
    trim: async() => { throw new Error('no debugger') },
    delayMs: 10,
  })
  trimmer.hidden()
  clock.advance(10)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(errors, [['hidden_window_memory_trim_failed', 'no debugger']])
})

// A trimmer whose steps are recorded in order; `frame` controls how long the one-pixel frame is up.
const createRecorder = (deps = {}) => {
  const { createHiddenWindowMemoryTrimmer, HIDDEN_WINDOW_TRIM_DELAY_MS } = loadModule()
  const clock = createClock()
  const steps = []
  const state = { hidden: true, frame: Promise.resolve(), isCancelled: null }
  const { target } = createTarget()
  const trimmer = createHiddenWindowMemoryTrimmer({
    getTarget: () => target,
    isHidden: () => state.hidden,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    logError: (message, reason) => { steps.push([message, reason.message]) },
    drawTinyFrame: async isCancelled => { steps.push('frame'); state.isCancelled = isCancelled; await state.frame },
    trim: async() => { steps.push('trim'); return true },
    releaseDriverCache: async() => { steps.push('driver cache') },
    ...deps,
  })
  const wait = async ms => { clock.advance(ms); await flush() }
  const show = () => { state.hidden = false; trimmer.shown() }
  const hide = () => { state.hidden = true; trimmer.hidden() }
  return { trimmer, clock, steps, state, wait, show, hide, delay: HIDDEN_WINDOW_TRIM_DELAY_MS }
}

test('a window that was on screen gets a one-pixel frame, then the trim, then the driver cache, each once the previous step has settled', async() => {
  const { steps, wait, show, hide, delay } = createRecorder()
  show()
  hide()
  await wait(delay)
  assert.deepEqual(steps, ['frame'])
  // A busy computer needs up to 1 s to finish drawing or to free what a step released, and the
  // driver holds on to a freed buffer for another 0.5 s.
  await wait(1500)
  assert.deepEqual(steps, ['frame'])
  await wait(500)
  assert.deepEqual(steps, ['frame', 'trim'])
  await wait(1500)
  assert.deepEqual(steps, ['frame', 'trim'])
  await wait(500)
  assert.deepEqual(steps, ['frame', 'trim', 'driver cache'])
  await wait(delay * 10)
  assert.equal(steps.length, 3, 'once per hidden period')
})

test('a window started in the tray has no frame to replace until it was shown', async() => {
  const { steps, wait, show, hide, delay } = createRecorder()
  hide()
  await wait(delay)
  await wait(2000)
  assert.deepEqual(steps, ['trim'])
  show()
  hide()
  await wait(delay)
  await wait(2000)
  assert.deepEqual(steps, ['trim', 'frame', 'trim'])
})

for (const [stepsBefore, name] of [[1, 'frame'], [2, 'trim']]) {
  test(`showing the window after the ${name} step stops the release`, async() => {
    const { steps, clock, wait, show, hide, delay } = createRecorder()
    show()
    hide()
    await wait(delay)
    if (name == 'trim') await wait(2000)
    show()
    await wait(delay)
    assert.equal(steps.length, stepsBefore)
    assert.equal(clock.pending, 0)
  })
}

test('opening the window during the one-pixel frame ends the frame early and runs once it is gone', async() => {
  const { trimmer, steps, state, wait, show, hide, delay } = createRecorder()
  assert.equal(trimmer.postpone(() => { steps.push('open') }), false, 'nothing to wait for')
  let frameDone
  state.frame = new Promise(resolve => { frameDone = resolve })
  show()
  hide()
  await wait(delay)
  assert.equal(trimmer.isDrawing(), true)
  assert.equal(state.isCancelled(), false)

  assert.equal(trimmer.postpone(() => { steps.push('open'); show() }), true)
  assert.equal(state.isCancelled(), true)
  assert.deepEqual(steps, ['frame'])
  frameDone()
  await flush()
  assert.equal(trimmer.isDrawing(), false)
  await wait(delay)
  assert.deepEqual(steps, ['frame', 'open'], 'a window that was opened is not trimmed')
})

test('a failed frame is logged and the window is opened and trimmed all the same', async() => {
  const { trimmer, steps, state, wait, show, hide, delay } = createRecorder()
  let failFrame
  state.frame = new Promise((resolve, reject) => { failFrame = reject })
  show()
  hide()
  await wait(delay)
  trimmer.postpone(() => { steps.push('open') })
  failFrame(new Error('window destroyed'))
  await flush()
  await wait(2000)
  assert.deepEqual(steps, ['frame', 'open', ['hidden_window_memory_trim_failed', 'window destroyed'], 'trim'])
})

// A hidden window as drawTinyFrame sees it; `log` has every call in order.
const createWindow = () => {
  const log = []
  const window = {
    destroyed: false,
    isDestroyed: () => window.destroyed,
    getNativeWindowHandle: () => Buffer.from([0x13, 0, 0xe0, 1, 0, 0, 0, 0]),
    showInactive: () => { log.push('show') },
    hide: () => { log.push('hide') },
    webContents: { invalidate: () => { log.push('draw') } },
  }
  const shrink = async handle => { log.push(['shrink', handle]); return async() => { log.push('restore'); return true } }
  return { window, shrink, log }
}

/** Lets a one-pixel frame go by, on a screen with 60 pictures a second. Tells when what happened (ms), and how many pictures were new. */
const watchTinyFrame = async(t, { window, shrink, log }, isCancelled = () => false) => {
  const { drawTinyFrame } = loadModule()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const times = {}
  let pictures = 0
  let isNew = false
  let isRunning = true
  const frame = drawTinyFrame(window, shrink, isCancelled).finally(() => { isRunning = false })
  frame.catch(() => {})
  for (let time = 0, seen = 0; ; time++) {
    assert.ok(time < 30_000, 'it comes to an end')
    await new Promise(resolve => setImmediate(resolve))
    for (; seen < log.length; seen++) {
      times[log[seen]] ??= time
      if (log[seen] == 'draw') isNew = true
    }
    if (!isRunning) break
    if (isNew && Math.floor(time * 60 / 1000) != Math.floor((time + 1) * 60 / 1000)) {
      pictures++
      isNew = false
    }
    t.mock.timers.tick(1)
  }
  await frame
  return { times, pictures }
}

test('the one-pixel frame shrinks the hidden window, draws while it is up, and restores it after hiding', async t => {
  const hidden = createWindow()
  const { pictures } = await watchTinyFrame(t, hidden)
  const { log } = hidden
  assert.deepEqual(log.slice(0, 2), [['shrink', 0x1e00013], 'show'])
  assert.deepEqual(log.slice(-2), ['hide', 'restore'])
  // The window's old full-size buffers are replaced one at a time. The driver takes the one used last if it can, and
  // drops one that is left over after 200 pictures without it. Some are lost when the computer is busy.
  assert.ok(pictures > 250, `${pictures} pictures`)
})

test('the full size comes back when the last one-pixel frame is through: the driver would get a full-size buffer for it', async t => {
  const { times } = await watchTinyFrame(t, createWindow())
  assert.ok(times.restore - times.hide >= 200, `after ${times.restore - times.hide} ms`)
})

test('opening the window while the last one-pixel frame goes through does not wait for that', async t => {
  const hidden = createWindow()
  const { times } = await watchTinyFrame(t, hidden, () => hidden.log.includes('hide'))
  assert.ok(times.restore - times.hide <= 10, `after ${times.restore - times.hide} ms`)
})

test('a window that cannot be shrunk is never shown', async() => {
  const { drawTinyFrame } = loadModule()
  const { window, log } = createWindow()
  await drawTinyFrame(window, async() => null, () => false)
  assert.deepEqual(log, [])
})

test('a cancelled frame hides and restores the window right away', async() => {
  const { drawTinyFrame } = loadModule()
  const { window, shrink, log } = createWindow()
  let checks = 0
  await drawTinyFrame(window, shrink, () => ++checks > 2)
  assert.deepEqual(log.filter(item => item != 'draw').slice(1), ['show', 'hide', 'restore'])
  assert.ok(log.filter(item => item == 'draw').length <= 2)
})

test('the window is restored when showing it fails, and a destroyed one is not touched', async t => {
  const failing = createWindow()
  failing.window.showInactive = () => { throw new Error('no display') }
  await assert.rejects(watchTinyFrame(t, failing), /no display/)
  assert.deepEqual(failing.log.slice(1), ['hide', 'restore'])
  t.mock.timers.reset()

  const closing = createWindow()
  closing.window.webContents.invalidate = () => {
    if (closing.window.destroyed) throw new TypeError('Object has been destroyed')
    closing.window.destroyed = true
  }
  await watchTinyFrame(t, closing)
  assert.deepEqual(closing.log.slice(1), ['show', 'restore'])
})

test('a window size that may not have been restored is reported', async() => {
  const { drawTinyFrame } = loadModule()
  const { window } = createWindow()
  await assert.rejects(drawTinyFrame(window, async() => async() => false, () => true), /restore_unconfirmed/)
})

test('releasing the driver cache allocates and frees a buffer in the page, unless the page is gone', async() => {
  const { releaseDriverCache } = loadModule()
  const { target, calls } = createTarget()
  await releaseDriverCache(target)
  assert.equal(calls.length, 1)
  const canvases = []
  class OffscreenCanvas {
    constructor(width, height) { this.pixels = width * height; this.drawn = false; this.freed = false; canvases.push(this) }
    getContext(type) { assert.equal(type, '2d'); return { fillRect: () => { this.drawn = true } } }
    transferToImageBitmap() { return { close: () => { this.freed = true } } }
  }
  vm.runInNewContext(calls[0][1], { OffscreenCanvas })
  assert.ok(canvases.length > 0)
  // Mesa sub-allocates buffers up to 1 MiB from pools; only larger ones go through its cache.
  for (const canvas of canvases) assert.ok(canvas.drawn && canvas.freed && canvas.pixels * 4 > 1024 * 1024)

  const gone = createTarget({ destroyed: true })
  await releaseDriverCache(gone.target)
  assert.deepEqual(gone.calls, [])
})
