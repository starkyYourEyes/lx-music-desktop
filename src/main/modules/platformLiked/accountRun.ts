import type { Provider } from '@common/platform-api/liked/types'

// 用户切换或退出账号导致的中止，不报错
export class StaleAccountError extends Error {
  constructor(message = 'The platform account changed during liked songs sync') {
    super(message)
    this.name = 'StaleAccountError'
  }
}

export interface AccountRunDeps {
  identity: (p: Provider) => string // 当前登录账号的标识，没登录返回空字符串
  isAuthExpiry?: (p: Provider, error: unknown, before: string) => boolean // 平台因登录失效而自动退出时抛出的错误；before 是任务开始时的账号标识
}

// 桌面端没有 accountCall：任务前后各取一次账号标识，变了就按切换账号静默。
// 例外：任务以错误结束、平台因登录失效把账号清掉，这是登录过期，要报错：
// - QQ：刷新凭据失败后清掉账号再抛 QQMusicAuthError；
// - 网易云：同时进行的登录状态刷新发现登录失效，清掉账号并记下失效的是哪个账号标识。
// 仍会静默的窄情形：任务没有抛错（网易云逐首加入失败只记在 failed 里），账号却在任务期间因失效被清掉。
export const createAccountRun = ({ identity, isAuthExpiry }: AccountRunDeps) => async<T>(provider: Provider, task: () => Promise<T>): Promise<T> => {
  const before = identity(provider)
  let result: T
  try {
    result = await task()
  } catch (error) {
    const after = identity(provider)
    if (after != before && !(after == '' && isAuthExpiry?.(provider, error, before))) throw new StaleAccountError()
    throw error
  }
  if (identity(provider) != before) throw new StaleAccountError()
  return result
}
