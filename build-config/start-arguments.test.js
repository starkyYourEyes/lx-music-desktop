const assert = require('node:assert/strict')
const test = require('node:test')
const startApp = require('./test-utils/start-app')

test('-dha turns hardware acceleration off while Electron still allows it', t => {
  assert.equal(startApp(t, { args: ['-dha'] }).hardwareAcceleration, false)
})

test('-dhmkh keeps Chromium away from the media keys', t => {
  assert.equal(startApp(t, { args: ['-dhmkh'] }).switches['disable-features'], 'HardwareMediaKeyHandling')
})

test('with -dhmkh features somebody turned off when starting the app stay off', t => {
  assert.equal(startApp(t, { args: ['-dhmkh'], given: { 'disable-features': 'Vulkan' } }).switches['disable-features'],
    'HardwareMediaKeyHandling,Vulkan')
})

test('-ugd asks for desktop OpenGL, on Linux only', t => {
  for (const [platform, backend] of [['linux', 'desktop'], ['win32', undefined], ['darwin', undefined]]) {
    assert.equal(startApp(t, { platform, args: ['-ugd'] }).switches['use-gl'], backend, platform)
  }
})

// Desktop OpenGL for everybody makes the GPU process of Electron 37 exit. The processor then draws the pages, which
// took about three times the processor time for the turning record.
test('without these arguments Chromium keeps its own choice', t => {
  const { hardwareAcceleration, switches } = startApp(t, { args: ['-hidden', '-search=-dha'] })
  assert.equal(hardwareAcceleration, true)
  assert.deepEqual(['disable-features', 'use-gl'].filter(name => name in switches), [])
})
