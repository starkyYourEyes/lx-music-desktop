// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import { formatPlayTime, sizeFormate } from '../utils'

export interface NeteaseFormat {
  size: (bytes: number) => string
  interval: (seconds: number) => string
}

export type NeteasePlayCountFormat = (count: unknown) => string

export const neteaseFormatSpaced: NeteaseFormat = { size: sizeFormate, interval: formatPlayTime }

const formatPlayTimeCompact = (seconds: number) => {
  const time = Math.max(0, Math.floor(Number(seconds) || 0))
  const m = Math.floor(time / 60)
  const s = time % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

const sizeFormateCompact = (size: number) => {
  const value = Number(size) || 0
  if (value >= 1024 * 1024 * 1024) return `${(value / 1024 / 1024 / 1024).toFixed(2)}GB`
  if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(2)}MB`
  if (value >= 1024) return `${(value / 1024).toFixed(2)}KB`
  return `${value.toFixed(2)}B`
}

export const neteaseFormatCompact: NeteaseFormat = { size: sizeFormateCompact, interval: formatPlayTimeCompact }
