// Display metadata only. A header is not proof of the provider's promised tier.
export interface AudioHeader {
  codec: 'FLAC' | 'WAV' | 'MP3' | 'M4A' | 'AAC' | 'Opus' | 'Vorbis'
  sampleRate?: number
  channels?: number
  bitDepth?: number
  bitrate?: number
}

export const HEADER_BYTES = 4096
const mpeg1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
const mpeg2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]

const layer3 = (data: Uint8Array, start: number) => {
  const version = (data[start + 1] >> 3) & 3
  if (data[start] != 255 || (data[start + 1] & 0xe6) != 0xe2 || version == 1) return null
  const bitrate = (version == 3 ? mpeg1 : mpeg2)[data[start + 2] >> 4]
  const rate = [44100, 48000, 32000][(data[start + 2] >> 2) & 3]
  if (!bitrate || !rate) return null
  const sampleRate = rate / (version == 3 ? 1 : version == 2 ? 2 : 4)
  const channels = data[start + 3] >> 6 == 3 ? 1 : 2
  const frameLength = Math.floor((version == 3 ? 144000 : 72000) * bitrate / sampleRate) + ((data[start + 2] >> 1) & 1)
  return { bitrate, sampleRate, channels, frameLength, version }
}

const aacRates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350]
const adtsFrameLength = (bytes: Uint8Array, pos: number) =>
  ((bytes[pos + 3] & 3) << 11) | (bytes[pos + 4] << 3) | (bytes[pos + 5] >> 5)

// undefined means that a subsequent contiguous chunk could finish the header.
const inspect = (bytes: Uint8Array): AudioHeader | null | undefined => {
  if (bytes.length < 10) return
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const magic = data.getUint32(0)
  if (magic == 0x664c6143) { // fLaC, followed by the mandatory 34-byte STREAMINFO block
    if ((data.getUint32(4) & 0x7fffffff) != 34) return null
    if (bytes.length < 42) return
    const packed = data.getUint32(18)
    const sampleRate = packed >>> 12
    const channels = ((packed >> 9) & 7) + 1
    const bitDepth = ((packed >> 4) & 31) + 1
    if (!sampleRate || sampleRate > 655350 || bitDepth < 4 || data.getUint16(8) < 16 || data.getUint16(10) < data.getUint16(8)) return null
    return { codec: 'FLAC', sampleRate, channels, bitDepth }
  }
  if (magic == 0x52494646) { // RIFF/WAVE
    if (bytes.length < 12) return
    if (data.getUint32(8) != 0x57415645) return null
    for (let pos = 12; pos + 8 <= bytes.length;) {
      const size = data.getUint32(pos + 4, true)
      if (data.getUint32(pos) == 0x666d7420) { // fmt
        if (size < 16) return null
        if (pos + 24 > bytes.length) return
        let format = data.getUint16(pos + 8, true)
        const channels = data.getUint16(pos + 10, true)
        const sampleRate = data.getUint32(pos + 12, true)
        const width = data.getUint16(pos + 22, true)
        let bitDepth = width
        if (format == 0xfffe) { // WAVE_FORMAT_EXTENSIBLE: valid bits and the PCM/float subformat GUID
          if (size < 40) return null
          if (pos + 48 > bytes.length) return
          if (data.getUint16(pos + 24, true) < 22 || data.getUint32(pos + 36) != 0x00001000 ||
            data.getUint32(pos + 40) != 0x800000aa || data.getUint32(pos + 44) != 0x00389b71) return null
          format = data.getUint32(pos + 32, true)
          bitDepth = data.getUint16(pos + 26, true) || width
        }
        if ((format != 1 && format != 3) || !channels || channels > 32 || !sampleRate || sampleRate > 768000 ||
          ![8, 16, 24, 32, 64].includes(width) || bitDepth > width || data.getUint16(pos + 20, true) != channels * width / 8) return null
        return { codec: 'WAV', sampleRate, channels, bitDepth }
      }
      pos += 8 + size + size % 2
      if (pos >= HEADER_BYTES) return null
    }
    return
  }
  if (magic == 0x4f676753) { // OggS: the first packet identifies the codec.
    if (bytes.length < 28) return
    if (bytes[4] != 0 || bytes[5] != 2 || !bytes[26]) return null
    const pos = 27 + bytes[26]
    if (bytes.length < pos + 8) return
    if (data.getUint32(pos) == 0x4f707573 && data.getUint32(pos + 4) == 0x48656164) { // OpusHead
      if (bytes[27] < 19) return null
      if (bytes.length < pos + 19) return
      const channels = bytes[pos + 9]
      if (!channels || bytes[pos + 8] > 15 || (bytes[pos + 18] == 0 && channels > 2)) return null
      return { codec: 'Opus', sampleRate: 48000, channels }
    }
    // Vorbis identification packet starts with 0x01 and "vorbis".
    if (data.getUint32(pos) != 0x01766f72 || data.getUint32(pos + 3) != 0x72626973 || bytes[27] < 30) return null
    if (bytes.length < pos + 30) return
    const channels = bytes[pos + 11]
    const sampleRate = data.getUint32(pos + 12, true)
    if (data.getUint32(pos + 7) || !channels || !sampleRate || sampleRate > 768000 || !(bytes[pos + 29] & 1)) return null
    return { codec: 'Vorbis', sampleRate, channels }
  }
  if (data.getUint32(4) == 0x66747970) { // ftyp: a generic MP4 brand does not prove audio.
    if (magic < 16 || magic > HEADER_BYTES || magic % 4) return null
    if (bytes.length < magic) return
    return data.getUint32(8) == 0x4d344120 ? { codec: 'M4A' } : null
  }
  if (bytes[0] == 255 && (bytes[1] & 0xf6) == 0xf0) { // Two matching AAC ADTS frames.
    const sampleRate = aacRates[(bytes[2] >> 2) & 15]
    const layout = ((bytes[2] & 1) << 2) | (bytes[3] >> 6)
    const next = adtsFrameLength(bytes, 0)
    if (!sampleRate || !layout || next <= (bytes[1] & 1 ? 7 : 9) || next + 7 > HEADER_BYTES) return null
    if (bytes.length < next + 7) return
    if (data.getUint16(next) != data.getUint16(0) || bytes[next + 2] != bytes[2] ||
      (bytes[next + 3] >> 6) != (bytes[3] >> 6) || adtsFrameLength(bytes, next) <= 7) return null
    return { codec: 'AAC', sampleRate, channels: layout == 7 ? 8 : layout }
  }
  const first = layer3(bytes, 0)
  if (!first) return null
  const { sampleRate, channels, frameLength, version, bitrate } = first
  if (bytes.length < frameLength + 4) return
  const second = layer3(bytes, frameLength)
  if (!second || second.sampleRate != sampleRate || second.channels != channels) return null
  const sideInfo = version == 3 ? (channels == 1 ? 17 : 32) : (channels == 1 ? 9 : 17)
  const xing = 4 + sideInfo
  const variable = second.bitrate != bitrate || data.getUint32(xing) == 0x58696e67 ||
    (!(bytes[1] & 1) && data.getUint32(xing + 2) == 0x58696e67) || (frameLength >= 40 && data.getUint32(36) == 0x56425249)
  return { codec: 'MP3', sampleRate, channels, ...(!variable && { bitrate }) }
}

/** Accept absolute byte offsets. Never join data across a gap or retain a view of a network buffer. */
export class AudioHeaderProbe {
  private prefix?: Uint8Array
  private used = 0
  private skippedTag = false
  nextOffset = 0
  finished = false
  result: AudioHeader | null = null

  private finish(result: AudioHeader | null) {
    this.result = result
    this.finished = true
    this.prefix = undefined
  }

  push(offset: number, chunk: Uint8Array) {
    if (this.finished || offset > this.nextOffset || offset + chunk.length <= this.nextOffset) return
    let bytes = chunk.subarray(this.nextOffset - offset)
    if (this.prefix) {
      const take = Math.min(HEADER_BYTES - this.used, bytes.length)
      this.prefix.set(bytes.subarray(0, take), this.used)
      this.used += take
      bytes = this.prefix.subarray(0, this.used)
    }
    if (!this.skippedTag && bytes.length >= 10 && bytes[0] == 73 && bytes[1] == 68 && bytes[2] == 51) {
      const size = (bytes[6] << 21) | (bytes[7] << 14) | (bytes[8] << 7) | bytes[9]
      if (bytes[3] < 2 || bytes[3] > 4 || (bytes[6] | bytes[7] | bytes[8] | bytes[9]) >= 128 || size > 16 * 1024 * 1024) {
        this.finish(null)
        return
      }
      this.nextOffset = 10 + size + (bytes[3] == 4 && (bytes[5] & 16) ? 10 : 0)
      this.skippedTag = true
      this.used = 0
      if (this.nextOffset >= offset + chunk.length) {
        this.prefix = undefined
        return
      }
      bytes = chunk.subarray(this.nextOffset - offset)
    }
    const result = inspect(bytes.subarray(0, HEADER_BYTES))
    if (result !== undefined || bytes.length >= HEADER_BYTES) {
      this.finish(result ?? null)
      return
    }
    if (!this.used) {
      this.prefix ??= new Uint8Array(HEADER_BYTES)
      this.prefix.set(bytes)
      this.used = bytes.length
    }
    this.nextOffset = offset + chunk.length
  }
}
