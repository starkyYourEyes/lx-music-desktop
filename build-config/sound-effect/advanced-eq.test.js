// Adapted from fssdyql/LX-music-BLive-desktop (Apache-2.0, feeaea7). See UPSTREAM.md.
const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { runInNewContext } = require('node:vm')
const { makeBank, targetCurve, validateProfile } = require('../../src/renderer/plugins/player/advancedEq/profile.js')

const example = JSON.parse(readFileSync(require.resolve('../../doc/advanced-eq.example.json'), 'utf8'))
const band = { type: 'peaking', frequency: 1000, q: 1, gain: 0 }
const flat = { version: 1, name: 'flat', inputGain: 0, outputGain: 0, bands: [band] }
const profile = change => ({ ...flat, bands: [{ ...band, ...change }] })
const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`)

test('JSON v1 accepts five filters and endpoints, rejects invalid values without coercion', () => {
  validateProfile(example)
  validateProfile({ ...flat, inputGain: -24, outputGain: 24, bands: Array(40).fill(band) })
  validateProfile(profile({ frequency: 20, gain: -24, q: 0.1 }))
  validateProfile(profile({ frequency: 20000, gain: 24, q: 10 }))
  for (const invalid of [null, {}, { ...flat, version: '1' }, { ...flat, bands: [] }, { ...flat, extra: true },
    { ...flat, bands: Array(41).fill(band) }, { ...flat, inputGain: -24.1 }, { ...flat, outputGain: 25 },
    { ...flat, target: [[300, 2], [300, 3]] }, { ...flat, target: [[50, 3], [300, 25]] }]) {
    assert.throws(() => validateProfile(invalid))
  }
  for (const invalid of [{ type: 'bandpass' }, { type: 'highpass', gain: -1 }, { channel: 'mono' },
    { gain: '3' }, { gain: null }, { q: 0.09 }, { q: 10.1 }, { gain: 24.1 }, { frequency: 19 }, { frequency: 20001 }, { frequency: Infinity }]) {
    assert.throws(() => validateProfile(profile(invalid)), /第 1 段/)
  }
  assert.throws(() => validateProfile(profile({ frequency: 16000 }), 32000))
})

const rate = 48000
const code = readFileSync(require.resolve('../../src/renderer/plugins/player/advancedEq/processor.js'), 'utf8')
let Processor
runInNewContext(code, {
  sampleRate: rate,
  AudioWorkletProcessor: class { port = {} },
  registerProcessor(name, processor) {
    assert.equal(name, 'blive-advanced-eq')
    Processor = processor
  },
})
const create = (banks, opts) => {
  const node = new Processor()
  node.port.onmessage({ data: { banks, factor: 1, slot: 0, protect: 'off', ...opts } })
  return node
}
// Compare the final steady-state RMS of a 1 kHz sine to its input.
const measure = (node, polarity = 1, hz = 1000) => {
  const l = new Float32Array(128)
  const r = new Float32Array(128)
  const out = [new Float32Array(128), new Float32Array(128)]
  let energy = 0
  let peak = 0
  for (let n = 0; n < 150; n++) {
    for (let i = 0; i < l.length; i++) {
      l[i] = 0.125 * Math.sin(2 * Math.PI * hz * (128 * n + i) / rate)
      r[i] = l[i] * polarity
    }
    node.process([[l, r]], [out])
    if (n < 75) continue
    for (const x of out[0]) {
      energy += x * x
      peak = Math.max(peak, Math.abs(x))
    }
  }
  return { peak, db: 10 * Math.log10(energy / (75 * 128 * 0.125 ** 2 / 2)) }
}

test('EQ response, target, M/S routing, compensation and 1x/2x/4x output', () => {
  const p = profile({ gain: 6, channel: 'side' })
  for (const factor of [1, 2, 4]) {
    const bank = makeBank(p, rate * factor, true)
    near(bank.peak, 6)
    const node = create([bank], { ms: true, factor })
    near(measure(node).db, 0, 0.01)
    near(measure(node, -1).db, 6, 0.01)
    bank.gains = bank.gains.map(v => v * 10 ** (-bank.peak / 20))
    near(measure(create([bank], { ms: true, factor }), -1).db, 0, 0.01)
  }
  const target = targetCurve(example, makeBank(example, rate, false))
  near(target[0], -8)
  near(target.at(-1), -6)
})

test('stopping the worklet releases the audio thread', () => {
  const node = create([makeBank(flat, rate, false)])
  let closed = false
  node.port.close = () => { closed = true }
  node.port.onmessage({ data: null })
  assert.ok(closed)
  assert.equal(node.process([[]], [[]]), false)
})

test('bypass, mute and solo are distinct and do not mutate the profile', () => {
  const p = profile({ gain: 9 })
  const render = mode => create([makeBank(p, rate, false, [mode])])
  near(measure(render('bypass')).db, 0)
  assert.ok(measure(render('mute')).db < -90)
  near(measure(render('solo')).db, 0)
  assert.ok(measure(render('solo'), 1, 100).db < -15)
  assert.equal(p.bands[0].gain, 9)
})

test('A/B match attenuates the louder bank, output protection caps peaks', () => {
  const banks = [flat, { ...flat, inputGain: 6, outputGain: 3 }].map(p => makeBank(p, rate, false))
  for (const match of [true, false]) {
    const node = create(banks, { match })
    near(measure(node).db, 0)
    node.port.onmessage({ data: { slot: 1 } })
    near(measure(node).db, match ? 0 : 9, 0.01)
  }
  const hot = [makeBank({ ...flat, outputGain: 24 }, rate, false)]
  assert.ok(measure(create(hot)).peak > 1)
  for (const protect of ['limit', 'soft']) assert.ok(measure(create(hot, { protect })).peak <= 1)
})
