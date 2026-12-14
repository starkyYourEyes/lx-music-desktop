const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const u = loadTsModule(path.join(__dirname, '../src/renderer/utils/soundEffect.ts'))

test('semitone conversion round-trips the slider range', () => {
  assert.equal(u.semitonesToFactor(0), 1)
  assert.equal(u.semitonesToFactor(12), 2)
  assert.equal(u.semitonesToFactor(-12), 0.5)
  assert.equal(u.factorToSemitones(2 ** (5 / 12)), 5)
})
test('off-grid factors display one decimal', () => {
  assert.equal(u.factorToSemitones(0.7), -6.2)
  assert.equal(u.factorToSemitones(1.5), 7)
})
test('pan period: larger speed is faster and the default stays near 18 s', () => {
  assert.equal(u.panPeriodSeconds(25), 0.72 * 26)
  assert.ok(u.panPeriodSeconds(50) < u.panPeriodSeconds(1))
  assert.equal(u.panPeriodSeconds(99), u.panPeriodSeconds(50))
})
test('audible reflects effective params', () => {
  const flat = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000].map(freq => ({ type: 'peaking', freq, gain: 0, q: 1.4 }))
  const space = (over = {}) => ({
    reverb: '', mix: 50, ...over, panner: { enable: false, speed: 25, radius: 5, ...over.panner },
  })
  const input = (over = {}) => ({ mode: 'effects', bands: flat, space: space(), pitchFactor: 1, ...over })
  assert.equal(u.isSoundEffectAudible(input()), false)
  assert.equal(u.isSoundEffectAudible(input({ bands: [] })), false)
  const actives = [
    { bands: flat.map((band, i) => i == 5 ? { ...band, gain: 0.5 } : band) },
    { bands: [...flat, { type: 'highshelf', freq: 8000, gain: -2, q: 0.7 }] },
    { space: space({ reverb: 'bright-hall.wav' }) },
    { space: space({ panner: { enable: true } }) },
    { pitchFactor: 0.9 },
  ]
  for (const a of actives) {
    assert.equal(u.isSoundEffectAudible(input(a)), true)
    assert.equal(u.isSoundEffectAudible(input({ ...a, mode: 'original' })), false)
  }
})
