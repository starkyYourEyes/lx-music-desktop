const assert = require('node:assert/strict')
const test = require('node:test')
const load = require('../../scripts/test-utils/load-ts-module')

const loadModule = () => {
  const module = load('src/renderer/utils/blurredBackground.ts')
  module.resetBlurredBackgroundState()
  return module
}

const createEnv = (options = {}) => {
  const classes = new Set()
  const props = new Map()
  const loads = []
  const renders = []
  const revoked = []
  let nextUrl = 0
  const env = {
    root: {
      classList: { toggle: (name, force) => { if (force) classes.add(name); else classes.delete(name) } },
      style: { setProperty: (name, value) => props.set(name, value), removeProperty: name => props.delete(name) },
    },
    loadImage: async url => {
      loads.push(url)
      if (options.loadImage) return options.loadImage(url)
      return { width: 2560, height: 1440, source: { url } }
    },
    renderBlurred: async(image, size, radius) => {
      renders.push({ image, size, radius })
      return options.blob === undefined ? { size: 1 } : options.blob
    },
    createObjectURL: () => `blob:${++nextUrl}`,
    revokeObjectURL: url => revoked.push(url),
    viewport: () => ({ width: 1440, height: 840 }),
  }
  return { env, classes, props, loads, renders, revoked }
}

test('a theme image is blurred once into a small bitmap that replaces the live backdrop', async() => {
  const { updateBlurredBackground, BLURRED_MAX_SIDE } = loadModule()
  const { env, classes, props, renders } = createEnv()
  await updateBlurredBackground('url(./theme_images/china_ink.jpg)', env)
  assert.equal(renders.length, 1)
  assert.deepEqual(renders[0].size, { width: BLURRED_MAX_SIDE, height: 135 })
  // 22 CSS px of blur, scaled down by how much `cover` stretches the bitmap over the window.
  assert.ok(Math.abs(renders[0].radius - 22 / Math.max(1440 / 240, 840 / 135)) < 0.01, String(renders[0].radius))
  assert.equal(props.get('--background-image-blurred'), 'url("blob:1")')
  assert.deepEqual([...classes], ['background-blur-baked'])
})

test('themes without an image drop the backdrop; re-applying the same image does no work', async() => {
  const { updateBlurredBackground } = loadModule()
  const { env, classes, loads, revoked } = createEnv()
  await updateBlurredBackground('url("file:///themes/a.png")', env)
  await updateBlurredBackground('url("file:///themes/a.png")', env)
  assert.deepEqual(loads, ['file:///themes/a.png'])
  await updateBlurredBackground('none', env)
  assert.deepEqual([...classes], ['background-image-none'])
  assert.deepEqual(revoked, ['blob:1'], 'the old bitmap is released')
})

test('a failed or stale render keeps the live backdrop as the fallback', async() => {
  const { updateBlurredBackground } = loadModule()
  const tainted = createEnv({ blob: null })
  await updateBlurredBackground('url(a.jpg)', tainted.env)
  assert.deepEqual([...tainted.classes], [])
  assert.equal(tainted.props.has('--background-image-blurred'), false)

  const { updateBlurredBackground: update } = loadModule()
  let release
  const slow = createEnv({ loadImage: url => url == 'old.jpg'
    ? new Promise(resolve => { release = () => resolve({ width: 100, height: 100, source: {} }) })
    : { width: 100, height: 100, source: {} } })
  const first = update('url(old.jpg)', slow.env)
  await update('url(new.jpg)', slow.env)
  release()
  await first
  assert.equal(slow.renders.length, 1, 'the superseded image is never rendered')
  assert.equal(slow.props.get('--background-image-blurred'), 'url("blob:1")')
})
