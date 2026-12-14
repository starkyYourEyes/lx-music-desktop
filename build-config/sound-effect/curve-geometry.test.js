const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const loadTsModule = require('../../scripts/test-utils/load-ts-module')

const root = path.resolve(__dirname, '../..')
const types = loadTsModule(path.join(root, 'src/common/soundEffect/types.ts'))
const geometry = loadTsModule(path.join(root, 'src/renderer/core/soundEffect/curveGeometry.ts'), {
  '@common/soundEffect/types': types,
})
const { freqToX, xToFreq, gainToY, yToGain, stepFreq, nudgeQ } = geometry

const near = (actual, expected, tolerance = 1e-6) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≈ ${expected}`)
}

test('frequency axis is logarithmic from 20 Hz to 20 kHz', () => {
  assert.equal(freqToX(20, 600), 0)
  assert.equal(freqToX(20000, 600), 600)
  near(freqToX(632.4555, 600), 300, 1e-3)
  near(xToFreq(freqToX(1000, 600), 600), 1000)
  near(xToFreq(0, 600), 20)
  near(xToFreq(600, 600), 20000)
})

test('gain axis is linear from +15 dB at the top to -15 dB at the bottom', () => {
  assert.equal(gainToY(15, 150), 0)
  assert.equal(gainToY(-15, 150), 150)
  assert.equal(gainToY(0, 150), 75)
  near(yToGain(gainToY(4.5, 150), 150), 4.5)
  near(yToGain(0, 150), 15)
})

test('frequency steps are twelfths of an octave and stay in range', () => {
  near(stepFreq(1000, 12), 2000)
  near(stepFreq(1000, -12), 500)
  near(stepFreq(1000, 1), 1000 * 2 ** (1 / 12))
  assert.equal(stepFreq(19900, 12), 20000)
  assert.equal(stepFreq(21, -12), 20)
})

test('wheel nudges Q by a factor of 1.1 per notch, clamped', () => {
  near(nudgeQ(1, -100), 1.1)
  near(nudgeQ(1.1, 100), 1)
  assert.equal(nudgeQ(1, 0), 1)
  assert.equal(nudgeQ(9.9, -100), 10)
  assert.equal(nudgeQ(0.31, 100), 0.3)
})
