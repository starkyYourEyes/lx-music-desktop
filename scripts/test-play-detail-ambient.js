const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')
const read = relativePath => fs.readFileSync(path.join(root, relativePath), 'utf8')

// ---- cover colour extraction (pure functions) ----
const loadCoverColor = () => {
  const source = read('src/renderer/utils/coverColor.ts')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  })
  const module = { exports: {} }
  // eslint-disable-next-line no-new-func
  new Function('module', 'exports', outputText)(module, module.exports)
  return module.exports
}
const { pickAccentFromPixels, buildPalette } = loadCoverColor()

const pixels = (...colors) => colors.flatMap(([color, count]) => Array.from({ length: count }, () => [...color, 255]).flat())
const parse = str => str.split(',').map(Number)
const lightness = ([r, g, b]) => (Math.max(r, g, b) + Math.min(r, g, b)) / 2 / 255

// a smaller saturated magenta area should beat a large grey background
const accent = pickAccentFromPixels(pixels([[128, 128, 128], 700], [[230, 40, 170], 300]))
assert(accent, 'Accent should be extracted')
assert(accent[0] > 180 && accent[1] < 90 && accent[2] > 120, `Accent should follow the saturated cover colour, got ${accent}`)

// fully grey covers fall back to an average instead of failing
const grey = pickAccentFromPixels(pixels([[90, 90, 90], 100]))
assert.deepStrictEqual(grey, [90, 90, 90], 'Grey covers should fall back to the average grey')

// transparent pixels are ignored
assert.strictEqual(pickAccentFromPixels([10, 200, 10, 0]), null, 'Transparent pixels should be ignored')

for (const raw of [[230, 40, 170], [20, 30, 120], [250, 240, 200], [90, 90, 90]]) {
  const palette = buildPalette(raw)
  const textLight = lightness(parse(palette.textLight))
  const textDark = lightness(parse(palette.textDark))
  assert(textLight <= 0.37, `Light-theme text accent must stay dark enough to read (${raw} -> ${palette.textLight})`)
  assert(textDark >= 0.69, `Dark-theme text accent must stay light enough to read (${raw} -> ${palette.textDark})`)
}

// ---- theme flag ----
const storeUtils = read('src/renderer/store/utils.ts')
assert.match(storeUtils, /classList\.toggle\('theme-dark', isDark\)/, 'Theme application should mark the root element with theme-dark')
assert.match(storeUtils, /setThemeDarkFlag\(!!theme\.isDark\)/, 'applyTheme should update the theme-dark flag')

// ---- play detail page ----
const playDetail = read('src/renderer/components/layout/PlayDetail/index.vue')
const lyricPlayer = read('src/renderer/components/layout/PlayDetail/LyricPlayer.vue')
const turntable = read('src/renderer/components/layout/PlayDetail/Turntable.vue')

assert.match(playDetail, /:global\(\.theme-dark\) &/, 'Play detail should define dark-theme text tokens')
assert.match(playDetail, /--pd-lrc-active: var\(--pd-accent-text-light\)/, 'Light theme should use the dark-enough cover text accent')
assert.match(playDetail, /--pd-lrc-active: var\(--pd-accent-text-dark\)/, 'Dark theme should use the light-enough cover text accent')
assert.match(playDetail, /appSetting\['performance\.simplifyVisuals'\] \|\| !musicInfo\.pic/, 'Cover sampling should be skipped in simplified visuals mode')
assert.match(playDetail, /div\(v-if="!appSetting\['performance\.simplifyVisuals'\]" :class="\$style\.ambient"/, 'Ambient layer should be removed in simplified visuals mode')

const ambientRule = playDetail.match(/\n\.ambient \{([\s\S]*?)\n\}/)
assert(ambientRule, 'Ambient layer rule should exist')
assert.doesNotMatch(ambientRule[1], /filter|animation|backdrop/, 'Ambient layer must stay static and avoid blur filters')

assert.doesNotMatch(lyricPlayer, /color: var\(--color-primary-dark-200\);/, 'Lyrics should not hard-code the primary colour')
assert.match(lyricPlayer, /var\(--pd-lrc-active, var\(--color-primary-dark-200\)\)/, 'Active lyric colour should come from the play detail token')
assert.match(lyricPlayer, /var\(--pd-lrc-color, var\(--color-450\)\)/, 'Inactive lyric colour should come from the play detail token')

const ringValueRule = turntable.match(/\n\.ringValue \{([\s\S]*?)\n\}/)
assert(ringValueRule, 'Progress ring rule should exist')
assert.doesNotMatch(ringValueRule[1], /transition|animation/, 'Progress ring should not animate every frame')

// ---- CPU cost guards ----
// Forcing use-gl=desktop makes the Electron 37 GPU process exit during init, so
// all compositing falls back to the CPU (~3x CPU for the spinning record).
const mainApp = read('src/main/app.ts')
assert.doesNotMatch(
  mainApp,
  /if \(process\.platform == 'linux'\) app\.commandLine\.appendSwitch\('use-gl', 'desktop'\)/,
  'Linux must not force the desktop GL backend unconditionally',
)
assert.match(mainApp, /cmdParams\.ugd\) app\.commandLine\.appendSwitch\('use-gl', 'desktop'\)/, 'Desktop GL should stay available as an opt-in flag')

const recordRule = turntable.match(/\n\.record \{([\s\S]*?)\n\}/)
assert(recordRule, 'Record rule should exist')
assert.match(recordRule[1], /animation: recordSpin 18s steps\(540\) infinite;/, 'Record spin should be stepped (~30fps) to halve compositor frames')

console.log('play detail ambient tests passed')
