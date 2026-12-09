import { ref } from '@common/utils/vueTools'
import { getListCovers } from '@renderer/store/list/action'

/**
 * Sidebar covers for user lists. The main process answers with the first song's cover of each list
 * (one row per list), so showing covers never loads whole lists into this renderer or the DB worker.
 */
export const useListCovers = (deps: { getListCovers: (ids: string[]) => Promise<Record<string, string>> } = { getListCovers }) => {
  const urls = new Map<string, string>()
  const pending = new Map<string, object>()
  const version = ref(0)

  const refresh = async(ids: string[]) => {
    const unique = [...new Set(ids)]
    if (!unique.length) return
    const token = {}
    for (const id of unique) pending.set(id, token)
    let result: Record<string, string> = {}
    try {
      result = await deps.getListCovers(unique)
    } catch {}
    let changed = false
    for (const id of unique) {
      // A newer read or removal owns the result now.
      if (pending.get(id) != token) continue
      pending.delete(id)
      const url = result?.[id]
      urls.set(id, typeof url == 'string' ? url : '')
      changed = true
    }
    if (changed) version.value++
  }

  return {
    // Only lists without a known or in-flight cover; content changes go through refresh().
    preload: async(ids: string[]) => refresh(ids.filter(id => !urls.has(id) && !pending.has(id))),
    refresh,
    remove: (ids: string[]) => {
      for (const id of ids) {
        pending.delete(id)
        if (urls.delete(id)) version.value++
      }
    },
    get: (id: string) => urls.get(id) ?? '',
    version,
  }
}
