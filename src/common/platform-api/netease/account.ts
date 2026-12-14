// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import type { NeteaseProfile } from './types'
import { asObject, asOptionalObject } from './value'

export const normalizeNeteaseProfile = (profile: any): NeteaseProfile | null => {
  if (!profile?.userId) return null
  return {
    userId: Number(profile.userId),
    nickname: profile.nickname ?? '',
    avatarUrl: profile.avatarUrl ?? '',
    backgroundUrl: profile.backgroundUrl,
    signature: profile.signature,
  }
}

export type NeteaseLoginStatus =
  | { kind: 'loggedIn', profile: NeteaseProfile }
  | { kind: 'noProfile' }
  | { kind: 'invalidProfile' }
  | { kind: 'unknown', status: number, code?: number }

export const parseNeteaseLoginStatus = (response: { status: number, body: unknown }): NeteaseLoginStatus => {
  const { status } = response
  const object = asOptionalObject(response.body)
  const prototype: unknown = object && Object.getPrototypeOf(object)
  const body = prototype == null || prototype === Object.prototype ? object : null
  // 登录状态只接受数字 200，与通用响应检查的比较规则不同。
  if (!body || status < 200 || status >= 300 || (body.code !== undefined && body.code !== 200)) {
    return typeof body?.code == 'number' ? { kind: 'unknown', status, code: body.code } : { kind: 'unknown', status }
  }
  const rawProfile = body.profile ?? body.data?.profile
  const profile = normalizeNeteaseProfile(rawProfile)
  if (rawProfile != null && !profile) return { kind: 'invalidProfile' }
  return profile ? { kind: 'loggedIn', profile } : { kind: 'noProfile' }
}

export const NETEASE_QR_CODES = { expired: 800, waiting: 801, scanned: 802, authorized: 803 } as const

export const parseNeteaseQrCheck = (body: unknown): { code: number, message: string } => {
  const result = asObject(body)
  return { code: Number(result.code ?? 0), message: result.message ?? '' }
}

export const isNeteaseQrAuthorized = (code: unknown): boolean => code == NETEASE_QR_CODES.authorized

export const shouldContinueNeteaseQrPolling = (code: unknown): boolean => {
  return code == NETEASE_QR_CODES.waiting || code == NETEASE_QR_CODES.scanned
}

export const parseNeteaseQrKey = (body: unknown): string => {
  const result = asObject(body)
  return result.data?.unikey ?? result.unikey ?? ''
}

export const createNeteaseLoginQrUrl = (key: string, chainId?: string): string => {
  const url = `https://music.163.com/login?codekey=${String(key)}`
  return chainId === undefined ? url : `${url}&chainId=${chainId}`
}

export const createNeteaseQrChainId = (sDeviceId: string, now: number): string => `v1_${sDeviceId}_web_login_${now}`
