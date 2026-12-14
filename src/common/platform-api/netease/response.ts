// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import { PlatformRequestError } from '../errors'
import { asObject } from './value'

interface MessageFields {
  message?: unknown
  msg?: unknown
}

const getPlatformMessage = (body: unknown): string | undefined => {
  if (typeof body != 'object' || body == null) return undefined
  const { message, msg, data } = body as MessageFields & { data?: MessageFields }
  const value = message ?? msg ?? data?.message ?? data?.msg
  return value == null ? undefined : String(value)
}

export const getNeteaseResponseMessage = (body: unknown, fallback: string): string => {
  return getPlatformMessage(body) ?? fallback
}

const getFailureCode = (body: unknown, requireCode = false): number | undefined => {
  const code = typeof body == 'object' && body != null ? (body as { code?: unknown }).code : undefined
  // undefined 表示成功，NaN 表示失败但没有可用的数字错误码。
  if (code == null) return requireCode ? NaN : undefined
  const value = Number(code)
  return value == 200 ? undefined : value
}

export const isNeteaseOk = (body: unknown, options?: { requireCode?: boolean }): boolean => {
  return getFailureCode(body, options?.requireCode) === undefined
}

export const isNeteaseDuplicateTrackError = (body: unknown): boolean => Number(asObject(body).code) == 512

export const assertNeteaseOk = (body: unknown, fallback: string, options?: { status?: number, requireCode?: boolean }): void => {
  const code = getFailureCode(body, options?.requireCode)
  if (code === undefined) return
  const platformMessage = getPlatformMessage(body)
  throw new PlatformRequestError('response', platformMessage ?? fallback, {
    status: options?.status, code: Number.isNaN(code) ? undefined : code, platformMessage,
  })
}
