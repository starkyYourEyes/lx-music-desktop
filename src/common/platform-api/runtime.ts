// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
export interface PlatformRuntime {
  md5: (text: string) => string        // UTF-8 文本的小写十六进制 md5
  sha256Hex: (text: string) => string
  randomInt: (max: number) => number   // [0, max) 的整数
}

export class PlatformRuntimeNotConfiguredError extends Error {
  constructor() {
    super('lx-platform-api: 运行环境未注入，请先调用 configurePlatformRuntime()')
    this.name = 'PlatformRuntimeNotConfiguredError'
  }
}

let platformRuntime: PlatformRuntime | undefined

export const configurePlatformRuntime = (runtime: PlatformRuntime): void => {
  for (const name of ['md5', 'sha256Hex', 'randomInt'] as const) {
    if (typeof runtime?.[name] !== 'function') throw new TypeError(`lx-platform-api: runtime.${name} 必须是函数`)
  }
  platformRuntime = runtime
}

export const getPlatformRuntime = (): PlatformRuntime => {
  if (!platformRuntime) throw new PlatformRuntimeNotConfiguredError()
  return platformRuntime
}
