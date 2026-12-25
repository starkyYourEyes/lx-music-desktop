const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const less = require('less')
const postcss = require('postcss')

const themes = require('../src/common/theme/index.json')

const rendererRoot = path.resolve(__dirname, '../src/renderer')
const stylePath = path.join(rendererRoot, 'assets/styles/index.less')

const readTokens = async() => {
  const { css } = await less.render(fs.readFileSync(stylePath, 'utf8'), { filename: stylePath })
  const light = {}
  const dark = {}
  postcss.parse(css).walkRules(rule => {
    const target = rule.selector == ':root' ? light : rule.selector == 'html.theme-dark' ? dark : null
    if (target) rule.walkDecls(/^--/, declaration => { target[declaration.prop] = declaration.value.trim() })
  })
  return { light, dark }
}

const mixPattern = /^color-mix\(in srgb, *(.+) ([\d.]+)%, *([^,]+)\)$/
const splitMix = value => {
  const match = mixPattern.exec(value)
  assert.ok(match, `unsupported colour: ${value}`)
  return { first: match[1], share: Number(match[2]) / 100, second: match[3] }
}

const linear = value => {
  const channel = value / 255
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
}
const gamma = value => 255 * (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055)
const toOklab = color => {
  const [r, g, b] = color.map(linear)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}
const fromOklab = ([lightness, a, b]) => {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map(value => gamma(Math.min(Math.max(value, 0), 1)))
}

// Resolves var(), color-mix(in srgb), a colour with a limited lightness and plain colours to [r, g, b, alpha].
const resolveColor = (value, scope) => {
  const variable = /^var\((--[\w-]+)\)$/.exec(value)
  if (variable) {
    assert.ok(scope[variable[1]], `undefined variable ${variable[1]}`)
    return resolveColor(scope[variable[1]], scope)
  }
  if (value == 'transparent') return [0, 0, 0, 0]
  if (/^#[\da-f]{3}$/i.test(value)) return [...value.slice(1)].map(digit => parseInt(digit + digit, 16)).concat(1)
  if (/^#[\da-f]{6}$/i.test(value)) return [1, 3, 5].map(index => parseInt(value.slice(index, index + 2), 16)).concat(1)
  if (/^rgba?\(/.test(value)) {
    const [r, g, b, a = 1] = value.match(/[\d.]+/g).map(Number)
    return [r, g, b, a]
  }
  const limited = /^oklch\(from (.+) min\(l, ([\d.]+)\) c h\)$/.exec(value)
  if (limited) {
    const color = resolveColor(limited[1], scope)
    const [lightness, a, b] = toOklab(color.slice(0, 3))
    return [...fromOklab([Math.min(lightness, Number(limited[2])), a, b]), color[3]]
  }
  const { first, share, second } = splitMix(value)
  const a = resolveColor(first, scope)
  const b = resolveColor(second, scope)
  const alpha = a[3] * share + b[3] * (1 - share)
  if (!alpha) return [0, 0, 0, 0]
  return [0, 1, 2].map(index => (a[index] * a[3] * share + b[index] * b[3] * (1 - share)) / alpha).concat(alpha)
}
const over = (top, bottom) => [0, 1, 2].map(index => top[index] * top[3] + bottom[index] * (1 - top[3])).concat(1)
const luminance = color => 0.2126 * linear(color[0]) + 0.7152 * linear(color[1]) + 0.0722 * linear(color[2])
const contrast = (a, b) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (high + 0.05) / (low + 0.05)
}

const scopeOf = (theme, tokens) => ({
  ...tokens.light,
  ...theme.config.themeColors,
  ...theme.config.extInfo,
  ...(theme.isDark ? tokens.dark : {}),
})

test('text, accents and their labels are readable in every built-in theme', async() => {
  const tokens = await readTokens()
  assert.equal(themes.length, 15)
  for (const theme of themes) {
    const scope = scopeOf(theme, tokens)
    const color = name => resolveColor(`var(${name})`, scope)
    const paper = color('--color-content-background')
    const surfaces = [paper, over(color('--color-surface-background'), paper), over(color('--color-raised-background'), paper), over(color('--color-fill-strong'), paper)]
    for (const surface of surfaces) {
      assert.ok(contrast(color('--color-font'), surface) >= 7, `${theme.id}: main text ${contrast(color('--color-font'), surface).toFixed(2)}`)
      assert.ok(contrast(color('--color-font-label'), surface) >= 5, `${theme.id}: secondary text ${contrast(color('--color-font-label'), surface).toFixed(2)}`)
    }
    assert.ok(contrast(color('--color-button-font'), over(color('--color-button-background-active'), paper)) >= 4.5, `${theme.id}: button text`)
    // The title of the playing song, on the fill of its row
    const accentText = contrast(color('--color-accent-font'), over(color('--color-fill'), paper))
    assert.ok(accentText >= 4.5, `${theme.id}: accent text ${accentText.toFixed(2)}`)
    // The accent must stand out from the page: it draws the progress line and the play button.
    assert.ok(contrast(color('--color-accent'), paper) >= 1.9, `${theme.id}: accent ${contrast(color('--color-accent'), paper).toFixed(2)}`)
  }
})

test('labels on accent buttons turn dark or light by the lightness of the accent', async() => {
  const tokens = await readTokens()
  const rule = /^oklch\(from var\(--color-accent\) clamp\(([\d.]+), \(([\d.]+) - l\) \* 1000, 1\) 0 0\)$/.exec(tokens.light['--color-on-accent'])
  assert.ok(rule, tokens.light['--color-on-accent'])
  const threshold = Number(rule[2])
  for (const theme of themes) {
    const accent = resolveColor('var(--color-accent)', scopeOf(theme, tokens))
    const label = toOklab(accent)[0] > threshold ? [22, 22, 22] : [255, 255, 255]
    assert.ok(contrast(label, accent) >= 4, `${theme.id}: ${contrast(label, accent).toFixed(2)}`)
  }
})

test('dark themes replace every surface that is mixed for light ones', async() => {
  const { light, dark } = await readTokens()
  for (const name of ['--color-raised-background', '--color-surface-background', '--color-surface-background-hover', '--color-accent', '--color-accent-font', '--shadow-surface', '--shadow-soft', '--shadow-pop']) {
    assert.ok(light[name], `light ${name}`)
    assert.ok(dark[name], `dark ${name}`)
    assert.notEqual(light[name], dark[name])
  }
})

const listSources = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
  const file = path.join(directory, entry.name)
  if (entry.isDirectory()) return listSources(file)
  return /\.(vue|less)$/.test(entry.name) ? [file] : []
})
const withoutComments = source => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

test('no component keeps a live blur of what is behind it', () => {
  for (const file of listSources(rendererRoot)) {
    // App.vue blurs the wallpaper live only until its small pre-blurred copy is ready.
    if (path.basename(file) == 'App.vue') continue
    assert.ok(!/backdrop-filter:\s*(?!none)/.test(withoutComments(fs.readFileSync(file, 'utf8'))), path.relative(rendererRoot, file))
  }
})
