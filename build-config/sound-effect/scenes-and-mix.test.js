const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const loadTsModule = require('../../scripts/test-utils/load-ts-module')

const root = path.join(__dirname, '../..')
const dir = path.join(root, 'src/common/soundEffect')
const types = loadTsModule(path.join(dir, 'types.ts'))
const reverbs = loadTsModule(path.join(dir, 'reverbs.ts'))
const mix = loadTsModule(path.join(dir, 'mix.ts'), { './reverbs': reverbs })
const scenes = loadTsModule(path.join(dir, 'builtinScenes.ts'), { './types': types, './reverbs': reverbs })

const byFile = file => reverbs.REVERBS.find(r => r.file === file)
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} !== ${expected}`)

test('reverb table has the thirteen built-in impulse responses', () => {
  assert.equal(reverbs.REVERBS.length, 13)
  for (const r of reverbs.REVERBS) {
    assert.ok(['room', 'hall', 'special'].includes(r.group))
    assert.equal(r.nameKey, `player__sound_effect_reverb_${r.file.replace(/\.wav$/, '').replace(/-/g, '_')}`)
    assert.ok(Number.isFinite(r.rt60) && r.rt60 >= 0)
    assert.equal(r.rt60, Math.round(r.rt60 * 10) / 10)
  }
})

test('mix 50 reproduces the step-1 normalized preset level', () => {
  const hall = byFile('bright-hall.wav')
  const a = mix.reverbGains(hall, 50)
  near(a.dry, 0.8)
  near(a.wet, 2.4)
  const b = mix.reverbGains(byFile('s2_r4_bd.wav'), 50)
  near(b.dry, 1)
  near(b.wet, 0.5)
  assert.equal(mix.reverbGains(hall, 0).wet, 0)
  near(mix.reverbGains(hall, 100).wet, 2 * a.wet)
})

test('telephone crossfades', () => {
  const tel = byFile('filter-telephone.wav')
  assert.deepEqual(mix.reverbGains(tel, 0), { dry: 1, wet: 0 })
  assert.deepEqual(mix.reverbGains(tel, 100), { dry: 0, wet: 3 })
})

test('legacyMix inverts the mapping', () => {
  for (const r of reverbs.REVERBS) {
    assert.equal(mix.legacyMix(r, r.mainGain, r.sendGain), r.mainGain > 0 ? 50 : 100, r.file)
  }
  assert.equal(mix.legacyMix(byFile('bright-hall.wav'), 0.8, 4.8), 100)
  assert.equal(mix.legacyMix(byFile('bright-hall.wav'), 0, 1), 100)
  assert.equal(mix.legacyMix(byFile('bright-hall.wav'), 0.8, 0), 0)
  assert.equal(mix.legacyMix(byFile('filter-telephone.wav'), 0, 0), 0)
  // No wet at all: the old sound had no reverb, whatever the dry gain.
  assert.equal(mix.legacyMix(byFile('bright-hall.wav'), 0, 0), 0)
})

test('the reverb gain table is unchanged', () => {
  // Frozen: these gains decide the level of every migrated and built-in reverb.
  assert.deepEqual(reverbs.REVERBS.map(({ file, mainGain, sendGain }) => [file, mainGain, sendGain]), [
    ['filter-telephone.wav', 0, 3],
    ['s2_r4_bd.wav', 1.8, 0.9],
    ['bright-hall.wav', 0.8, 2.4],
    ['cinema-diningroom.wav', 0.6, 2.3],
    ['dining-living-true-stereo.wav', 0.6, 1.8],
    ['living-bedroom-leveled.wav', 0.6, 2.1],
    ['spreader50-65ms.wav', 1, 2.5],
    ['s3_r1_bd.wav', 1.8, 0.8],
    ['matrix-reverb1.wav', 1.5, 0.9],
    ['matrix-reverb2.wav', 1.3, 1],
    ['cardiod-35-10-spread.wav', 1.8, 0.6],
    ['tim-omni-35-10-magnetic.wav', 1, 0.2],
    ['feedback-spring.wav', 1.8, 0.8],
  ])
})

test('builtin scenes are valid', () => {
  const list = scenes.BUILTIN_SCENES
  assert.deepEqual(list.map(s => s.id), [
    'builtin:original', 'builtin:pop', 'builtin:dance', 'builtin:rock', 'builtin:classical', 'builtin:vocal', 'builtin:slow',
    'builtin:electronic', 'builtin:subwoofer', 'builtin:soft', 'builtin:concert', 'builtin:ktv', 'builtin:cinema', 'builtin:8d',
  ])
  assert.equal(new Set(list.map(s => s.id)).size, 14)
  const L = types.EQ_LIMITS
  for (const s of list) {
    assert.equal(s.builtIn, true)
    assert.equal(s.name, `player__sound_effect_scene_${s.id.replace('builtin:', '')}`)
    assert.ok(s.eq.length <= L.maxBands)
    for (const b of s.eq) {
      assert.ok(['peaking', 'lowshelf', 'highshelf'].includes(b.type))
      assert.ok(b.freq >= L.minFreq && b.freq <= L.maxFreq)
      assert.ok(b.gain >= L.minGain && b.gain <= L.maxGain)
      assert.ok(b.q >= L.minQ && b.q <= L.maxQ)
    }
    assert.ok(s.space.reverb === '' || byFile(s.space.reverb), s.id)
    assert.ok(s.space.mix >= 0 && s.space.mix <= 100)
  }
  const pop = list.find(s => s.id === 'builtin:pop')
  assert.deepEqual(pop.eq.map(b => b.gain), [6, 5, -3, -2, 5, 4, -4, -3, 6, 4])
  assert.deepEqual(pop.eq.map(b => b.freq), [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000])
  assert.ok(pop.eq.every(b => b.q === 1.4 && b.type === 'peaking'))
})

test('builtin scene details', () => {
  const get = id => scenes.BUILTIN_SCENES.find(s => s.id === `builtin:${id}`)
  const off = { enable: false, speed: 25, radius: 5 }
  assert.deepEqual(get('original').eq, scenes.flatTenBands())
  assert.deepEqual(get('original').space, { reverb: '', mix: 50, panner: off })
  assert.deepEqual(get('8d').space, { reverb: '', mix: 50, panner: { enable: true, speed: 25, radius: 5 } })
  assert.deepEqual(get('concert').eq, [
    { type: 'lowshelf', freq: 120, gain: 3, q: 1.4 },
    { type: 'highshelf', freq: 8000, gain: 2.5, q: 1.4 },
  ])
  assert.deepEqual(get('concert').space, { reverb: 'bright-hall.wav', mix: 60, panner: off })
  assert.deepEqual(get('ktv').eq.map(b => [b.type, b.freq, b.gain]), [['peaking', 250, -2], ['peaking', 2500, 3], ['highshelf', 10000, 1.5]])
  assert.equal(get('ktv').space.reverb, 'living-bedroom-leveled.wav')
  assert.equal(get('ktv').space.mix, 55)
  assert.deepEqual(get('cinema').eq.map(b => [b.type, b.freq, b.gain]), [['lowshelf', 80, 4], ['peaking', 3000, 1.5]])
  assert.equal(get('cinema').space.reverb, 'cinema-diningroom.wav')
  assert.equal(get('cinema').space.mix, 50)
  const flat = scenes.flatTenBands()
  assert.equal(flat.length, 10)
  assert.ok(flat.every(b => b.type === 'peaking' && b.gain === 0 && b.q === 1.4))
  assert.deepEqual(scenes.tenBandsFromGains([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]).map(b => b.gain), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
})
