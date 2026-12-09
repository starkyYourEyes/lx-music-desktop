/**
 * Lightweight album-cover accent extraction for the play detail page.
 *
 * The cover is drawn once into a tiny off-screen canvas (SAMPLE_SIZE²), so the
 * cost per track is a single small draw + pixel scan. Results are cached by URL
 * so revisiting a track never re-samples it.
 */

export interface CoverPalette {
  /** Base accent, used for glows and the progress ring: "r, g, b" */
  accent: string
  /** Accent tuned for readable text on light backgrounds: "r, g, b" */
  textLight: string
  /** Accent tuned for readable text on dark backgrounds: "r, g, b" */
  textDark: string
}

const SAMPLE_SIZE = 32
const CACHE_LIMIT = 60
const cache = new Map<string, CoverPalette | null>()
let canvas: HTMLCanvasElement | null = null

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

const rgbToHsl = (r: number, g: number, b: number): [number, number, number] => {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max == min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h
  if (max == r) h = (g - b) / d + (g < b ? 6 : 0)
  else if (max == g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  return [h / 6, s, l]
}

const hslToRgb = (h: number, s: number, l: number): [number, number, number] => {
  if (s == 0) {
    const v = Math.round(l * 255)
    return [v, v, v]
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    if (t < 0) t += 1
    if (t > 1) t -= 1
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  ]
}

const toRgbString = ([r, g, b]: [number, number, number]) => `${r}, ${g}, ${b}`

/**
 * Pick a representative, reasonably vivid colour from RGBA pixel data.
 * Pixels are bucketed by hue; each bucket is weighted by saturation so a large
 * grey area does not win over a smaller but characteristic colour.
 */
export const pickAccentFromPixels = (data: Uint8ClampedArray | number[]): [number, number, number] | null => {
  const BUCKETS = 24
  const weight = new Float64Array(BUCKETS)
  const sumR = new Float64Array(BUCKETS)
  const sumG = new Float64Array(BUCKETS)
  const sumB = new Float64Array(BUCKETS)
  let greyR = 0
  let greyG = 0
  let greyB = 0
  let greyCount = 0

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 125) continue
    const r = data[i]
    const g = data[i + 1]
    const b = data[i + 2]
    const [h, s, l] = rgbToHsl(r, g, b)
    if (s < 0.18 || l < 0.08 || l > 0.94) {
      greyR += r
      greyG += g
      greyB += b
      greyCount++
      continue
    }
    const bucket = Math.min(BUCKETS - 1, Math.floor(h * BUCKETS))
    // favour saturated mid-tones
    const w = s * (1 - Math.abs(l - 0.5) * 1.2)
    weight[bucket] += w
    sumR[bucket] += r * w
    sumG[bucket] += g * w
    sumB[bucket] += b * w
  }

  let best = -1
  let bestWeight = 0
  for (let i = 0; i < BUCKETS; i++) {
    // smooth with neighbours so adjacent hues reinforce each other
    const w = weight[i] + (weight[(i + 1) % BUCKETS] + weight[(i + BUCKETS - 1) % BUCKETS]) * 0.5
    if (w > bestWeight) {
      bestWeight = w
      best = i
    }
  }

  if (best > -1 && weight[best] > 0) {
    return [
      Math.round(sumR[best] / weight[best]),
      Math.round(sumG[best] / weight[best]),
      Math.round(sumB[best] / weight[best]),
    ]
  }
  if (greyCount) return [Math.round(greyR / greyCount), Math.round(greyG / greyCount), Math.round(greyB / greyCount)]
  return null
}

/** Derive glow + light/dark readable text variants from a raw accent colour. */
export const buildPalette = ([r, g, b]: [number, number, number]): CoverPalette => {
  const [h, s, l] = rgbToHsl(r, g, b)
  // near-grey covers keep a hint of their tint but never become neon
  const sat = s < 0.12 ? s : clamp(s, 0.38, 0.82)
  return {
    accent: toRgbString(hslToRgb(h, sat, clamp(l, 0.45, 0.62))),
    textLight: toRgbString(hslToRgb(h, Math.min(sat, 0.7), clamp(l, 0.28, 0.36))),
    textDark: toRgbString(hslToRgb(h, Math.min(sat, 0.75), clamp(l, 0.7, 0.8))),
  }
}

const remember = (url: string, palette: CoverPalette | null) => {
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!)
  cache.set(url, palette)
  return palette
}

const loadImage = async(url: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.decoding = 'async'
  img.onload = () => { resolve(img) }
  img.onerror = reject
  img.src = url
})

export const getCoverPalette = async(url: string | null | undefined): Promise<CoverPalette | null> => {
  if (!url) return null
  if (cache.has(url)) return cache.get(url)!

  try {
    const img = await loadImage(url)
    canvas ??= document.createElement('canvas')
    canvas.width = SAMPLE_SIZE
    canvas.height = SAMPLE_SIZE
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return remember(url, null)
    ctx.clearRect(0, 0, SAMPLE_SIZE, SAMPLE_SIZE)
    ctx.drawImage(img, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE)
    const color = pickAccentFromPixels(ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data)
    return remember(url, color ? buildPalette(color) : null)
  } catch {
    // tainted canvas / failed load: fall back to theme colours (not cached, so a
    // transient network error does not stick for the whole session)
    return null
  }
}
