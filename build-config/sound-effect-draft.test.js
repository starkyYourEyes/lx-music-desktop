const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const HZ31 = 'player.soundEffect.biquadFilter.hz31'
const HZ62 = 'player.soundEffect.biquadFilter.hz62'

const load = () => {
  const appSetting = vue.reactive({ [HZ31]: 0, [HZ62]: 0 })
  const updates = []
  const store = loadTsModule(path.join(__dirname, '../src/renderer/store/soundEffectDraft.ts'), {
    '@common/utils/vueTools': vue,
    '@renderer/store/setting': { appSetting, updateSetting: patch => { updates.push(patch) } },
  })
  return { appSetting, updates, ...store }
}

test('draft values win over settings', () => {
  const { setEffectDraft, getEffectValue, updates } = load()
  setEffectDraft({ [HZ31]: 3.5 })
  assert.equal(getEffectValue(HZ31), 3.5)
  assert.deepEqual(updates, [])
})

test('commit sends one update with only drafted keys', () => {
  const { setEffectDraft, commitEffectDraft, updates } = load()
  setEffectDraft({ [HZ31]: 3.5 })
  commitEffectDraft([HZ31, HZ62])
  assert.deepEqual(updates, [{ [HZ31]: 3.5 }])
})

test('commit without drafts does not save', () => {
  const { commitEffectDraft, updates } = load()
  commitEffectDraft([HZ31])
  assert.deepEqual(updates, [])
})

test('any setting change for a drafted key drops the draft', async() => {
  const { appSetting, setEffectDraft, getEffectValue } = load()
  setEffectDraft({ [HZ31]: 3.5 })
  appSetting[HZ31] = 6
  await vue.nextTick()
  assert.equal(getEffectValue(HZ31), 6)
  appSetting[HZ31] = 7
  assert.equal(getEffectValue(HZ31), 7)
})
