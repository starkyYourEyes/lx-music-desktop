// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import { getPlatformRuntime } from '../runtime'

export interface KugouDevice { guid: string, mid: string, dev: string }

export const createKugouDevice = (): KugouDevice => {
  const { md5, randomInt } = getPlatformRuntime()
  const randomHex = (length: number) => Array.from({ length }, () => randomInt(16).toString(16)).join('')
  const guid = randomHex(32)
  return { guid, mid: BigInt(`0x${md5(guid)}`).toString(10), dev: randomHex(10).toUpperCase() }
}
