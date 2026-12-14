const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const loadTsModule = require('../../scripts/test-utils/load-ts-module')

const dir = path.join(__dirname, '../../src/common/soundEffect')
const m = loadTsModule(path.join(dir, 'eqMath.ts'), { './types': loadTsModule(path.join(dir, 'types.ts')) })
const SR = 48000
const db = value => 20 * Math.log10(value)

test('flat bands have unity response and preamp', () => {
  const bands = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]
    .map(freq => ({ type: 'peaking', freq, gain: 0, q: 1.4 }))
  for (const f of [20, 100, 1000, 12345, 20000]) {
    for (const band of bands) assert.ok(Math.abs(m.bandMagnitude(band, f, SR) - 1) < 1e-9)
  }
  assert.equal(m.autoPreamp(bands, SR), 1)
})

test('peaking band reaches its gain at the centre', () => {
  const band = { type: 'peaking', freq: 1000, gain: 6, q: 1.4 }
  assert.ok(Math.abs(db(m.bandMagnitude(band, 1000, SR)) - 6) < 0.01)
  assert.ok(db(m.bandMagnitude(band, 20, SR)) < 0.1)
})

test('shelves ignore Q and reach full gain far from the corner', () => {
  const low = q => ({ type: 'lowshelf', freq: 100, gain: 6, q })
  assert.ok(Math.abs(db(m.bandMagnitude(low(0.7), 20, SR)) - 6) < 0.3)
  assert.ok(Math.abs(db(m.bandMagnitude(low(0.7), 10000, SR))) < 0.1)
  assert.equal(m.bandMagnitude(low(0.7), 150, SR), m.bandMagnitude(low(5), 150, SR))
  const high = q => ({ type: 'highshelf', freq: 8000, gain: -6, q })
  assert.ok(Math.abs(db(m.bandMagnitude(high(0.7), 20000, SR)) + 6) < 0.5)
  assert.equal(m.bandMagnitude(high(0.7), 6000, SR), m.bandMagnitude(high(5), 6000, SR))
})

test('a flat shelf has unity response everywhere', () => {
  for (const type of ['lowshelf', 'highshelf']) {
    const band = { type, freq: 1000, gain: 0, q: 0.7 }
    for (const f of [0, 20, 100, 1000, 12345, 20000]) assert.ok(Math.abs(m.bandMagnitude(band, f, SR) - 1) < 1e-12, `${type} ${f}`)
    assert.equal(m.autoPreamp([band], SR), 1)
  }
})

test('a low shelf boost takes its full gain plus 1 dB of headroom', () => {
  const shelf = [{ type: 'lowshelf', freq: 100, gain: 6, q: 0.7 }]
  assert.ok(Math.abs(m.autoPreamp(shelf, SR) / 10 ** (-7 / 20) - 1) < 1e-9, String(m.autoPreamp(shelf, SR)))
})

test('a non-finite response falls back to the summed boosts plus 1 dB', () => {
  const bands = [
    { type: 'peaking', freq: Number.NaN, gain: 3, q: 1 },
    { type: 'peaking', freq: 1000, gain: 6, q: 1.4 },
    { type: 'peaking', freq: 4000, gain: -4, q: 1.4 },
  ]
  assert.ok(Math.abs(m.autoPreamp(bands, SR) / 10 ** (-10 / 20) - 1) < 1e-12, String(m.autoPreamp(bands, SR)))
})

test('preamp matches the existing headroom rule', () => {
  const boost = [{ type: 'peaking', freq: 1000, gain: 6, q: 1.4 }]
  assert.ok(Math.abs(m.autoPreamp(boost, SR) - 10 ** (-7 / 20)) < 1e-3)
  const cut = [{ type: 'peaking', freq: 1000, gain: -6, q: 1.4 }]
  assert.equal(m.autoPreamp(cut, SR), 1)
})

test('preamp samples the legacy headroom grid', () => {
  // The old 10-band "pop" preset: the player's previous headroom code gave these values
  // (captured from b79d8d97), so migrated curves keep their level.
  const pop = [6, 5, -3, -2, 5, 4, -4, -3, 6, 4]
  const bands = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]
    .map((freq, i) => ({ type: 'peaking', freq, gain: pop[i], q: 1.4 }))
  for (const [sampleRate, legacy] of [[44100, 0.404185210994824], [48000, 0.40417876085930116]]) {
    assert.ok(Math.abs(m.autoPreamp(bands, sampleRate) / legacy - 1) < 1e-6, String(m.autoPreamp(bands, sampleRate)))
  }
  // A low shelf reaches its full gain only at 0 Hz.
  const shelf = [{ type: 'lowshelf', freq: 20, gain: 6, q: 0.7 }]
  assert.ok(Math.abs(m.autoPreamp(shelf, SR) / 10 ** (-7 / 20) - 1) < 1e-9, String(m.autoPreamp(shelf, SR)))
})

test('clampBand clamps every field', () => {
  assert.deepEqual(
    m.clampBand({ type: 'peaking', freq: 5, gain: 30, q: 50 }),
    { type: 'peaking', freq: 20, gain: 15, q: 10 },
  )
  assert.deepEqual(
    m.clampBand({ type: 'peaking', freq: 99999, gain: -30, q: 0.01 }),
    { type: 'peaking', freq: 20000, gain: -15, q: 0.3 },
  )
})

test('clampCorrectionBand keeps the wider range of headphone corrections', () => {
  const wide = { type: 'peaking', freq: 37, gain: 20, q: 0.18 }
  assert.deepEqual(m.clampCorrectionBand(wide), wide)
  assert.deepEqual(
    m.clampCorrectionBand({ type: 'peaking', freq: 5, gain: 30, q: 50 }),
    { type: 'peaking', freq: 20, gain: 24, q: 10 },
  )
  assert.deepEqual(
    m.clampCorrectionBand({ type: 'lowshelf', freq: 99999, gain: -30, q: 0.01 }),
    { type: 'lowshelf', freq: 20000, gain: -24, q: 0.1 },
  )
})

test('combined response and log frequencies', () => {
  const f = m.logFrequencies(5)
  assert.equal(f.length, 5)
  assert.ok(Math.abs(f[0] - 20) < 1e-9 && Math.abs(f[4] - 20000) < 1e-6)
  const r = m.combinedResponseDb([{ type: 'peaking', freq: 1000, gain: 6, q: 1.4 }], [1000], SR)
  assert.ok(Math.abs(r[0] - 6) < 0.01)
})

test('effective bands put the enabled correction before the scene bands, clamped', () => {
  const sceneBand = { type: 'peaking', freq: 1000, gain: 30, q: 1.4 }
  const correctionBand = { type: 'lowshelf', freq: 5, gain: -4, q: 0.7 }
  const state = (correctionEnabled, withCorrection = true) => ({
    params: { eq: [sceneBand], space: {} },
    correction: withCorrection ? { id: 'c', name: 'c', source: 'import', bands: [correctionBand] } : null,
    correctionEnabled,
  })
  assert.deepEqual(m.effectiveBands(state(true)), [{ ...correctionBand, freq: 20 }, { ...sceneBand, gain: 15 }])
  assert.deepEqual(m.effectiveBands(state(false)), [{ ...sceneBand, gain: 15 }])
  assert.deepEqual(m.effectiveBands(state(true, false)), [{ ...sceneBand, gain: 15 }])
})

test('effective bands clamp the correction to the correction limits and the scene to the scene limits', () => {
  const wide = { type: 'peaking', freq: 60, gain: 20, q: 0.18 }
  const result = m.effectiveBands({
    params: { eq: [wide], space: {} },
    correction: { id: 'c', name: 'c', source: 'autoeq', bands: [wide, { ...wide, gain: -30, q: 0.01 }] },
    correctionEnabled: true,
  })
  assert.deepEqual(result, [wide, { ...wide, gain: -24, q: 0.1 }, { ...wide, gain: 15, q: 0.3 }])
})

test('effective bands keep at most 16 bands per layer', () => {
  const bands = (count, gain) => Array.from({ length: count }, (_, i) => ({ type: 'peaking', freq: 100 + i, gain, q: 1 }))
  const result = m.effectiveBands({
    params: { eq: bands(20, 2), space: {} },
    correction: { id: 'c', name: 'c', source: 'import', bands: bands(20, -2) },
    correctionEnabled: true,
  })
  assert.equal(result.length, 32)
  assert.deepEqual(result, [...bands(16, -2), ...bands(16, 2)])
})

test('the precomputed response equals the per-band calculation', () => {
  const bands = [
    { type: 'lowshelf', freq: 105, gain: 6.4, q: 0.7 },
    { type: 'peaking', freq: 37, gain: 0.7, q: 3.96 },
    { type: 'peaking', freq: 3169, gain: -1.7, q: 3.89 },
    { type: 'highshelf', freq: 10000, gain: -2.1, q: 0.7 },
    { type: 'peaking', freq: 8800, gain: 5.1, q: 0.18 },
  ]
  const product = freq => bands.reduce((value, band) => value * m.bandMagnitude(band, freq, SR), 1)
  const freqs = m.logFrequencies(64)
  assert.deepEqual(m.combinedResponseDb(bands, freqs, SR), freqs.map(freq => db(product(freq))))
  const nyquist = SR / 2
  const grid = [0, ...Array.from({ length: 2048 }, (_, i) => 10 * (nyquist / 10) ** (i / 2048)), ...bands.map(band => band.freq)]
  const maximum = Math.max(1, ...grid.map(product))
  assert.equal(m.autoPreamp(bands, SR), 1 / (maximum * 10 ** (1 / 20)))
})
