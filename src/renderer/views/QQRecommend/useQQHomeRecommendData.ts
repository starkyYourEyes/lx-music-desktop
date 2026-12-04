import { computed, ref, shallowRef } from '@common/utils/vueTools'
import { initQQMusicAccount } from '@renderer/store/qqMusic'
import { getQQMusicHomeRecommendation } from '@renderer/utils/ipc'
import { registerRecommendationCleanup, useRecommendationPage } from '@renderer/core/features/recommendationAccess'

const LOAD_ERROR = 'QQ 音乐推荐加载失败，请稍后重试'
const cache = new Map<string, LX.QQMusic.HomeRecommendation>()
const requests = new Map<string, Promise<LX.QQMusic.HomeRecommendation | null>>()

// Share pending requests and results across page instances for this app session.
const requestRecommendation = async(key: string, force: boolean): Promise<LX.QQMusic.HomeRecommendation | null> => {
  const pending = requests.get(key)
  if (!force && pending) return pending

  const task = getQQMusicHomeRecommendation().then(data => {
    if (requests.get(key) != task) return null
    cache.set(key, data)
    return data
  }).finally(() => {
    if (requests.get(key) == task) requests.delete(key)
  })
  requests.set(key, task)
  return task
}

registerRecommendationCleanup('qqRecommend', () => {
  cache.clear()
  requests.clear()
})

export const useQQHomeRecommendData = ({
  accountKey,
}: {
  accountKey: { value: string | null }
}) => {
  const data = shallowRef<LX.QQMusic.HomeRecommendation | null>(null)
  const loadingAccountKey = ref<string | null>(null)
  const isRefreshing = ref(false)
  const loadError = ref('')
  let requestRevision = 0

  const isLoading = computed(() => loadingAccountKey.value != null)

  const load = async(force = false) => {
    if (!isEnabled()) return null
    const key = accountKey.value
    if (!key) {
      clear()
      return null
    }

    if (!force && !requests.has(key)) {
      const cached = cache.get(key)
      if (cached) {
        data.value = cached
        loadError.value = ''
        return cached
      }
    }

    const revision = ++requestRevision
    loadingAccountKey.value = key
    isRefreshing.value = force && data.value != null
    loadError.value = ''
    try {
      const nextData = await requestRecommendation(key, force)
      if (!nextData || revision != requestRevision || accountKey.value != key) return null
      data.value = nextData
      return nextData
    } catch {
      if (revision != requestRevision || accountKey.value != key) return null
      loadError.value = LOAD_ERROR
      await initQQMusicAccount(true).catch(() => null)
      return null
    } finally {
      if (revision == requestRevision) {
        loadingAccountKey.value = null
        isRefreshing.value = false
      }
    }
  }

  function clear() {
    requestRevision++
    data.value = null
    loadingAccountKey.value = null
    isRefreshing.value = false
    loadError.value = ''
  }

  const isEnabled = useRecommendationPage('qqRecommend', clear)

  return {
    data,
    isLoading,
    isRefreshing,
    loadError,
    load,
    clear,
  }
}
