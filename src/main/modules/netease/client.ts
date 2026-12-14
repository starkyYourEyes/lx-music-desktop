import '../platformRuntime'
import { isPlatformRequestError } from '@common/platform-api/errors'
import { deriveNeteaseDevice } from '@common/platform-api/netease/device'
import { createNeteaseClient, type NeteaseClient } from '@common/platform-api/netease/request'
import { assertNeteaseOk, getNeteaseResponseMessage } from '@common/platform-api/netease/response'
import { getNeteaseInstallId } from '@main/storage/settings/neteaseInstallId'

export const NETEASE_LONG_TIMEOUT_MS = 60000

export const neteaseClient: NeteaseClient = createNeteaseClient({
  getDevice: async() => deriveNeteaseDevice(await getNeteaseInstallId()),
  timeoutMs: 15000,
})

export const toNeteaseError = (error: unknown, fallback: string): Error => {
  if (isPlatformRequestError(error)) {
    if (error.kind == 'network' || error.kind == 'timeout') return new Error(fallback)
    return new Error(error.platformMessage || fallback)
  }
  if (error instanceof Error) return new Error(error.message || fallback)
  return new Error(fallback)
}

export const callNetease = async<T>(fallback: string, call: () => Promise<T>): Promise<T> => {
  try {
    return await call()
  } catch (error) {
    throw toNeteaseError(error, fallback)
  }
}

export const assertNeteaseResponse = (
  { status, body }: { status: number, body: unknown }, fallback: string, options?: { requireCode?: boolean },
): void => {
  if (!(status >= 200 && status <= 299)) throw new Error(getNeteaseResponseMessage(body, fallback) || fallback)
  try {
    assertNeteaseOk(body, fallback, options)
  } catch (error) {
    throw toNeteaseError(error, fallback)
  }
}
