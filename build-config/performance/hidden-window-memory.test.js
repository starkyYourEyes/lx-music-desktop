const assert = require('node:assert/strict')
const test = require('node:test')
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

const createTarget = ({ attached = false, destroyed = false } = {}) => {
  const calls = []
  const target = {
    destroyed,
    isDestroyed: () => target.destroyed,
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
