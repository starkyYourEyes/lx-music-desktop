// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import { errorMessage } from './errorMessage'
import { likedKeys, likedProvider } from './keys'
import type { LikedAction, LikedReport, LikedResult, LikedService, LikedSong, Provider } from './types'

export interface LikedSyncDeps<S extends LikedSong = LikedSong> {
  isLoggedIn: (p: Provider) => boolean | Promise<boolean>
  service: (p: Provider) => LikedService<S>
  run: <T>(p: Provider, task: () => Promise<T>) => Promise<T>
  report: (reports: Array<LikedReport<S>>) => void // 每次本地操作只汇报一次，包含所有失败平台
  accountToken?: (p: Provider) => string | number // 账号标识或代数
  onSynced?: (p: Provider) => void // 该平台有 done 时调用
  onApplied?: (p: Provider, action: LikedAction, songs: S[]) => void // 平台已是目标状态的歌（done + skipped）
  onError?: (error: unknown) => void // 由宿主记录兜底异常
}

export const isStaleAccount = (error: unknown) => (error as Error | null)?.name == 'StaleAccountError'

const groupByProvider = <S extends LikedSong>(songs: S[]) => {
  const groups = new Map<Provider, S[]>()
  for (const song of songs) {
    const provider = likedProvider(song)
    if (!provider) continue
    const group = groups.get(provider)
    if (group) group.push(song)
    else groups.set(provider, [song])
  }
  return groups
}

// 同平台且有相同的键即匹配，同一个键保留首次出现的歌曲。
export const indexSongs = <S extends LikedSong>(songs: S[]) => {
  const byKey = new Map<string, S>()
  for (const song of songs) {
    const provider = likedProvider(song)
    if (!provider) continue
    for (const key of likedKeys(song)) {
      const id = `${provider}|${key}`
      if (!byKey.has(id)) byKey.set(id, song)
    }
  }
  return (song: LikedSong): S | null => {
    const provider = likedProvider(song)
    if (!provider) return null
    for (const key of likedKeys(song)) {
      const found = byKey.get(`${provider}|${key}`)
      if (found) return found
    }
    return null
  }
}

export const createLikedSync = <S extends LikedSong>({ isLoggedIn, service, run, report, accountToken, onSynced, onApplied, onError }: LikedSyncDeps<S>) => {
  // 每个平台一条链，按到达顺序执行，不同平台互不阻塞。
  const tails = new Map<Provider, Promise<void>>()

  const notifyError = (error: unknown) => {
    try {
      onError?.(error)
    } catch {
      // 宿主记录异常失败也不能打断队列。
    }
  }

  const enqueue = async<T>(provider: Provider, task: () => Promise<T>): Promise<T | null> => {
    const next = (tails.get(provider) ?? Promise.resolve()).then(task)
    tails.set(provider, next.then(() => {}, () => {}))
    return next.catch(error => {
      notifyError(error)
      return null
    })
  }

  const loggedIn = async(provider: Provider) => {
    try {
      return await isLoggedIn(provider)
    } catch {
      return false
    }
  }

  const currentToken = (provider: Provider) => {
    try {
      return accountToken?.(provider)
    } catch {
      return ''
    }
  }

  const execute = async(provider: Provider, action: LikedAction, songs: S[], queuedFor: string | number | undefined): Promise<LikedReport<S> | null> => {
    if (!await loggedIn(provider)) return null
    // 登录检查可能是异步的，等它结束再确认账号仍与排队时一致。
    if (accountToken && currentToken(provider) !== queuedFor) return null
    let result: LikedResult<S>
    try {
      result = await run(provider, async() => {
        const target = service(provider)
        return action == 'add' ? target.add(songs) : target.remove(songs)
      })
    } catch (error) {
      if (isStaleAccount(error)) return null
      const message = errorMessage(error)
      return { provider, action, failed: songs.map(song => ({ song, error: message })) }
    }
    if (result.done.length) onSynced?.(provider)
    const applied = [...result.done, ...result.skipped]
    if (applied.length) onApplied?.(provider, action, applied)
    return result.failed.length ? { provider, action, failed: result.failed } : null
  }

  const dispatch = async(action: LikedAction, songs: S[]) => {
    const results = await Promise.all([...groupByProvider(songs)].map(([provider, group]) => {
      const queuedFor = currentToken(provider)
      return enqueue(provider, () => execute(provider, action, group, queuedFor))
    }))
    const failed = results.filter((item): item is LikedReport<S> => !!item)
    if (failed.length) report(failed)
  }

  // 两个入口都不会 reject。execute 已把平台接口的错误转成文字，
  // 只有宿主回调和内部逻辑抛出的异常才会原样交给 onError。
  const added = async(songs: S[]) => {
    try {
      await dispatch('add', songs)
    } catch (error) {
      notifyError(error)
    }
  }

  // 本地删除之后的“我喜欢”里还有同一首的歌，不从平台移除。
  const removed = async(songs: S[], remaining: S[]) => {
    try {
      const kept = indexSongs(remaining)
      await dispatch('remove', songs.filter(song => !kept(song)))
    } catch (error) {
      notifyError(error)
    }
  }

  return { added, removed }
}

export type LikedSync<S extends LikedSong = LikedSong> = ReturnType<typeof createLikedSync<S>>
