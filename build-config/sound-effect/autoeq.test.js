const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const loadTsModule = require('../../scripts/test-utils/load-ts-module')

const root = path.join(__dirname, '../..')
const parser = loadTsModule(path.join(root, 'src/common/soundEffect/autoEqParser.ts'), {
  '@common/soundEffect/types': { EQ_LIMITS: { maxBands: 16 } },
})

const parametric = `Preamp: -6.1 dB
Filter 1: ON LSC Fc 105 Hz Gain 6.4 dB Q 0.70
Filter 2: ON PK Fc 8800 Hz Gain 5.1 dB Q 1.42
Filter 3: ON PK Fc 118 Hz Gain -3.1 dB Q 0.50
Filter 4: ON PK Fc 37 Hz Gain 0.7 dB Q 3.96
Filter 5: ON PK Fc 3169 Hz Gain -1.7 dB Q 3.89
Filter 6: ON HSC Fc 10000 Hz Gain -2.1 dB Q 0.70
Filter 7: ON PK Fc 1227 Hz Gain -1.2 dB Q 2.53
Filter 8: ON PK Fc 2055 Hz Gain 1.2 dB Q 3.23
Filter 9: ON PK Fc 587 Hz Gain 0.4 dB Q 1.19
Filter 10: ON PK Fc 5332 Hz Gain -1.1 dB Q 5.75
`

const fixed = ['Preamp: -7.4 dB']
const fixedGains = [7.0, 2.6, -1.2, -2.2, 0.5, -1.0, 0.7, -1.2, 5.1, -3.6]
;[31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000].forEach((f, i) => {
  fixed.push(`Filter ${i + 1}: ON PK Fc ${f} Hz Gain ${fixedGains[i]} dB Q 1.41`)
})

const plain = bands => JSON.parse(JSON.stringify(bands))
const errorKey = fn => { try { fn() } catch (error) { return error.message } return null }

test('parses AutoEq parametric text', () => {
  const bands = plain(parser.parseAutoEqText(parametric))
  assert.equal(bands.length, 10)
  assert.deepEqual(bands[0], { type: 'lowshelf', freq: 105, gain: 6.4, q: 0.7 })
  assert.deepEqual(bands[1], { type: 'peaking', freq: 8800, gain: 5.1, q: 1.42 })
  assert.deepEqual(bands[5], { type: 'highshelf', freq: 10000, gain: -2.1, q: 0.7 })
})

test('parses fixed band text', () => {
  const bands = plain(parser.parseAutoEqText(fixed.join('\r\n')))
  assert.equal(bands.length, 10)
  assert.deepEqual(bands.map(b => b.freq), [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000])
  assert.ok(bands.every(b => b.type == 'peaking' && b.q == 1.41))
  assert.deepEqual(bands.map(b => b.gain), fixedGains)
})

test('maps LS and HS aliases to shelf types', () => {
  const bands = plain(parser.parseAutoEqText('Filter 1: ON LS Fc 100 Hz Gain 1 dB Q 0.7\nFilter 2: ON HS Fc 9000 Hz Gain -1 dB Q 0.7'))
  assert.deepEqual(bands.map(b => b.type), ['lowshelf', 'highshelf'])
})

test('skips OFF filters', () => {
  const bands = plain(parser.parseAutoEqText('Preamp: -1 dB\nFilter 1: OFF PK Fc 100 Hz Gain 1 dB Q 1\nFilter 2: ON PK Fc 200 Hz Gain 2 dB Q 1'))
  assert.equal(bands.length, 1)
  assert.equal(bands[0].freq, 200)
})

test('rejects malformed lines without changing anything', () => {
  const invalid = 'player__sound_effect_correction_import_invalid'
  assert.equal(errorKey(() => parser.parseAutoEqText('Filter 1: ON PK Fc abc Hz Gain 1 dB Q 1')), invalid)
  assert.equal(errorKey(() => parser.parseAutoEqText(parametric + 'Filter 11: ON XX Fc 100 Hz Gain 1 dB Q 1\n')), invalid)
  assert.equal(errorKey(() => parser.parseAutoEqText('Preamp: -1 dB\n')), invalid)
  assert.equal(errorKey(() => parser.parseAutoEqText('')), invalid)
})

test('rejects more than 16 filters', () => {
  const lines = Array.from({ length: 17 }, (_, i) => `Filter ${i + 1}: ON PK Fc ${100 + i} Hz Gain 1 dB Q 1`)
  assert.equal(errorKey(() => parser.parseAutoEqText(lines.join('\n'))), 'player__sound_effect_correction_import_too_many')
  assert.equal(parser.parseAutoEqText(lines.slice(0, 16).join('\n')).length, 16)
})

const types = loadTsModule(path.join(root, 'src/common/soundEffect/types.ts'))
const eqMath = loadTsModule(path.join(root, 'src/common/soundEffect/eqMath.ts'), { './types': types })
const loadDb = entries => {
  const db = loadTsModule(path.join(root, 'src/renderer/core/soundEffect/autoEqDatabase.ts'), {
    '@common/soundEffect/eqMath': eqMath,
  })
  const load = db.loadAutoEqDatabase
  return { ...db, loadAutoEqDatabase: async() => load(async() => ({ default: { commit: 'abc', entries } })) }
}

const fakeEntries = [
  ['Sennheiser HD 650', 'oratory1990', [[1, 105, 6.4, 0.7], [0, 8800, 5.1, 1.42], [2, 10000, -2.1, 0.7]]],
  ['AKG K240 HD650-like', 'crinacle', [[0, 1000, 1, 1]]],
  ['Sony WH-1000XM4', 'Rtings', [[0, 500, 2, 1]]],
]

test('search normalizes case, spaces and dashes', async() => {
  const db = loadDb(fakeEntries)
  await db.loadAutoEqDatabase()
  for (const query of ['hd650', 'HD 650', 'hd-650', 'hd_650']) {
    const names = db.searchHeadphones(query).map(r => r.name)
    assert.ok(names.includes('Sennheiser HD 650'), query)
  }
  assert.deepEqual(db.searchHeadphones('zzz'), [])
  assert.deepEqual(db.searchHeadphones('   '), [])
  assert.equal(db.searchHeadphones('hd', 1).length, 1)
})

test('search ranks prefix matches first', async() => {
  const db = loadDb(fakeEntries)
  await db.loadAutoEqDatabase()
  assert.deepEqual(db.searchHeadphones('akg').map(r => r.name), ['AKG K240 HD650-like'])
  const ranked = loadDb([fakeEntries[0], ['HD 650 Clone', 'Rtings', [[0, 1000, 1, 1]]]])
  await ranked.loadAutoEqDatabase()
  assert.equal(ranked.searchHeadphones('hd650')[0].name, 'HD 650 Clone')
})

test('builds a correction from a database entry', async() => {
  const db = loadDb(fakeEntries)
  await db.loadAutoEqDatabase()
  const [hit] = db.searchHeadphones('hd 650 ')
  const correction = JSON.parse(JSON.stringify(db.getHeadphoneCorrection(hit.id)))
  assert.equal(correction.source, 'autoeq')
  assert.equal(correction.name, 'Sennheiser HD 650')
  assert.equal(correction.id, hit.id)
  assert.deepEqual(correction.bands.map(b => b.type), ['lowshelf', 'peaking', 'highshelf'])
  assert.throws(() => db.getHeadphoneCorrection('missing'))
})

test('search before loading finds nothing', () => {
  assert.deepEqual(loadDb(fakeEntries).searchHeadphones('hd'), [])
})

const TYPE_NAMES = ['peaking', 'lowshelf', 'highshelf']
const realEntries = require('../../src/renderer/assets/autoeq/headphones.json').entries
const asBands = entry => entry[2].map(([t, freq, gain, q]) => ({ type: TYPE_NAMES[t], freq, gain, q }))

test('database corrections keep their measured values, including wide Q and large gains', async() => {
  const db = loadDb(realEntries)
  await db.loadAutoEqDatabase()
  const picks = [
    realEntries.find(entry => entry[0] == 'Sennheiser HD 650'),
    realEntries.find(entry => entry[2].some(band => band[0] == 0 && band[3] < 0.3)),
    realEntries.find(entry => entry[2].some(band => Math.abs(band[2]) > 15)),
  ]
  for (const entry of picks) {
    assert.ok(entry)
    const correction = JSON.parse(JSON.stringify(db.getHeadphoneCorrection('autoeq:' + entry[0])))
    assert.deepEqual(correction.bands, asBands(entry), entry[0])
  }
})
