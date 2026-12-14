// One-off analysis of the bundled reverb impulse responses.
// Usage: node scripts/analyze-reverb-irs.js
// Prints duration, channels, RT60 (Schroeder backward integration, T20 extrapolated)
// and the share of energy in the first 50 ms for each PCM WAV file.
const fs = require('node:fs')
const path = require('node:path')

const dir = path.join(__dirname, '../src/renderer/assets/medias/filters')

const parseWav = buf => {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not a WAV file')
  let pos = 12
  let fmt = null
  let data = null
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4)
    const size = buf.readUInt32LE(pos + 4)
    const start = pos + 8
    if (id === 'fmt ') {
      fmt = { format: buf.readUInt16LE(start), channels: buf.readUInt16LE(start + 2), rate: buf.readUInt32LE(start + 4), bits: buf.readUInt16LE(start + 14) }
      if (fmt.format === 0xFFFE) fmt.format = buf.readUInt16LE(start + 24)
    } else if (id === 'data') {
      data = buf.subarray(start, Math.min(start + size, buf.length))
    }
    pos = start + size + (size & 1)
  }
  if (!fmt || !data) throw new Error('missing fmt/data chunk')
  const bytes = fmt.bits / 8
  const frames = Math.floor(data.length / (bytes * fmt.channels))
  const samples = new Float64Array(frames * fmt.channels)
  for (let i = 0; i < samples.length; i++) {
    const o = i * bytes
    if (fmt.format === 3) samples[i] = fmt.bits === 32 ? data.readFloatLE(o) : data.readDoubleLE(o)
    else if (fmt.bits === 16) samples[i] = data.readInt16LE(o) / 32768
    else if (fmt.bits === 24) samples[i] = data.readIntLE(o, 3) / 8388608
    else if (fmt.bits === 32) samples[i] = data.readInt32LE(o) / 2147483648
    else if (fmt.bits === 8) samples[i] = (data[o] - 128) / 128
    else throw new Error(`unsupported bit depth ${fmt.bits}`)
  }
  return { ...fmt, frames, samples }
}

// Energy (summed over channels) per frame.
const energyOf = wav => {
  const e = new Float64Array(wav.frames)
  for (let i = 0; i < wav.frames; i++) {
    let s = 0
    for (let c = 0; c < wav.channels; c++) s += wav.samples[i * wav.channels + c] ** 2
    e[i] = s
  }
  return e
}

const rt60Of = (e, rate) => {
  const edc = new Float64Array(e.length)
  let acc = 0
  for (let i = e.length - 1; i >= 0; i--) {
    acc += e[i]
    edc[i] = acc
  }
  const total = edc[0]
  if (!(total > 0)) return NaN
  const db = i => 10 * Math.log10(Math.max(edc[i] / total, 1e-12))
  let i5 = -1
  let i25 = -1
  for (let i = 0; i < e.length; i++) {
    const v = db(i)
    if (i5 < 0 && v <= -5) i5 = i
    if (v <= -25) {
      i25 = i
      break
    }
  }
  if (i5 < 0 || i25 < 0 || i25 <= i5) return NaN
  // T20: time between -5 and -25 dB, extrapolated (x3) to -60 dB.
  return (i25 - i5) / rate * 3
}

const rows = fs.readdirSync(dir).filter(f => f.endsWith('.wav')).sort().map(file => {
  const wav = parseWav(fs.readFileSync(path.join(dir, file)))
  const e = energyOf(wav)
  const total = e.reduce((a, b) => a + b, 0)
  const early = e.subarray(0, Math.round(wav.rate * 0.05)).reduce((a, b) => a + b, 0)
  return {
    file,
    duration: +(wav.frames / wav.rate).toFixed(2),
    channels: wav.channels,
    rate: wav.rate,
    rt60: +rt60Of(e, wav.rate).toFixed(2),
    early50ms: +(early / total).toFixed(3),
  }
})
console.table(rows)
