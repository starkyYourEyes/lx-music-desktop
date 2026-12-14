// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
const sBox = [
  0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
  0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
  0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
  0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
  0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
  0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
  0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
  0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
  0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
  0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
  0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
  0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
  0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
  0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
  0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
  0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16,
]
const roundConstants = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36]

// 每列按大端序存成一个 32 位字。T 表合并 SubBytes 和 MixColumns，
// 第一行的贡献是 [2s, s, s, 3s]，其余三行依次循环右移一个字节。
const roundTables = Array.from({ length: 4 }, () => new Int32Array(256))
for (let i = 0; i < 256; i++) {
  const s = sBox[i]
  const twice = (s << 1) ^ (s & 0x80 ? 0x11b : 0)
  const word = (twice << 24) | (s << 16) | (s << 8) | (twice ^ s)
  roundTables[0][i] = word
  roundTables[1][i] = (word >>> 8) | (word << 24)
  roundTables[2][i] = (word >>> 16) | (word << 16)
  roundTables[3][i] = (word >>> 24) | (word << 8)
}

const readWord = (bytes: readonly number[], offset: number): number =>
  (bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]

const writeWord = (bytes: number[], offset: number, word: number) => {
  bytes[offset] = word >>> 24
  bytes[offset + 1] = (word >>> 16) & 255
  bytes[offset + 2] = (word >>> 8) & 255
  bytes[offset + 3] = word & 255
}

const expandKey = (key: readonly number[]): Int32Array => {
  const keys = new Int32Array(44)
  for (let i = 0; i < 4; i++) keys[i] = readWord(key, i * 4)
  for (let round = 0; round < 10; round++) {
    const i = (round + 1) * 4
    // 上一轮的末字循环左移一个字节，查 S 盒，再与轮常量和上一轮首字异或。
    const last = keys[i - 1]
    const sub = (sBox[(last >>> 16) & 255] << 24) | (sBox[(last >>> 8) & 255] << 16) |
      (sBox[last & 255] << 8) | sBox[last >>> 24]
    keys[i] = keys[i - 4] ^ sub ^ (roundConstants[round] << 24)
    keys[i + 1] = keys[i - 3] ^ keys[i]
    keys[i + 2] = keys[i - 2] ^ keys[i + 1]
    keys[i + 3] = keys[i - 1] ^ keys[i + 2]
  }
  return keys
}

// 末轮不做 MixColumns，只按 ShiftRows 的顺序从四列分别取一个字节查 S 盒。
const finalColumn = (a: number, b: number, c: number, d: number): number =>
  (sBox[a >>> 24] << 24) | (sBox[(b >>> 16) & 255] << 16) | (sBox[(c >>> 8) & 255] << 8) | sBox[d & 255]

const encrypt = (data: readonly number[], key: readonly number[], iv?: readonly number[]): number[] => {
  if (key?.length != 16) throw new Error('AES key must be 16 bytes')
  const keys = expandKey(key)
  const [t0, t1, t2, t3] = roundTables
  const padding = 16 - data.length % 16
  const result = new Array<number>(data.length + padding)
  // 借用输出的最后一组存放 PKCS7 补位后的尾块，完整分组直接读入参。
  const last = result.length - 16
  for (let i = last; i < data.length; i++) result[i] = data[i]
  result.fill(padding, data.length)

  // CBC 首组异或 IV，后续组异或上一组密文。ECB 的四个值始终为零。
  let prev0 = iv ? readWord(iv, 0) : 0
  let prev1 = iv ? readWord(iv, 4) : 0
  let prev2 = iv ? readWord(iv, 8) : 0
  let prev3 = iv ? readWord(iv, 12) : 0
  for (let offset = 0; offset < result.length; offset += 16) {
    const input = offset == last ? result : data
    let a = readWord(input, offset) ^ prev0 ^ keys[0]
    let b = readWord(input, offset + 4) ^ prev1 ^ keys[1]
    let c = readWord(input, offset + 8) ^ prev2 ^ keys[2]
    let d = readWord(input, offset + 12) ^ prev3 ^ keys[3]
    for (let i = 4; i < 40; i += 4) {
      // 第 r 行左移 r 列，四张表按移位后的列号取值。
      const x = t0[a >>> 24] ^ t1[(b >>> 16) & 255] ^ t2[(c >>> 8) & 255] ^ t3[d & 255] ^ keys[i]
      const y = t0[b >>> 24] ^ t1[(c >>> 16) & 255] ^ t2[(d >>> 8) & 255] ^ t3[a & 255] ^ keys[i + 1]
      const z = t0[c >>> 24] ^ t1[(d >>> 16) & 255] ^ t2[(a >>> 8) & 255] ^ t3[b & 255] ^ keys[i + 2]
      d = t0[d >>> 24] ^ t1[(a >>> 16) & 255] ^ t2[(b >>> 8) & 255] ^ t3[c & 255] ^ keys[i + 3]
      a = x
      b = y
      c = z
    }
    const out0 = finalColumn(a, b, c, d) ^ keys[40]
    const out1 = finalColumn(b, c, d, a) ^ keys[41]
    const out2 = finalColumn(c, d, a, b) ^ keys[42]
    const out3 = finalColumn(d, a, b, c) ^ keys[43]
    writeWord(result, offset, out0)
    writeWord(result, offset + 4, out1)
    writeWord(result, offset + 8, out2)
    writeWord(result, offset + 12, out3)
    if (iv) {
      prev0 = out0
      prev1 = out1
      prev2 = out2
      prev3 = out3
    }
  }
  return result
}

export const aes128CbcEncrypt = (data: readonly number[], key: readonly number[], iv: readonly number[]): number[] => {
  if (iv?.length != 16) throw new Error('AES iv must be 16 bytes')
  return encrypt(data, key, iv)
}

export const aes128EcbEncrypt = (data: readonly number[], key: readonly number[]): number[] => encrypt(data, key)
