const assert = require('node:assert/strict')
const test = require('node:test')
const path = require('node:path')
const { reactive, nextTick } = require('vue')
const load = require('../../scripts/test-utils/load-ts-module')
const example = require('../../doc/advanced-eq.example.json')
const key = 'player.soundEffect.advancedProfiles'

const setup = (raw = '', getEffectsSampleRate = () => 48000) => {
  const sent = []
  const appSetting = reactive({ [key]: raw })
  const store = load(path.resolve(__dirname, '../../src/renderer/store/advancedEq.js'), {
    '@common/utils/vueTools': require('vue'),
    '@renderer/plugins/player': { getEffectsSampleRate },
    '@renderer/plugins/player/advancedEq/profile': require('../../src/renderer/plugins/player/advancedEq/profile.js'),
    '@renderer/store/setting': { appSetting, updateSetting: data => Object.assign(appSetting, data) },
  })
  const start = onError => {
    sent.push(structuredClone(store.processorConfig()))
    return store.attachProcessor({ port: { postMessage: data => sent.push(structuredClone(data)) } }, onError)
  }
  return { store, appSetting, sent, start }
}

test('one bank by default, only coefficients travel to the worklet and A/B preserves running meters', async() => {
  const { store, appSetting, sent, start } = setup()
  const stop = start(assert.fail)
  assert.equal(sent[0].banks.length, 1)
  assert.equal(sent[0].factor, 1)
  assert.deepEqual(Object.keys(sent[0].banks[0]).sort(), ['channels', 'gains'])
  store.saveOptions({ profiles: [store.current.value, example], factor: 2, ms: true })
  await nextTick()
  assert.equal(sent.at(-1).banks.length, 2)
  assert.equal(sent.at(-1).factor, 2)
  store.saveOptions({ slot: 1 })
  await nextTick()
  assert.deepEqual(sent.at(-1), { slot: 1 })
  const saved = appSetting[key]
  store.toggleMode(0, 'solo')
  await nextTick()
  assert.equal(sent.at(-1).banks[1].channels[0].length, 1)
  assert.equal(appSetting[key], saved)
  stop()
  const count = sent.length
  store.saveOptions({ slot: 0 })
  await nextTick()
  assert.equal(sent.length, count)
})

test('invalid imports, oversized data and extra slots cannot replace the saved profile', async() => {
  const { store, appSetting } = setup()
  const file = { name: 'preset.json', size: 42, text: async() => '\uFEFF' + JSON.stringify(example) }
  await store.importProfile(file)
  assert.deepEqual(store.current.value, example)
  const saved = appSetting[key]
  await assert.rejects(store.importProfile({ ...file, size: 262145, text: assert.fail }))
  await assert.rejects(store.importProfile({ ...file, text: async() => '{}' }))
  assert.throws(() => store.saveOptions({ profiles: Array(3).fill(example) }))
  assert.equal(appSetting[key], saved)
  const invalid = setup('{"profiles":[]}')
  assert.equal(invalid.store.invalid.value, true)
  assert.throws(() => invalid.store.processorConfig())
  assert.equal(invalid.sent.length, 0)
})

test('an open preview revalidates the stored curve once the real output rate is known', () => {
  let rate = null
  const { store, appSetting } = setup('', () => rate)
  store.saveOptions({ profiles: [example] })
  const saved = appSetting[key]
  assert.equal(store.invalid.value, false)
  rate = 32000
  assert.throws(() => store.processorConfig())
  assert.equal(store.invalid.value, true)
  assert.equal(store.current.value.name, 'Flat')
  assert.equal(appSetting[key], saved)
})
