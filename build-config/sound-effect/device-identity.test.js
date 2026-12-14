const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const loadTsModule = require('../../scripts/test-utils/load-ts-module')

const root = path.join(__dirname, '../../src/renderer/core')
const identity = loadTsModule(path.join(root, 'soundEffect/deviceIdentity.ts'))
const dev = (deviceId, groupId, label, kind = 'audiooutput') => ({ deviceId, groupId, label, kind })
const resolve = (id, devices) => ({ ...identity.resolveDeviceIdentity(id, devices) })

test('maps the system default to the physical device by groupId', () => {
  const devices = [
    dev('default', 'g-hp', 'Default - Headphones'),
    dev('communications', 'g-hp', 'Communications - Headphones'),
    dev('abc123', 'g-spk', 'Speakers'),
    dev('def456', 'g-hp', 'Headphones'),
  ]
  assert.deepEqual(resolve('default', devices), { key: 'def456', label: 'Headphones' })
})

test('uses an explicit device id as is', () => {
  const devices = [dev('default', 'g1', 'Default - A'), dev('abc123', 'g2', 'Speakers')]
  assert.deepEqual(resolve('abc123', devices), { key: 'abc123', label: 'Speakers' })
  assert.deepEqual(resolve('gone', devices), { key: 'gone', label: '' })
})

test('falls back to label matching when groupIds differ', () => {
  const devices = [
    dev('default', 'g-x', 'Default - Speakers'),
    dev('abc123', 'g-spk', 'Headphones'),
    dev('def456', 'g-y', 'Speakers'),
  ]
  assert.deepEqual(resolve('default', devices), { key: 'def456', label: 'Speakers' })
  const zh = [dev('default', 'g-x', '默认 - 扬声器'), dev('def456', 'g-y', '扬声器')]
  assert.deepEqual(resolve('default', zh), { key: 'def456', label: '扬声器' })
})

test('falls back to the default key when nothing matches', () => {
  assert.deepEqual(resolve('default', [dev('default', 'g1', 'Default - Foo'), dev('a', 'g2', 'Bar')]), { key: 'default', label: 'Default - Foo' })
  assert.deepEqual(resolve('default', [dev('default', 'g1', ''), dev('a', 'g2', '')]), { key: 'default', label: '' })
  assert.deepEqual(resolve('default', []), { key: 'default', label: '' })
  assert.deepEqual(resolve('default', [dev('default', '', ''), dev('a', '', '')]), { key: 'default', label: '' })
})

test('useMediaDevice reports the new identity when the device list changes', async() => {
  let list = [dev('default', 'g1', 'Default - Speakers'), dev('spk', 'g1', 'Speakers')]
  const calls = []
  const listeners = {}
  const settings = { 'player.mediaDeviceId': 'default', 'player.isMediaDeviceRemovedStopPlay': false }
  const previousNavigator = Object.getOwnPropertyDescriptor(global, 'navigator')
  const previousWindow = global.window
  Object.defineProperty(global, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        enumerateDevices: async() => list,
        addEventListener: (name, fn) => { listeners[name] = fn },
        removeEventListener: () => {},
      },
    },
  })
  global.window = { app_event: { playerDeviceChanged() {} }, i18n: { t: k => k } }
  try {
    const useMediaDevice = loadTsModule(path.join(root, 'useApp/usePlayer/useMediaDevice.ts'), {
      '@common/utils/vueTools': { onBeforeUnmount() {}, watch() {} },
      '@renderer/core/player/action': { pause() {} },
      '@renderer/plugins/Dialog': { dialog: async() => {} },
      '@renderer/plugins/player': { setMediaDeviceId: async() => {} },
      '@renderer/store/player/state': { isPlay: { value: false } },
      '@renderer/store/setting': { appSetting: settings, saveMediaDeviceId() {} },
      '@renderer/core/soundEffect/state': { setActiveDevice: (key, label) => calls.push([key, label]) },
      '@renderer/core/soundEffect/deviceIdentity': identity,
    }).default
    useMediaDevice()
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.deepEqual(calls.at(-1), ['spk', 'Speakers'])
    list = [dev('default', 'g2', 'Default - Headphones'), dev('spk', 'g1', 'Speakers'), dev('hp', 'g2', 'Headphones')]
    await listeners.devicechange()
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.deepEqual(calls.at(-1), ['hp', 'Headphones'])
  } finally {
    if (previousNavigator) Object.defineProperty(global, 'navigator', previousNavigator)
    else delete global.navigator
    global.window = previousWindow
  }
})

// Runs useMediaDevice against a fake device list; `sinkFails` lists device ids the output cannot use.
const mountMediaDevice = async({ list, mediaDeviceId = 'default', sinkFails = [] }) => {
  const calls = []
  const sinks = []
  const saved = []
  const listeners = {}
  const watchers = []
  const devices = { list }
  const settings = { 'player.mediaDeviceId': mediaDeviceId, 'player.isMediaDeviceRemovedStopPlay': false }
  const previousNavigator = Object.getOwnPropertyDescriptor(global, 'navigator')
  const previousWindow = global.window
  Object.defineProperty(global, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        enumerateDevices: async() => devices.list,
        addEventListener: (name, fn) => { listeners[name] = fn },
        removeEventListener: () => {},
      },
    },
  })
  global.window = { app_event: { playerDeviceChanged() {} }, i18n: { t: k => k } }
  // useMediaDevice logs the failed sink change; keep the test output clean.
  const log = console.log
  console.log = () => {}
  const restore = () => {
    console.log = log
    if (previousNavigator) Object.defineProperty(global, 'navigator', previousNavigator)
    else delete global.navigator
    global.window = previousWindow
  }
  const useMediaDevice = loadTsModule(path.join(root, 'useApp/usePlayer/useMediaDevice.ts'), {
    '@common/utils/vueTools': { onBeforeUnmount() {}, watch: (source, callback) => { watchers.push({ source, callback }) } },
    '@renderer/core/player/action': { pause() {} },
    '@renderer/plugins/Dialog': { dialog: async() => {} },
    '@renderer/plugins/player': {
      setMediaDeviceId: async id => {
        sinks.push(id)
        // The active-device report must come after the output has changed.
        calls.push(['sink', id])
        if (sinkFails.includes(id)) throw new Error('Requested device not found')
      },
    },
    '@renderer/store/player/state': { isPlay: { value: false } },
    '@renderer/store/setting': { appSetting: settings, saveMediaDeviceId: id => { saved.push(id); settings['player.mediaDeviceId'] = id } },
    '@renderer/core/soundEffect/state': { setActiveDevice: (key, label) => calls.push([key, label]) },
    '@renderer/core/soundEffect/deviceIdentity': identity,
  }).default
  useMediaDevice()
  await new Promise(resolve => setTimeout(resolve, 10))
  const changeSetting = async id => {
    settings['player.mediaDeviceId'] = id
    for (const watcher of watchers) watcher.callback(id)
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  return { calls, sinks, saved, listeners, devices, changeSetting, restore }
}
const reports = calls => calls.filter(call => call[0] != 'sink')

test('a device the output cannot use falls back to the default and reports the default device', async() => {
  const list = [dev('default', 'g1', 'Default - Speakers'), dev('spk', 'g1', 'Speakers'), dev('usb', 'g2', 'USB DAC')]
  const harness = await mountMediaDevice({ list, mediaDeviceId: 'usb', sinkFails: ['usb'] })
  try {
    assert.deepEqual(harness.sinks, ['usb', 'default'])
    assert.deepEqual(harness.saved, ['default'])
    // Only the device actually playing is reported, after the output changed to it.
    assert.deepEqual(reports(harness.calls), [['spk', 'Speakers']])
    assert.deepEqual(harness.calls.at(-1), ['spk', 'Speakers'])
    assert.ok(harness.calls.findIndex(call => call[0] == 'spk') > harness.calls.findIndex(call => call[1] == 'default'))
  } finally {
    harness.restore()
  }
})

test('choosing a device in the settings reports it once the output has switched', async() => {
  const list = [dev('default', 'g1', 'Default - Speakers'), dev('spk', 'g1', 'Speakers'), dev('hp', 'g2', 'Headphones')]
  const harness = await mountMediaDevice({ list })
  try {
    assert.deepEqual(reports(harness.calls), [['spk', 'Speakers']])
    await harness.changeSetting('hp')
    assert.deepEqual(harness.calls.slice(-2), [['sink', 'hp'], ['hp', 'Headphones']])
  } finally {
    harness.restore()
  }
})

test('a device chosen in the settings that fails reports the default device', async() => {
  const list = [dev('default', 'g1', 'Default - Speakers'), dev('spk', 'g1', 'Speakers'), dev('hp', 'g2', 'Headphones')]
  const harness = await mountMediaDevice({ list, sinkFails: ['hp'] })
  try {
    await harness.changeSetting('hp')
    assert.deepEqual(harness.sinks.slice(-2), ['hp', 'default'])
    assert.equal(reports(harness.calls).some(call => call[0] == 'hp'), false)
    assert.deepEqual(harness.calls.at(-1), ['spk', 'Speakers'])
  } finally {
    harness.restore()
  }
})
