const { inflateRawSync } = require('zlib')

const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50
const UNICODE_PATH_EXTRA = 0x7075
const FLAG_ENCRYPTED = 0x1
const FLAG_UTF8 = 0x800
const METHOD_STORED = 0
const METHOD_DEFLATE = 8
const EOCD_MIN_SIZE = 22
const MAX_COMMENT_SIZE = 0xffff

const createZipError = detail => Object.assign(new Error(`ZIP_INVALID: ${detail}`), {
  code: 'ZIP_INVALID',
  detail,
})

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

const crc32 = data => {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

let gbkDecoder
const decodeLegacyName = bytes => {
  // Archives made by Windows tools on Chinese systems store names in GBK without the UTF-8 flag.
  if (bytes.every(byte => byte < 0x80)) return bytes.toString('latin1')
  gbkDecoder ??= new TextDecoder('gbk', { fatal: true })
  try {
    return gbkDecoder.decode(bytes)
  } catch {
    throw createZipError('file name encoding')
  }
}

const readUnicodePathExtra = (extra, rawName) => {
  for (let offset = 0; offset + 4 <= extra.length;) {
    const id = extra.readUInt16LE(offset)
    const size = extra.readUInt16LE(offset + 2)
    const start = offset + 4
    if (start + size > extra.length) return null
    if (id == UNICODE_PATH_EXTRA && size >= 5 && extra[start] == 1 &&
      extra.readUInt32LE(start + 1) == crc32(rawName)) {
      return extra.subarray(start + 5, start + size).toString('utf8')
    }
    offset = start + size
  }
  return null
}

const findEndOfCentralDirectory = buffer => {
  const min = Math.max(0, buffer.length - EOCD_MIN_SIZE - MAX_COMMENT_SIZE)
  for (let offset = buffer.length - EOCD_MIN_SIZE; offset >= min; offset--) {
    if (buffer.readUInt32LE(offset) == EOCD_SIGNATURE) return offset
  }
  throw createZipError('end of central directory')
}

/**
 * Reads the file entries of a zip archive held in memory. Only stored and
 * deflated, unencrypted, non-ZIP64 archives are accepted; every entry's size
 * and CRC are checked after extraction.
 * @param {Buffer} buffer
 * @param {{ maxEntries: number, maxEntryBytes: number, maxTotalBytes: number }} limits
 * @returns {Array<{ path: string, data: Buffer }>}
 */
const readZipEntries = (buffer, limits) => {
  if (!Buffer.isBuffer(buffer) || buffer.length < EOCD_MIN_SIZE) throw createZipError('archive')

  const eocd = findEndOfCentralDirectory(buffer)
  const entryCount = buffer.readUInt16LE(eocd + 10)
  const directorySize = buffer.readUInt32LE(eocd + 12)
  const directoryOffset = buffer.readUInt32LE(eocd + 16)
  if (entryCount == 0xffff || directoryOffset == 0xffffffff) throw createZipError('zip64')
  if (entryCount > limits.maxEntries) throw createZipError('entry count')
  if (directoryOffset + directorySize > eocd) throw createZipError('central directory')

  const entries = []
  let totalBytes = 0
  let offset = directoryOffset
  for (let index = 0; index < entryCount; index++) {
    if (offset + 46 > eocd || buffer.readUInt32LE(offset) != CENTRAL_SIGNATURE) {
      throw createZipError('central directory entry')
    }
    const flags = buffer.readUInt16LE(offset + 8)
    const method = buffer.readUInt16LE(offset + 10)
    const crc = buffer.readUInt32LE(offset + 16)
    const compressedSize = buffer.readUInt32LE(offset + 20)
    const size = buffer.readUInt32LE(offset + 24)
    const nameLength = buffer.readUInt16LE(offset + 28)
    const extraLength = buffer.readUInt16LE(offset + 30)
    const commentLength = buffer.readUInt16LE(offset + 32)
    const localOffset = buffer.readUInt32LE(offset + 42)
    const nameStart = offset + 46
    const extraStart = nameStart + nameLength
    const next = extraStart + extraLength + commentLength
    if (next > eocd) throw createZipError('central directory entry')

    const rawName = buffer.subarray(nameStart, extraStart)
    const name = flags & FLAG_UTF8
      ? rawName.toString('utf8')
      : readUnicodePathExtra(buffer.subarray(extraStart, extraStart + extraLength), rawName) ??
        decodeLegacyName(rawName)
    offset = next

    if (name.endsWith('/')) continue
    if (flags & FLAG_ENCRYPTED) throw createZipError(`encrypted entry: ${name}`)
    if (method != METHOD_STORED && method != METHOD_DEFLATE) throw createZipError(`compression method: ${name}`)
    if (size > limits.maxEntryBytes) throw createZipError(`entry size: ${name}`)
    totalBytes += size
    if (totalBytes > limits.maxTotalBytes) throw createZipError('total size')

    if (localOffset + 30 > directoryOffset || buffer.readUInt32LE(localOffset) != LOCAL_SIGNATURE) {
      throw createZipError(`local header: ${name}`)
    }
    const dataStart = localOffset + 30 +
      buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28)
    if (dataStart + compressedSize > directoryOffset) throw createZipError(`entry data: ${name}`)
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize)

    let data
    if (method == METHOD_STORED) {
      data = compressed
    } else {
      try {
        data = inflateRawSync(compressed, { maxOutputLength: Math.max(size, 1) })
      } catch {
        throw createZipError(`entry data: ${name}`)
      }
    }
    if (data.length != size || crc32(data) != crc) throw createZipError(`entry checksum: ${name}`)
    entries.push({ path: name, data })
  }
  return entries
}

module.exports = {
  crc32,
  readZipEntries,
}
