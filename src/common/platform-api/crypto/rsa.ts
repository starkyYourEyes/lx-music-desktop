// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import { hexDecode, hexEncode } from './encoding'

export const rsaEncryptNoPadding = (data: readonly number[], modulusHex: string, exponent: number): number[] => {
  const modulus = BigInt(`0x${modulusHex}`)
  // 公钥十六进制表示中可能带有符号补零，按模数的实际字节数计算。
  const size = Math.ceil(modulus.toString(16).length / 2)
  if (data.length > size) throw new Error('Data length exceeds key size')

  // 酷狗允许等长明文的数值达到或超过模数，照常计算模幂。
  let base = BigInt(`0x${hexEncode(data) || '0'}`)
  let power = BigInt(exponent)
  let result = 1n
  while (power > 0n) {
    if (power & 1n) result = result * base % modulus
    base = base * base % modulus
    power >>= 1n
  }
  return hexDecode(result.toString(16).padStart(size * 2, '0'))
}
