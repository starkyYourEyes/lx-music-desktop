// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import { aes128CbcEncrypt, aes128EcbEncrypt } from '../crypto/aes'
import { base64Encode, hexEncode, utf8Encode } from '../crypto/encoding'
import { rsaEncryptNoPadding } from '../crypto/rsa'
import { getPlatformRuntime } from '../runtime'

const iv = utf8Encode('0102030405060708')
const presetKey = utf8Encode('0CoJUm6Qyw8W8jud')
const eapiKey = utf8Encode('e82ckenh8dichen8')
const base62 = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
// 从 @neteasecloudmusicapienhanced/api 4.33.0 的 weapi 公钥导出。
const modulusHex =
  'e0b509f6259df8642dbc35662901477df22677ec152b5ff68ace615bb7b72515' +
  '2b3ab17a876aea8a5aa76d2e417629ec4ee341f56135fccf695280104e0312ec' +
  'bda92557c93870114af6c9d05c4f7f0c3685b7a46bee255932575cce10b424d8' +
  '13cfe4875d3e82047b97ddef52741d546b8e289dc6935b3ece0462db0a22b8e7'

export const createWeapiKey = (): string => {
  const runtime = getPlatformRuntime()
  const key = new Array<string>(16)
  for (let i = 0; i < key.length; i++) key[i] = base62[runtime.randomInt(base62.length)]
  return key.join('')
}

export const weapi = (data: unknown, secretKey = createWeapiKey()): { params: string, encSecKey: string } => {
  const key = utf8Encode(secretKey)
  if (key.length !== 16) throw new Error('weapi key must be 16 characters')
  const first = base64Encode(aes128CbcEncrypt(utf8Encode(JSON.stringify(data)), presetKey, iv))
  return {
    params: base64Encode(aes128CbcEncrypt(utf8Encode(first), key, iv)),
    encSecKey: hexEncode(rsaEncryptNoPadding(key.slice().reverse(), modulusHex, 65537)),
  }
}

export const eapi = (path: string, data: unknown): { params: string } => {
  const text = typeof data === 'object' ? JSON.stringify(data) : data
  const digest = getPlatformRuntime().md5(`nobody${path}use${text}md5forencrypt`)
  const payload = `${path}-36cd479b6b5-${text}-36cd479b6b5-${digest}`
  return { params: hexEncode(aes128EcbEncrypt(utf8Encode(payload), eapiKey)).toUpperCase() }
}
