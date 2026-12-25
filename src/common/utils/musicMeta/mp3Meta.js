const NodeID3 = require('node-id3')
const { rewrite, tempPath } = require('./rewrite')
const fs = require('fs')
const download = require('./downloader')

// Decode a leading ID3v2 synchsafe size, including the optional v2.4 footer.
const tagLength = header => {
  if (header.length < 10 || header.toString('ascii', 0, 3) != 'ID3' || header[3] < 2 || header[3] > 4) return 0
  let size = 0
  for (const byte of header.subarray(6, 10)) {
    if (byte & 128) return 0
    size = size * 128 + byte
  }
  return size + 10 + (header[3] == 4 && (header[5] & 16) ? 10 : 0)
}

// Some sources deliver MP4 or WebM audio under an .mp3 name. A tag in front makes those files unreadable.
const isMP4OrWebM = async filePath => {
  const input = await fs.promises.open(filePath, 'r')
  try {
    const { bytesRead, buffer } = await input.read({ length: 8, position: 0 })
    return bytesRead == 8 && (buffer.toString('latin1', 4, 8) == 'ftyp' || buffer.readUInt32BE(0) == 0x1a45dfa3)
  } finally {
    await input.close()
  }
}

const handleWriteMeta = (meta, filePath) => {
  if (meta.lyrics) {
    meta.unsynchronisedLyrics = {
      language: 'zho',
      text: meta.lyrics,
    }
    delete meta.lyrics
  }
  const tags = NodeID3.create(meta)
  return rewrite(filePath, async output => {
    const input = await fs.promises.open(filePath, 'r')
    try {
      // Wait for each write before reusing the same buffer, even for very large tracks.
      const buffer = Buffer.allocUnsafe(256 * 1024)
      const { bytesRead } = await input.read(buffer, 0, 10, 0)
      let offset = tagLength(buffer.subarray(0, bytesRead))
      const { size } = await input.stat()
      if (offset > size) throw new Error('Incomplete MP3 metadata')
      await output.writeFile(tags)
      while (offset < size) {
        const { bytesRead } = await input.read(buffer, 0, Math.min(buffer.length, size - offset), offset)
        if (!bytesRead) throw new Error('Incomplete MP3 audio')
        await output.writeFile(buffer.subarray(0, bytesRead))
        offset += bytesRead
      }
    } finally {
      await input.close()
    }
  })
}

module.exports = async(filePath, meta, proxy) => {
  if (await isMP4OrWebM(filePath)) return
  if (!meta.APIC) return handleWriteMeta(meta, filePath)
  if (!/^http/.test(meta.APIC)) {
    delete meta.APIC
    return handleWriteMeta(meta, filePath)
  }
  const picPath = tempPath(filePath)
  let picUrl = meta.APIC
  if (picUrl.includes('music.126.net')) picUrl += `${picUrl.includes('?') ? '&' : '?'}param=500y500`
  return download(picUrl, picPath, proxy).then(async success => {
    if (success) {
      meta.APIC = picPath
      try {
        await handleWriteMeta(meta, filePath)
      } finally {
        await fs.promises.unlink(picPath)
      }
    } else {
      delete meta.APIC
      await handleWriteMeta(meta, filePath)
    }
  })
}
