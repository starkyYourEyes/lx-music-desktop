/**
 * Static stand-in for the full-window `backdrop-filter: saturate(180%) blur(22px)` on
 * `#container::before` (App.vue).
 *
 * That backdrop only ever blurs the theme background image, which does not change while the theme
 * stays the same. A live backdrop filter keeps window-sized compositor surfaces (backdrop copy, blur
 * intermediates and the filtered result, ~12 MB each at 1440×840 and 1.6× scale) and re-blurs
 * whenever anything above it repaints. Instead the image is blurred once into a small bitmap
 * (≤ BLURRED_MAX_SIDE px) that CSS stretches with the same position and size as the original;
 * a stretched, pre-blurred bitmap looks the same as blurring the full-size image.
 *
 * Root classes:
 * - `background-image-none`: the theme has no image, so there is nothing for the blur to show.
 * - `background-blur-baked`: `--background-image-blurred` is ready and replaces the backdrop filter.
 * Until the bitmap is ready (or if it cannot be produced) the live backdrop filter stays in place.
 */

const BLUR_RADIUS_CSS_PX = 22
const SATURATION = '180%'
export const BLURRED_MAX_SIDE = 240

let generation = 0
let objectUrl: string | null = null
// Image the current (or in-flight) bitmap belongs to; re-applying the same theme keeps it.
let currentImageUrl: string | null | undefined

export const parseCssUrl = (value: string | undefined | null): string | null => {
  const match = /^\s*url\(\s*(['"]?)(.+?)\1\s*\)\s*$/.exec(value ?? '')
  return match ? match[2] : null
}

export interface BlurredBackgroundEnvironment {
  root: { classList: { toggle: (name: string, force?: boolean) => unknown }, style: { setProperty: (name: string, value: string) => void, removeProperty: (name: string) => unknown } }
  loadImage: (url: string) => Promise<{ width: number, height: number, source: CanvasImageSource }>
  renderBlurred: (image: { width: number, height: number, source: CanvasImageSource }, size: { width: number, height: number }, radius: number) => Promise<Blob | null>
  createObjectURL: (blob: Blob) => string
  revokeObjectURL: (url: string) => void
  viewport: () => { width: number, height: number }
}

const browserEnvironment = (): BlurredBackgroundEnvironment => ({
  root: document.documentElement,
  loadImage: async url => {
    const image = new Image()
    image.decoding = 'async'
    image.src = url
    await image.decode()
    return { width: image.naturalWidth, height: image.naturalHeight, source: image }
  },
  renderBlurred: async(image, size, radius) => {
    const canvas = document.createElement('canvas')
    canvas.width = size.width
    canvas.height = size.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.filter = `saturate(${SATURATION}) blur(${radius}px)`
    // Canvas blur treats everything outside the bitmap as transparent; overdraw the edges like the
    // backdrop filter's edge handling instead of fading them out.
    const pad = Math.ceil(radius * 2)
    ctx.drawImage(image.source, -pad, -pad, size.width + pad * 2, size.height + pad * 2)
    return new Promise<Blob | null>(resolve => {
      // A cross-origin (tainted) image makes toBlob throw: keep the live backdrop then.
      try { canvas.toBlob(resolve, 'image/png') } catch { resolve(null) }
    })
  },
  createObjectURL: blob => URL.createObjectURL(blob),
  revokeObjectURL: url => { URL.revokeObjectURL(url) },
  viewport: () => ({ width: window.innerWidth, height: window.innerHeight }),
})

const releaseObjectUrl = (env: BlurredBackgroundEnvironment) => {
  if (objectUrl) env.revokeObjectURL(objectUrl)
  objectUrl = null
}

export const updateBlurredBackground = async(
  backgroundImage: string | undefined,
  env: BlurredBackgroundEnvironment = browserEnvironment(),
): Promise<void> => {
  const url = parseCssUrl(backgroundImage)
  if (url === currentImageUrl) return
  currentImageUrl = url
  const current = ++generation
  env.root.classList.toggle('background-image-none', url == null)
  env.root.classList.toggle('background-blur-baked', false)
  env.root.style.removeProperty('--background-image-blurred')
  releaseObjectUrl(env)
  if (url == null) return

  try {
    const image = await env.loadImage(url)
    if (current != generation || !image.width || !image.height) return
    const scale = Math.min(1, BLURRED_MAX_SIDE / Math.max(image.width, image.height))
    const size = {
      width: Math.max(1, Math.round(image.width * scale)),
      height: Math.max(1, Math.round(image.height * scale)),
    }
    // How much CSS will stretch the small bitmap: the theme default is `cover` over the window.
    const viewport = env.viewport()
    const stretch = Math.max(viewport.width / size.width, viewport.height / size.height, 1)
    const blob = await env.renderBlurred(image, size, Math.max(BLUR_RADIUS_CSS_PX / stretch, 0.5))
    if (current != generation || !blob) return
    objectUrl = env.createObjectURL(blob)
    env.root.style.setProperty('--background-image-blurred', `url("${objectUrl}")`)
    env.root.classList.toggle('background-blur-baked', true)
  } catch {
    // Keep the live backdrop filter as the fallback.
  }
}

/** Test hook: forget the current bitmap state. */
export const resetBlurredBackgroundState = () => {
  generation++
  objectUrl = null
  currentImageUrl = undefined
}

/** Follow every theme change, including theme previews that call window.setTheme directly. */
export const installBlurredBackground = () => {
  const setTheme = window.setTheme
  window.setTheme = colors => {
    setTheme(colors)
    void updateBlurredBackground(colors['--background-image'])
  }
  // index.html already applied the startup theme before this bundle loaded.
  void updateBlurredBackground(getComputedStyle(document.documentElement).getPropertyValue('--background-image'))
}
