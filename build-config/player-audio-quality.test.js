const assert = require('node:assert/strict')
const { execFile } = require('node:child_process')
const fs = require('node:fs/promises')
const { createTestStorageRoot } = require('./storage/helpers/test-storage-root')
const path = require('node:path')
const { promisify } = require('node:util')
const { before, after, test } = require('node:test')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')
let fixture
let outputPath
let results

before(async() => {
  fixture = createTestStorageRoot('lx-player-audio-test-')
  outputPath = fixture.path
  for (const [file, name] of [
    ['src/renderer/plugins/player/index.ts', 'player.js'],
    ['src/common/soundEffect/eqMath.ts', 'eqMath.js'],
    ['src/common/soundEffect/types.ts', 'types.js'],
  ]) {
    const source = await fs.readFile(path.join(root, file), 'utf8')
    // Resolve the real worklet relative to the isolated Electron page.
    const { outputText } = ts.transpileModule(source.replaceAll('import.meta.url', 'window.location.href'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    })
    await fs.writeFile(path.join(outputPath, name), outputText)
  }
  await fs.mkdir(path.join(outputPath, 'advancedEq'))
  const worklet = 'advancedEq/processor.js'
  await fs.copyFile(path.join(root, 'src/renderer/plugins/player', worklet), path.join(outputPath, worklet))
  await fs.writeFile(path.join(outputPath, 'index.html'), '<!doctype html>')
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  await promisify(execFile)(require('electron'), [
    path.join(__dirname, 'test-utils/render-player-audio.js'), outputPath,
  ], { env, windowsHide: true, timeout: 60000 })
  results = JSON.parse(await fs.readFile(path.join(outputPath, 'results.json'), 'utf8'))
}, { timeout: 65000 })

after(async() => {
  if (outputPath) {
    assert.ok(path.basename(outputPath).startsWith('lx-player-audio-test-'))
    fixture.cleanup()
  }
})

for (const [scenario, description] of [
  ['flat', 'opening the analyser preserves unprocessed stereo samples and dynamics'],
  ['disabled', 'disabling convolution restores unprocessed audio'],
  ['reset', 'repeatedly clearing convolution keeps the dry signal at unity gain'],
  ['during-playback', 'disabling convolution during rendering restores the dry signal'],
  ['enabled', 'enabled convolution keeps the wet/dry ratio without compressing the dry signal'],
  ['reenabled', 'replacing and re-enabling convolution does not duplicate the dry path'],
  ['eq', 'EQ without convolution is not subject to hidden compression'],
  ['original', 'original mode bypasses saved EQ and convolution even before graph initialization'],
  ['advanced', 'the real advanced worklet replaces the standard curve and keeps the output limiter'],
  ['advanced-off', 'disabling the advanced worklet restores the ordinary EQ'],
  ['restore-effects', 'returning to effects restores the saved equalizer'],
  ['boost', 'boosted equalizer includes automatic input headroom'],
  ['eq-reset', 'resetting boosted EQ restores unity gain'],
  ['mode-live', 'rapid mode changes settle on original audio without clicks'],
  ['eq-live', 'rapid equalizer changes safely settle on the latest curve'],
  ['policy-off', 'disabled optional policies preserve original audio after effects were initialized'],
  ['visualization-off', 'turning visualization off leaves the active equalizer audible'],
  ['effects-off-live', 'turning effects off during playback restores original output'],
  ['legacy-curve', 'the old pop curve through the parametric chain renders like the old 10-band EQ'],
]) {
  test(description, () => {
    const cases = results.filter(result => result.scenario == scenario)
    assert.equal(cases.length, 4)
    for (const result of cases) {
      assert.ok(result.maxError < 0.00001, JSON.stringify(result))
      if (scenario == 'legacy-curve') {
        assert.ok(result.fullError < 0.00001, JSON.stringify(result))
        // The preamp the old API applied to this curve (captured at b79d8d97).
        assert.ok(Math.abs(result.legacyPreampRatio - 1) < 1e-6, JSON.stringify(result))
      }
      if (scenario == 'mode-live') assert.ok(result.switchStep < 0.04, JSON.stringify(result))
      if (scenario == 'eq-live') assert.ok(result.peak < 0.96, JSON.stringify(result))
    }
  })
}

test('rebuilding the filter chain during playback is click-free and settles on the new curve', () => {
  const cases = results.filter(result => result.scenario == 'rebuild-live')
  assert.equal(cases.length, 4)
  for (const result of cases) {
    // No sample step in the switch window beyond the music's own (a cut low-band tail gives about 7x).
    assert.ok(result.stepRatio < 1.25, JSON.stringify(result))
    assert.ok(result.switchMaxStep < 0.05, JSON.stringify(result))
    assert.ok(Math.abs(20 * Math.log10(result.level / result.expectedLevel)) <= 0.1, JSON.stringify(result))
  }
})

test('switching scenes through reverb and 3D panning is click-free', () => {
  const cases = results.filter(result => result.scenario == 'scene-switch')
  assert.equal(cases.length, 2)
  for (const result of cases) {
    assert.equal(result.switches.length, 7)
    for (const change of result.switches) {
      // No sample step in a switch window beyond the music's own around it...
      assert.ok(change.stepRatio < 1.25, JSON.stringify({ sampleRate: result.sampleRate, ...change }))
      // ...nor beyond what the output's own level allows at that moment. A cut reverb tail or an abrupt
      // HRTF onset gives 1.6x to over 3x; HRTF's own direction changes while panning stay near 1.25x.
      assert.ok(change.clickRatio < 1.5, JSON.stringify({ sampleRate: result.sampleRate, ...change }))
    }
  }
})

test('the parametric chain matches the shared response math', () => {
  const cases = results.filter(result => result.scenario == 'parametric-response')
  assert.equal(cases.length, 2)
  for (const result of cases) {
    assert.deepEqual(result.filters, ['lowshelf', 'peaking', 'highshelf'])
    assert.ok(result.maxDbError <= 0.05, JSON.stringify(result))
  }
})

test('overlapping EQ boosts stay below full scale without muting the music', () => {
  const cases = results.filter(result => result.scenario == 'overlap')
  assert.equal(cases.length, 4)
  for (const result of cases) {
    assert.ok(result.peak < 0.91, JSON.stringify(result))
    assert.ok(result.peak > result.amplitude * 0.1, JSON.stringify(result))
  }
})

test('the output limiter is transparent below its threshold', () => {
  const cases = results.filter(result => result.scenario == 'limiter-unity')
  assert.equal(cases.length, 4)
  for (const result of cases) {
    const gain = result.settledPeak / result.amplitude
    assert.ok(gain > 10 ** (-0.1 / 20) && gain < 10 ** (0.1 / 20), JSON.stringify(result))
  }
})

test('the output limiter is transparent just under its threshold', () => {
  const cases = results.filter(result => result.scenario == 'limiter-near-threshold')
  assert.equal(cases.length, 4)
  for (const result of cases) {
    assert.equal(result.amplitude, 0.85)
    // Expected unity gain is fixed here, not derived from the production limiter settings.
    const gain = result.settledPeak / result.amplitude
    assert.ok(gain > 10 ** (-0.1 / 20) && gain < 10 ** (0.1 / 20), JSON.stringify(result))
  }
})

test('the output limiter holds a full-scale overload below the ceiling', () => {
  const cases = results.filter(result => result.scenario == 'limiter-ceiling')
  assert.equal(cases.length, 4)
  for (const result of cases) assert.ok(result.settledPeak <= 0.96, JSON.stringify(result))
})
