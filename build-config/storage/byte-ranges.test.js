const assert = require('node:assert/strict')
const path = require('node:path')
const { describe, it } = require('node:test')
const loadTsModule = require('../../scripts/test-utils/load-ts-module')

const byteRangesPath = path.join(__dirname, '../../src/common/utils/byteRanges.ts')

describe('byte range interval math', () => {
  it('normalizes unsorted, overlapping, and adjacent ranges', () => {
    const { normalizeByteRanges, sumByteRanges } = loadTsModule(byteRangesPath)
    const normalized = normalizeByteRanges([
      [100, 200],
      [0, 50],
      [50, 120],
      [300, 400],
      [250, 310],
      [10, 20],
      [500, 500],
      [-5, 10],
    ])
    assert.deepEqual(normalized, [[0, 200], [250, 400]])
    assert.equal(sumByteRanges(normalized), 350)
  })

  it('merges a new range into existing intervals and checks completion', () => {
    const { mergeByteRange, isCompleteRange } = loadTsModule(byteRangesPath)
    let ranges = mergeByteRange([], 0, 32_768)
    ranges = mergeByteRange(ranges, 131_072, 196_608)
    assert.deepEqual(ranges, [[0, 32_768], [131_072, 196_608]])
    assert.equal(isCompleteRange(ranges, 200_000), false)

    ranges = mergeByteRange(ranges, 32_768, 131_072)
    assert.deepEqual(ranges, [[0, 196_608]])
    assert.equal(isCompleteRange(ranges, 200_000), false)

    ranges = mergeByteRange(ranges, 196_608, 200_000)
    assert.deepEqual(ranges, [[0, 200_000]])
    assert.equal(isCompleteRange(ranges, 200_000), true)
    assert.equal(isCompleteRange([], 0), false)
  })

  it('splits a requested range into ordered local-hit and remote-hole segments', () => {
    const { planByteRangeSegments } = loadTsModule(byteRangesPath)
    const cached = [[0, 65_536], [131_072, 196_608]]

    assert.deepEqual(planByteRangeSegments(cached, 0, 200_000), [
      { kind: 'local', start: 0, end: 65_536 },
      { kind: 'remote', start: 65_536, end: 131_072 },
      { kind: 'local', start: 131_072, end: 196_608 },
      { kind: 'remote', start: 196_608, end: 200_000 },
    ])

    assert.deepEqual(planByteRangeSegments(cached, 10_000, 50_000), [
      { kind: 'local', start: 10_000, end: 50_000 },
    ])

    assert.deepEqual(planByteRangeSegments(cached, 70_000, 150_000), [
      { kind: 'remote', start: 70_000, end: 131_072 },
      { kind: 'local', start: 131_072, end: 150_000 },
    ])
  })

  it('validates ranges JSON strictly and rejects malformed or out-of-bounds intervals', () => {
    const { parseByteRangesJson } = loadTsModule(byteRangesPath)
    assert.deepEqual(parseByteRangesJson('[[0,100],[200,300]]', 300), [[0, 100], [200, 300]])
    assert.equal(parseByteRangesJson('not-json'), null)
    assert.equal(parseByteRangesJson('{"a":1}'), null)
    assert.equal(parseByteRangesJson('[[0,400]]', 300), null)
    assert.equal(parseByteRangesJson('[[100,100]]'), null)
    assert.equal(parseByteRangesJson('[[-1,10]]'), null)
    assert.equal(parseByteRangesJson('[[0,10,20]]'), null)
  })
})
