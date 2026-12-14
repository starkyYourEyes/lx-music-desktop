// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import { getPlatformRuntime } from '../runtime'

export interface NeteaseDevice { nuid: string, nmtid: string, deviceId: string }

export const deriveNeteaseDevice = (installId: string): NeteaseDevice => {
  const { sha256Hex } = getPlatformRuntime()
  return {
    nuid: sha256Hex(`${installId}:netease:_ntes_nuid`).slice(0, 32),
    nmtid: sha256Hex(`${installId}:netease:NMTID`).slice(0, 16),
    deviceId: sha256Hex(`${installId}:netease`).slice(0, 52).toUpperCase(),
  }
}
