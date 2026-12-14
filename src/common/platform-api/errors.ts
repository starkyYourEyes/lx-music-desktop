// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
const errorKinds = ['network', 'timeout', 'http', 'auth', 'response'] as const
export type PlatformErrorKind = typeof errorKinds[number]

export class PlatformRequestError extends Error {
  readonly kind: PlatformErrorKind
  readonly status?: number
  readonly code?: number
  readonly platformMessage?: string

  constructor(kind: PlatformErrorKind, message: string, detail?: { status?: number, code?: number, platformMessage?: string }) {
    super(message)
    this.name = 'PlatformRequestError'
    this.kind = kind
    this.status = detail?.status
    this.code = detail?.code
    this.platformMessage = detail?.platformMessage
  }
}

export function isPlatformRequestError(error: unknown): error is PlatformRequestError
export function isPlatformRequestError<K extends PlatformErrorKind>(error: unknown, kind: K): error is PlatformRequestError & { kind: K }
export function isPlatformRequestError(error: unknown, kind?: PlatformErrorKind): boolean {
  const value = error as PlatformRequestError | null
  return value?.name === 'PlatformRequestError' && errorKinds.includes(value.kind) &&
    (kind === undefined || value.kind === kind)
}
