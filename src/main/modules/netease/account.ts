import { randomBytes } from 'node:crypto'
import type { AccountRepository } from '@main/storage/accounts/accountRepository'
import type { MusicUrlAuthorizationService } from '@main/services/musicUrlAuthorization'

interface NeteaseAccountApi {
  login_qr_key: (params?: Record<string, unknown>) => Promise<any>
  login_qr_create: (params: Record<string, unknown>) => Promise<any>
  login_qr_check: (params: Record<string, unknown>) => Promise<any>
  login_status: (params: Record<string, unknown>) => Promise<any>
  logout: (params: Record<string, unknown>) => Promise<any>
}

// Use one desktop browser profile on every host. The SDK otherwise combines
// PC cookies with an iPhone User-Agent for its default eapi requests.
const webRequestOptions = {
  crypto: 'weapi',
  domain: 'https://music.163.com',
  ua: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome ?? '138.0.0.0'} Safari/537.36`,
}

const cookieAttributes = new Set(['path', 'domain', 'expires', 'max-age', 'samesite', 'secure', 'httponly', 'priority', 'partitioned'])

// Accept both Cookie strings and the SDK's Set-Cookie arrays. Attributes must
// never become cookies, and a partial response must not discard MUSIC_U.
const mergeCookies = (...values: unknown[]): string => {
  const cookies = new Map<string, string>()
  for (const value of values.flat()) {
    if (typeof value != 'string') continue
    let currentName = ''
    for (const part of value.split(';')) {
      const separator = part.indexOf('=')
      if (separator < 1) continue
      const name = part.slice(0, separator).trim()
      const content = part.slice(separator + 1).trim()
      const attribute = name.toLowerCase()
      if (cookieAttributes.has(attribute)) {
        if (attribute == 'max-age' && Number(content) <= 0) cookies.delete(currentName)
        continue
      }
      currentName = name
      if (content) cookies.set(name, content)
      else cookies.delete(name)
    }
  }
  return [...cookies].map(([name, value]) => `${name}=${value}`).join('; ')
}

const webQuery = (cookie: string) => ({
  ...webRequestOptions,
  // The SDK encodes cookie objects on the wire. Decode stored cookie values
  // here so a server-provided %2B, for example, is not sent back as %252B.
  cookie: Object.fromEntries(cookie.split(';').flatMap(part => {
    const separator = part.indexOf('=')
    if (separator < 1) return []
    const value = part.slice(separator + 1).trim()
    let decoded = value
    try { decoded = decodeURIComponent(value) } catch {}
    return [[part.slice(0, separator).trim(), decoded]]
  })),
})

const normalizeProfile = (profile: any): LX.Netease.Profile | null => {
  if (!profile?.userId) return null
  return {
    userId: profile.userId,
    nickname: profile.nickname ?? '',
    avatarUrl: profile.avatarUrl ?? '',
    backgroundUrl: profile.backgroundUrl,
    signature: profile.signature,
  }
}

const toRepositoryProfile = (profile: LX.Netease.Profile) => ({
  userId: profile.userId,
  nickname: profile.nickname,
  avatarUrl: profile.avatarUrl,
  ...(profile.backgroundUrl == null ? {} : { backgroundUrl: profile.backgroundUrl }),
  ...(profile.signature == null ? {} : { signature: profile.signature }),
})

export const createNeteaseAccountService = ({
  accounts,
  api,
  now = Date.now,
  musicUrlAuthorization,
}: {
  accounts: AccountRepository
  api: NeteaseAccountApi
  now?: () => number
  musicUrlAuthorization: Pick<MusicUrlAuthorizationService, 'transition'>
}) => {
  let accountGeneration = 0
  let qrRevision = 0
  let qrSession: { key: string, cookie: string } | null = null
  let deviceCookie: string | undefined

  const getDeviceCookie = () => {
    if (deviceCookie) return deviceCookie
    const deviceId = randomBytes(16).toString('hex')
    const nuid = randomBytes(16).toString('hex')
    deviceCookie = `deviceId=${deviceId}; sDeviceId=${deviceId}; _ntes_nuid=${nuid}; _ntes_nnid=${nuid},${now()}; os=pc; osver=Microsoft-Windows-10-Professional-build-19045-64bit`
    return deviceCookie
  }

  const expiredQr = (): LX.Netease.LoginQrCheck => ({
    code: 800, message: '二维码已过期，请重新获取', isLoggedIn: false, profile: null,
  })

  const getAccountData = () => {
    const status = accounts.getStatus('netease')
    return {
      cookie: accounts.getCookie('netease') ?? '',
      profile: normalizeProfile(status.profile),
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
  ): Promise<LX.Netease.AccountStatus> => {
    if (!cookie) return { isLoggedIn: false, profile: null }

    const isCurrentRefresh = () => isRequesterCurrent() && (canReplaceSourceAccount
      ? isCurrentGeneration(generation) && (() => {
        const currentCookie = accounts.getCookie('netease') ?? ''
        return currentCookie == sourceCookie || !currentCookie
      })()
      : isCurrentAccount(sourceCookie, generation))

    const result = await api.login_status(webQuery(cookie))
    if (!isCurrentRefresh()) return getLoggedOutStatus()
    const profile = normalizeProfile(result.body?.data?.profile ?? result.body?.profile)
    if (profile == null) {
      await musicUrlAuthorization.transition('wy', async() => {
        if (!isCurrentRefresh()) return { status: 'unchanged', value: undefined }
        await accounts.clear('netease')
        return { status: 'changed', value: undefined }
      })
      return { isLoggedIn: false, profile: null }
    }
    const mergedCookie = mergeCookies(cookie, result.body?.cookie, result.cookie)
    const saved = await musicUrlAuthorization.transition('wy', async() => {
      if (!isCurrentRefresh()) return { status: 'unchanged', value: false }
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
    return refreshLoginStatus(account.cookie, account.cookie, generation).catch(() => ({
      isLoggedIn: !!account.profile,
      profile: account.profile,
    }))
  }

  const createLoginQr = async(): Promise<LX.Netease.LoginQr> => {
    // Only the QR revision changes here: bumping accountGeneration would cancel an in-flight
    // logout or status refresh of the saved account, which a new QR code must not affect.
    const revision = ++qrRevision
    qrSession = null
    const keyResult = await api.login_qr_key(webQuery(getDeviceCookie()))
    if (revision != qrRevision) throw new Error('二维码已更新，请使用最新二维码')
    const key = keyResult.body?.data?.unikey
    if (!key) throw new Error('Failed to create login QR key')
    const cookie = mergeCookies(getDeviceCookie(), keyResult.body?.cookie, keyResult.cookie)
    const qrResult = await api.login_qr_create({ key, qrimg: true, platform: 'web', cookie })
    if (revision != qrRevision) throw new Error('二维码已更新，请使用最新二维码')
    const data = qrResult.body?.data
    if (!data?.qrurl || !data?.qrimg) throw new Error('Failed to create login QR image')
    qrSession = { key, cookie }
    return { key, qrurl: data?.qrurl ?? '', qrimg: data?.qrimg ?? '' }
  }

  const checkLoginQr = async(key: string): Promise<LX.Netease.LoginQrCheck> => {
    const session = qrSession
    if (!session || session.key != key) return expiredQr()
    const generation = ++accountGeneration
    const sourceAccount = getAccountData()
    const result = await api.login_qr_check({ ...webQuery(session.cookie), key })
    if (qrSession !== session || !isCurrentGeneration(generation)) return expiredQr()
    session.cookie = mergeCookies(session.cookie, result.body?.cookie, result.cookie)
    const code = Number(result.body?.code ?? 0)
    const message = result.body?.message ?? ''
    if (code == 800) qrSession = null
    if (code !== 803) {
      return { code, message, isLoggedIn: false, profile: null }
    }
    const status = await refreshLoginStatus(
      session.cookie,
      sourceAccount.cookie,
      generation,
      true,
      // A newer QR code or a logout supersedes this scan even while its profile is confirming.
      () => qrSession === session,
    )
    if (qrSession === session) qrSession = null
    return { code, message, ...status }
  }

  const logout = async() => {
    const account = getAccountData()
    const generation = ++accountGeneration
    ++qrRevision
    qrSession = null
    if (account.cookie) await api.logout(webQuery(account.cookie)).catch(() => null)
    await musicUrlAuthorization.transition('wy', async() => {
      if (!isCurrentGeneration(generation)) {
        return { status: 'unchanged', value: undefined }
      }
      await accounts.clear('netease')
      return { status: 'changed', value: undefined }
    })
  }

  return {
    getCookie: () => accounts.getCookie('netease') ?? '',
    getProfile: () => getAccountData().profile,
    getAccountStatus,
    createLoginQr,
    checkLoginQr,
    logout,
  }
}
