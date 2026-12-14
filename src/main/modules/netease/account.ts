import { mergeSetCookie } from '@common/platform-api/cookie'
import {
  NETEASE_QR_CODES,
  createNeteaseLoginQrUrl,
  isNeteaseQrAuthorized,
  normalizeNeteaseProfile,
  parseNeteaseLoginStatus,
  parseNeteaseQrCheck,
  parseNeteaseQrKey,
} from '@common/platform-api/netease/account'
import {
  checkNeteaseLoginQr, createNeteaseLoginQrKey, getNeteaseLoginStatus, logoutNetease,
} from '@common/platform-api/netease/endpoints'
import type { NeteaseClient, NeteaseResponse } from '@common/platform-api/netease/request'
import type { AccountRepository } from '@main/storage/accounts/accountRepository'
import type { MusicUrlAuthorizationService } from '@main/services/musicUrlAuthorization'
import { assertNeteaseResponse, callNetease } from './client'

const toRepositoryProfile = (profile: LX.Netease.Profile) => ({
  userId: profile.userId,
  nickname: profile.nickname,
  avatarUrl: profile.avatarUrl,
  ...(profile.backgroundUrl == null ? {} : { backgroundUrl: profile.backgroundUrl }),
  ...(profile.signature == null ? {} : { signature: profile.signature }),
})

export const createNeteaseAccountService = ({
  accounts,
  client,
  now = Date.now,
  musicUrlAuthorization,
}: {
  accounts: AccountRepository
  client: NeteaseClient
  now?: () => number
  musicUrlAuthorization: Pick<MusicUrlAuthorizationService, 'transition'>
}) => {
  let accountGeneration = 0
  // Identifies the stored login for liked songs sync without exposing the cookie. It changes only
  // when the stored account is replaced or removed; a status refresh of the same login keeps it, even
  // when it fills in a missing profile or rotates cookies. accountGeneration cannot be used: it also
  // advances on every QR poll while the saved account stays the same.
  let accountSession = 0
  let expiredSession = -1
  const endSession = (loginExpired: boolean) => {
    if (loginExpired) expiredSession = accountSession
    accountSession++
  }
  let qrRevision = 0
  let qrSession: { key: string } | null = null

  const expiredQr = (): LX.Netease.LoginQrCheck => ({
    code: NETEASE_QR_CODES.expired, message: '二维码已过期，请重新获取', isLoggedIn: false, profile: null,
  })

  const getAccountData = () => {
    const status = accounts.getStatus('netease')
    return {
      cookie: accounts.getCookie('netease') ?? '',
      profile: normalizeNeteaseProfile(status.profile),
      updatedAt: status.updatedAtMs ?? 0,
      unavailableReason: status.unavailableReason,
    }
  }

  const getLoggedOutStatus = (): LX.Netease.AccountStatus => ({
    isLoggedIn: false,
    profile: null,
  })

  const isCurrentAccount = (cookie: string, generation: number) => {
    return generation == accountGeneration && accounts.getCookie('netease') == cookie
  }

  const isCurrentGeneration = (generation: number) => generation == accountGeneration

  const refreshLoginStatus = async(
    cookie: string,
    sourceCookie: string,
    generation: number,
    canReplaceSourceAccount = false,
    isRequesterCurrent: () => boolean = () => true,
  ): Promise<LX.Netease.AccountStatus | null> => {
    if (!cookie) return getLoggedOutStatus()

    const isCurrentRefresh = () => isRequesterCurrent() && (canReplaceSourceAccount
      ? isCurrentGeneration(generation) && (() => {
        const currentCookie = accounts.getCookie('netease') ?? ''
        return currentCookie == sourceCookie || !currentCookie
      })()
      : isCurrentAccount(sourceCookie, generation))

    let result: NeteaseResponse
    try {
      result = await getNeteaseLoginStatus(client, cookie)
    } catch {
      return null
    }
    if (!isCurrentRefresh()) return getLoggedOutStatus()
    // An inconclusive response keeps the saved login but cannot confirm a new scan.
    const status = parseNeteaseLoginStatus(result)
    if (status.kind == 'unknown' || status.kind == 'invalidProfile') return null
    if (status.kind == 'noProfile') {
      await musicUrlAuthorization.transition('wy', async() => {
        if (!isCurrentRefresh()) return { status: 'unchanged', value: undefined }
        // A refresh of the saved login found it expired; a failed QR confirmation is not an expiry.
        endSession(!canReplaceSourceAccount)
        await accounts.clear('netease')
        return { status: 'changed', value: undefined }
      })
      return getLoggedOutStatus()
    }
    const { profile } = status
    const mergedCookie = mergeSetCookie(cookie, result.setCookie)
    const saved = await musicUrlAuthorization.transition('wy', async() => {
      if (!isCurrentRefresh()) return { status: 'unchanged', value: false }
      // A QR login replaces the saved account; a status refresh keeps the same login.
      if (canReplaceSourceAccount) endSession(false)
      await accounts.save('netease', {
        cookie: mergedCookie,
        profile: toRepositoryProfile(profile),
        updatedAtMs: now(),
      })
      return { status: 'changed', value: true }
    })
    if (!saved) return getLoggedOutStatus()

    return isCurrentGeneration(generation) && accounts.getCookie('netease') == mergedCookie
      ? { isLoggedIn: true, profile }
      : getLoggedOutStatus()
  }

  const getAccountStatus = async(): Promise<LX.Netease.AccountStatus> => {
    const account = getAccountData()
    if (account.unavailableReason != null) {
      return { isLoggedIn: false, profile: null, unavailableReason: account.unavailableReason }
    }
    if (!account.cookie) return { isLoggedIn: false, profile: null }
    if (account.profile && now() - account.updatedAt < 5 * 60 * 1000) {
      return { isLoggedIn: true, profile: account.profile }
    }
    const generation = accountGeneration
    const status = await refreshLoginStatus(account.cookie, account.cookie, generation).catch(() => null)
    return status ?? { isLoggedIn: !!account.profile, profile: account.profile }
  }

  const createLoginQr = async(): Promise<LX.Netease.LoginQr> => {
    // Only the QR revision changes here: bumping accountGeneration would cancel an in-flight
    // logout or status refresh of the saved account, which a new QR code must not affect.
    const revision = ++qrRevision
    qrSession = null
    const keyFailure = 'Failed to create login QR key'
    const keyResult = await callNetease(keyFailure, () => createNeteaseLoginQrKey(client))
    if (revision != qrRevision) throw new Error('二维码已更新，请使用最新二维码')
    assertNeteaseResponse(keyResult, keyFailure)
    const key = parseNeteaseQrKey(keyResult.body)
    if (typeof key != 'string' || !key) throw new Error(keyFailure)
    const qrurl = createNeteaseLoginQrUrl(key)
    let qrimg = ''
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires -- qrcode ships without type declarations
      const qrcode = require('qrcode') as { toDataURL: (text: string) => Promise<string> }
      qrimg = await qrcode.toDataURL(qrurl)
    } catch {
      // Check the revision before reporting an image failure for an obsolete key.
    }
    if (revision != qrRevision) throw new Error('二维码已更新，请使用最新二维码')
    if (typeof qrimg != 'string' || !qrimg) throw new Error('Failed to create login QR image')
    qrSession = { key }
    return { key, qrurl, qrimg }
  }

  const checkLoginQr = async(key: string): Promise<LX.Netease.LoginQrCheck> => {
    const session = qrSession
    if (!session || session.key != key) return expiredQr()
    const generation = ++accountGeneration
    const sourceAccount = getAccountData()
    const checkFailure = 'Failed to check login QR status'
    let result: NeteaseResponse | undefined
    try {
      result = await checkNeteaseLoginQr(client, key)
    } catch {
      // A superseded poll must still return the expired QR result before reporting a failure.
    }
    if (qrSession !== session || !isCurrentGeneration(generation)) return expiredQr()
    // QR codes (including risk-control responses) are polling results, not HTTP errors.
    if (!result || result.status < 200 || result.status >= 300) throw new Error(checkFailure)
    const { code, message } = parseNeteaseQrCheck(result.body)
    if (code == NETEASE_QR_CODES.expired) qrSession = null
    if (!isNeteaseQrAuthorized(code)) {
      return { code, message, ...getLoggedOutStatus() }
    }
    const status = await refreshLoginStatus(
      mergeSetCookie('', result.setCookie),
      sourceAccount.cookie,
      generation,
      true,
      // A newer QR code or a logout supersedes this scan even while its profile is confirming.
      () => qrSession === session,
    ) ?? getLoggedOutStatus()
    if (qrSession === session) qrSession = null
    return { code, message, ...status }
  }

  const logout = async() => {
    const account = getAccountData()
    const generation = ++accountGeneration
    ++qrRevision
    qrSession = null
    if (account.cookie) {
      try {
        await logoutNetease(client, account.cookie)
      } catch {
        // Local logout must still complete when the remote request fails.
      }
    }
    await musicUrlAuthorization.transition('wy', async() => {
      if (!isCurrentGeneration(generation)) {
        return { status: 'unchanged', value: undefined }
      }
      endSession(false)
      await accounts.clear('netease')
      return { status: 'changed', value: undefined }
    })
  }

  return {
    getCookie: () => accounts.getCookie('netease') ?? '',
    getProfile: () => getAccountData().profile,
    // '' when logged out; never derived from the cookie.
    getAccountIdentity: () => accounts.getCookie('netease') ? `session:${accountSession}` : '',
    // Whether the login of this identity ended because a status refresh found it expired.
    wasLoginExpired: (identity: string) => identity != '' && identity == `session:${expiredSession}`,
    getAccountStatus,
    createLoginQr,
    checkLoginQr,
    logout,
  }
}
