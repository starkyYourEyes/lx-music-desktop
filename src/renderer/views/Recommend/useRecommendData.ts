import { computed, nextTick, ref, shallowRef, type ComputedRef } from '@common/utils/vueTools'
import {
  getNeteaseHomeRecommendation,
  getNeteaseRecommendPlaylists,
} from '@renderer/utils/ipc'
import { isLoggedIn } from '@renderer/store/netease'
import { appSetting } from '@renderer/store/setting'
import { isPrivateFmMode } from '@renderer/store/privateFm/state'
import { preparePrivateFmQueue } from '@renderer/store/privateFm/action'
import { loadDailyRecommendSongs } from '@renderer/store/dailyRecommend/action'
import { getErrorMessage } from '@renderer/utils/errorMessage'
import {
  getRecommendationRevision,
  isRecommendationRequestCurrent,
  registerRecommendationCleanup,
  useRecommendationPage,
} from '@renderer/core/features/recommendationAccess'
import {
  EXPLORE_PLAYLIST_LIMIT,
  HOME_RECOMMEND_PLAYLIST_LIMIT,
  HOME_SONG_LIMIT,
  RECOMMEND_CACHE_TTL,
} from './constants'

const CORE_HOME_SECTIONS: LX.Netease.HomeRecommendationParams['sections'] = ['radarPlaylists', 'styleSongs', 'dailySongCategories', 'similarSongs', 'recommendPlaylists']
const CHART_HOME_SECTIONS: LX.Netease.HomeRecommendationParams['sections'] = ['charts']

const recommendPlaylistCache = new Map<string, {
  list: LX.Netease.Playlist[]
  updatedAt: number
}>()

const homeRecommendationCache = new Map<string, {
  data: LX.Netease.HomeRecommendation
  updatedAt: number
}>()

const recommendScrollCache = new Map<string, number>()

// The caches outlive the page so that re-entering it does not refetch everything.
// They are only dropped when NetEase recommendations are turned off.
registerRecommendationCleanup('neteaseRecommend', () => {
  recommendPlaylistCache.clear()
  homeRecommendationCache.clear()
  recommendScrollCache.clear()
})

export const useRecommendData = ({
  accountKey,
  isExploreMode,
  playlistScrollRef,
  onHomeSongsUpdated,
}: {
  accountKey: ComputedRef<string | null>
  isExploreMode: ComputedRef<boolean>
  /** What scrolls, as far as this needs to know it. */
  playlistScrollRef: { value: { getScrollTop: () => number, scrollTo: (top: number) => void } | null }
  onHomeSongsUpdated: () => void
}) => {
  const isLoadingPlaylists = ref(false)
  /** Whether anything was asked for yet. The page looks up the account first. */
  const hasAsked = ref(false)
  const playlistLoadError = ref('')
  const recommendPlaylists = ref<LX.Netease.Playlist[]>([])
  const homeRecommendation = shallowRef<LX.Netease.HomeRecommendation | null>(null)

  let shownPlaylistsKey = ''
  let activeAccountKey = accountKey.value
  let accountRevision = 0
  const loadRevisions = new Map<string, number>()
  const blockingLoadRevisions = new Map<string, number>()

  interface AccountRequestContext {
    accountKey: string | null
    accountRevision: number
    featureRevision: number
    homeRecommendationCacheKey: string
  }

  interface LoadRequestContext extends AccountRequestContext {
    loadRevision: number
    loadContextKey: string
    isExploreMode: boolean
    recommendPlaylistCacheKey: string
    scrollCacheKey: string
  }

  const accountCacheKey = computed(() => accountKey.value == null ? 'guest' : `user:${accountKey.value}`)
  const recommendPlaylistCacheKey = computed(() => `${isExploreMode.value ? 'explore' : 'home'}:${accountCacheKey.value}`)
  const homeRecommendationCacheKey = computed(() => {
    const dailySongCategoryTagKeys = appSetting['recommend.dailySongCategoryTagKeys']
    return `${accountCacheKey.value}:${JSON.stringify(dailySongCategoryTagKeys)}`
  })
  const scrollCacheKey = computed(() => {
    return `${recommendPlaylistCacheKey.value}:${homeRecommendationCacheKey.value}`
  })

  const getRecommendPlaylistCache = (key = recommendPlaylistCacheKey.value) => {
    const cache = recommendPlaylistCache.get(key)
    if (!cache || Date.now() - cache.updatedAt > RECOMMEND_CACHE_TTL) return null
    return cache.list
  }

  const setRecommendPlaylistCache = (list: LX.Netease.Playlist[], key = recommendPlaylistCacheKey.value) => {
    recommendPlaylistCache.set(key, {
      list,
      updatedAt: Date.now(),
    })
  }

  const getHomeRecommendationCache = (key = homeRecommendationCacheKey.value) => {
    const cache = homeRecommendationCache.get(key)
    if (!cache || Date.now() - cache.updatedAt > RECOMMEND_CACHE_TTL) return null
    return cache.data
  }

  const setHomeRecommendationCache = (data: LX.Netease.HomeRecommendation, key = homeRecommendationCacheKey.value) => {
    homeRecommendationCache.set(key, {
      data,
      updatedAt: Date.now(),
    })
  }

  const saveScrollPosition = () => {
    recommendScrollCache.set(scrollCacheKey.value, playlistScrollRef.value?.getScrollTop() ?? 0)
  }

  const restoreScrollPosition = async(key = scrollCacheKey.value, context?: LoadRequestContext) => {
    const scrollTop = recommendScrollCache.get(key) ?? 0
    await nextTick()
    if (!playlistScrollRef.value) return
    requestAnimationFrame(() => {
      if (context && !isCurrentRequest(context)) return
      playlistScrollRef.value?.scrollTo(scrollTop)
    })
  }

  const hasCoreHomeContent = (data: LX.Netease.HomeRecommendation | null) => {
    return (data?.radarPlaylists.length ?? 0) > 0 ||
      (data?.styleSongs.length ?? 0) > 0 ||
      (data?.dailySongCategoryPlaylists.length ?? 0) > 0 ||
      (data?.similarSongs.length ?? 0) > 0 ||
      (data?.recommendPlaylists.length ?? 0) > 0
  }

  const displayedPlaylists = computed(() => recommendPlaylists.value.slice(0, EXPLORE_PLAYLIST_LIMIT))
  const homeRadarPlaylists = computed(() => homeRecommendation.value?.radarPlaylists ?? [])
  const homeStyleSongsTitle = computed(() => homeRecommendation.value?.styleSongsTitle || '多元旋律之旅')
  const homeStyleSongs = computed(() => (homeRecommendation.value?.styleSongs ?? []).slice(0, HOME_SONG_LIMIT))
  const homeDailySongCategoryPlaylists = computed(() => homeRecommendation.value?.dailySongCategoryPlaylists ?? [])
  const homeSimilarSongs = computed(() => (homeRecommendation.value?.similarSongs ?? []).slice(0, HOME_SONG_LIMIT))
  const homeRecommendPlaylists = computed(() => homeRecommendation.value?.recommendPlaylists ?? [])
  const homeCharts = computed(() => homeRecommendation.value?.charts ?? [])
  const hasHomeContent = computed(() => {
    return !!(
      homeRadarPlaylists.value.length ||
      homeStyleSongs.value.length ||
      homeDailySongCategoryPlaylists.value.length ||
      homeSimilarSongs.value.length ||
      homeRecommendPlaylists.value.length ||
      homeCharts.value.length
    )
  })

  /** Whether there is content to show, and if not, why. */
  const contentStatus = computed((): 'ready' | 'loading' | 'failed' | 'empty' => {
    if (isExploreMode.value ? recommendPlaylists.value.length : hasHomeContent.value) return 'ready'
    if (isLoadingPlaylists.value || !hasAsked.value) return 'loading'
    return playlistLoadError.value ? 'failed' : 'empty'
  })

  const clearVisibleState = () => {
    recommendPlaylists.value = []
    homeRecommendation.value = null
    playlistLoadError.value = ''
    isLoadingPlaylists.value = false
    hasAsked.value = false
    for (const { isRefreshing, refreshError } of [styleSongsRefresh, similarSongsRefresh, recommendPlaylistsRefresh]) {
      isRefreshing.value = false
      refreshError.value = ''
    }
  }

  const handleAccountChange = () => {
    if (activeAccountKey == accountKey.value) return
    activeAccountKey = accountKey.value
    accountRevision++
    loadRevisions.clear()
    blockingLoadRevisions.clear()
    clearVisibleState()
  }

  const createAccountRequestContext = (): AccountRequestContext => {
    handleAccountChange()
    return {
      accountKey: accountKey.value,
      accountRevision,
      featureRevision: getRecommendationRevision('neteaseRecommend'),
      homeRecommendationCacheKey: homeRecommendationCacheKey.value,
    }
  }

  const createLoadRequestContext = (): LoadRequestContext => {
    const accountContext = createAccountRequestContext()
    const loadContextKey = scrollCacheKey.value
    return {
      ...accountContext,
      loadRevision: loadRevisions.get(loadContextKey) ?? 0,
      loadContextKey,
      isExploreMode: isExploreMode.value,
      recommendPlaylistCacheKey: recommendPlaylistCacheKey.value,
      scrollCacheKey: scrollCacheKey.value,
    }
  }

  const claimLoadRequest = (context: LoadRequestContext) => {
    const nextRevision = context.loadRevision + 1
    loadRevisions.set(context.loadContextKey, nextRevision)
    blockingLoadRevisions.set(context.loadContextKey, nextRevision)
    return { ...context, loadRevision: nextRevision }
  }

  const isCurrentAccountRequest = (context: AccountRequestContext) => {
    return context.accountKey == accountKey.value &&
      context.accountRevision == accountRevision &&
      // Requests still in flight after the page unmounts keep filling the shared cache,
      // unless recommendations were turned off meanwhile.
      isRecommendationRequestCurrent('neteaseRecommend', context.featureRevision)
  }

  const isCurrentRequestOwner = (context: LoadRequestContext) => {
    return isCurrentAccountRequest(context) &&
      context.loadRevision == (loadRevisions.get(context.loadContextKey) ?? 0)
  }

  const isCurrentRequest = (context: LoadRequestContext) => {
    return isCurrentRequestOwner(context) && context.loadContextKey == scrollCacheKey.value
  }

  const isContextLoading = (context: LoadRequestContext) => {
    return blockingLoadRevisions.get(context.loadContextKey) == context.loadRevision
  }

  const fetchBaseRecommendPlaylists = async(context: LoadRequestContext, forceRefresh = false) => {
    const cacheKey = context.recommendPlaylistCacheKey
    const cachedList = forceRefresh ? null : getRecommendPlaylistCache(cacheKey)
    if (cachedList) return cachedList

    const list = await getNeteaseRecommendPlaylists(
      context.isExploreMode ? EXPLORE_PLAYLIST_LIMIT : HOME_RECOMMEND_PLAYLIST_LIMIT,
      context.isExploreMode,
    )
    if (isCurrentRequestOwner(context)) setRecommendPlaylistCache(list, cacheKey)
    return list
  }

  const fetchHomeRecommendation = async(
    context: LoadRequestContext,
    forceRefresh = false,
    sections?: LX.Netease.HomeRecommendationParams['sections'],
  ) => {
    const cacheKey = context.homeRecommendationCacheKey
    const isFullHomeRequest = !sections?.length
    const cachedData = isFullHomeRequest && !forceRefresh ? getHomeRecommendationCache(cacheKey) : null
    if (cachedData) return cachedData

    const data = await getNeteaseHomeRecommendation({
      forceRefresh,
      playlistLimit: HOME_RECOMMEND_PLAYLIST_LIMIT,
      songLimit: HOME_SONG_LIMIT,
      sections,
    })
    if (isFullHomeRequest && isCurrentRequestOwner(context)) setHomeRecommendationCache(data, cacheKey)
    return data
  }

  const loadRecommendPlaylists = async(forceRefresh = false) => {
    if (!isEnabled()) return
    let context = createLoadRequestContext()
    const cachedList = forceRefresh ? null : getRecommendPlaylistCache(context.recommendPlaylistCacheKey)
    const cachedHome = forceRefresh || context.isExploreMode ? null : getHomeRecommendationCache(context.homeRecommendationCacheKey)
    // Home and the explore mode have playlists of their own.
    if (cachedList) recommendPlaylists.value = cachedList
    else if (shownPlaylistsKey != context.recommendPlaylistCacheKey) recommendPlaylists.value = []
    shownPlaylistsKey = context.recommendPlaylistCacheKey
    if (cachedHome) homeRecommendation.value = cachedHome
    hasAsked.value = true
    if (!forceRefresh && (context.isExploreMode ? !!cachedList : hasCoreHomeContent(cachedHome))) {
      isLoadingPlaylists.value = isContextLoading(context)
      await restoreScrollPosition(context.scrollCacheKey, context)
      return
    }

    context = claimLoadRequest(context)
    isLoadingPlaylists.value = true
    playlistLoadError.value = ''
    for (const { refreshError } of [styleSongsRefresh, similarSongsRefresh, recommendPlaylistsRefresh]) refreshError.value = ''

    // Of the request that has the content of the page. The others only add to it.
    let loadError: unknown = null
    const baseTask = fetchBaseRecommendPlaylists(context, forceRefresh)
      .then(list => {
        if (!isCurrentRequest(context)) return null
        recommendPlaylists.value = list
        return null
      }).catch(err => {
        if (context.isExploreMode) loadError = err
        else console.warn('Load recommended playlists failed:', err)
        return null
      })

    const homeTask = !context.isExploreMode
      ? fetchHomeRecommendation(context, forceRefresh, CORE_HOME_SECTIONS).then(data => {
        if (!isCurrentRequest(context)) return null
        const didMerge = mergeHomeRecommendation({
          radarPlaylists: data.radarPlaylists,
          styleSongsTitle: data.styleSongsTitle,
          styleSongs: data.styleSongs,
          dailySongCategoryPlaylists: data.dailySongCategoryPlaylists,
          similarSongs: data.similarSongs,
          recommendPlaylists: data.recommendPlaylists,
        }, context)
        if (didMerge) onHomeSongsUpdated()
        return null
      }).catch(err => {
        loadError = err
        return null
      })
      : Promise.resolve<LX.Netease.HomeRecommendation | null>(null)

    const chartTask = !context.isExploreMode
      ? fetchHomeRecommendation(context, forceRefresh, CHART_HOME_SECTIONS).then(data => {
        if (!isCurrentRequest(context)) return null
        mergeHomeRecommendation({ charts: data.charts }, context)
        return null
      }).catch(err => {
        if (isCurrentRequest(context)) console.warn('Load home charts failed:', err)
        return null
      })
      : Promise.resolve(null)

    const warmupTasks: Array<Promise<unknown>> = []
    if (!context.isExploreMode && isLoggedIn.value) {
      warmupTasks.push(loadDailyRecommendSongs(forceRefresh).catch(err => {
        console.warn('Load daily recommend failed:', err)
      }))
      warmupTasks.push(preparePrivateFmQueue(forceRefresh && !isPrivateFmMode.value).catch(err => {
        console.warn('Load private FM failed:', err)
      }))
    }

    try {
      const blockingTasks: Array<Promise<unknown>> = context.isExploreMode
        ? [baseTask]
        : [homeTask]
      const backgroundTasks = context.isExploreMode
        ? warmupTasks
        : [baseTask, chartTask, ...warmupTasks]

      await Promise.all(blockingTasks)
      void Promise.all(backgroundTasks)
      if (!isCurrentRequest(context)) return
      if (loadError) playlistLoadError.value = getErrorMessage(loadError)
      if (forceRefresh) {
        setTimeout(() => {
          playlistScrollRef.value?.scrollTo(0)
        })
      } else {
        await restoreScrollPosition(context.scrollCacheKey, context)
      }
    } finally {
      if (isContextLoading(context)) blockingLoadRevisions.delete(context.loadContextKey)
      if (isCurrentAccountRequest(context) && context.loadContextKey == scrollCacheKey.value) {
        isLoadingPlaylists.value = blockingLoadRevisions.has(context.loadContextKey)
      }
    }
  }

  const mergeHomeRecommendation = (
    partial: Partial<LX.Netease.HomeRecommendation>,
    context: AccountRequestContext,
  ) => {
    const loadContext = 'loadContextKey' in context ? context as LoadRequestContext : null
    if (loadContext ? !isCurrentRequestOwner(loadContext) : !isCurrentAccountRequest(context)) return false
    const isVisible = !loadContext || isCurrentRequest(loadContext)
    const currentData = loadContext
      ? getHomeRecommendationCache(context.homeRecommendationCacheKey) ?? (isVisible ? homeRecommendation.value : null)
      : homeRecommendation.value
    const nextData: LX.Netease.HomeRecommendation = {
      radarPlaylists: currentData?.radarPlaylists ?? [],
      styleSongsTitle: currentData?.styleSongsTitle ?? '',
      styleSongs: currentData?.styleSongs ?? [],
      dailySongCategoryPlaylists: currentData?.dailySongCategoryPlaylists ?? [],
      similarSongs: currentData?.similarSongs ?? [],
      recommendPlaylists: currentData?.recommendPlaylists ?? [],
      charts: currentData?.charts ?? [],
      ...partial,
    }
    setHomeRecommendationCache(nextData, context.homeRecommendationCacheKey)
    if (isVisible) homeRecommendation.value = nextData
    return isVisible
  }

  /** Loads one section again. What it had stays when that fails. */
  const createSectionRefresh = (
    section: 'styleSongs' | 'similarSongs' | 'recommendPlaylists',
    failure: string,
    getContent: (data: LX.Netease.HomeRecommendation) => Partial<LX.Netease.HomeRecommendation>,
  ) => {
    const isRefreshing = ref(false)
    const refreshError = ref('')
    const refresh = async() => {
      if (!isEnabled() || isRefreshing.value) return
      const context = createAccountRequestContext()
      isRefreshing.value = true
      refreshError.value = ''
      try {
        const data = await getNeteaseHomeRecommendation({
          forceRefresh: true,
          playlistLimit: HOME_RECOMMEND_PLAYLIST_LIMIT,
          songLimit: HOME_SONG_LIMIT,
          sections: [section],
        })
        if (mergeHomeRecommendation(getContent(data), context) && section == 'similarSongs') onHomeSongsUpdated()
      } catch (err) {
        console.warn(`Refresh ${section} failed:`, err)
        if (isCurrentAccountRequest(context)) refreshError.value = failure
      } finally {
        if (isCurrentAccountRequest(context)) isRefreshing.value = false
      }
    }
    return { isRefreshing, refreshError, refresh }
  }

  const styleSongsRefresh = createSectionRefresh('styleSongs', '风格推荐歌曲刷新失败', ({ styleSongsTitle, styleSongs }) => ({ styleSongsTitle, styleSongs }))
  const similarSongsRefresh = createSectionRefresh('similarSongs', '红心相似歌曲刷新失败', ({ similarSongs }) => ({ similarSongs }))
  const recommendPlaylistsRefresh = createSectionRefresh('recommendPlaylists', '推荐歌单刷新失败', ({ recommendPlaylists }) => ({ recommendPlaylists }))

  const isEnabled = useRecommendationPage('neteaseRecommend', () => {
    ++accountRevision
    loadRevisions.clear()
    blockingLoadRevisions.clear()
    clearVisibleState()
  }, () => {})

  return {
    isLoadingPlaylists,
    playlistLoadError,
    recommendPlaylists,
    displayedPlaylists,
    homeRadarPlaylists,
    homeStyleSongsTitle,
    homeStyleSongs,
    homeDailySongCategoryPlaylists,
    homeSimilarSongs,
    homeRecommendPlaylists,
    homeCharts,
    contentStatus,
    styleSongsRefresh,
    similarSongsRefresh,
    recommendPlaylistsRefresh,
    loadRecommendPlaylists,
    handleAccountChange,
    handleRefresh: async() => loadRecommendPlaylists(true),
    saveScrollPosition,
  }
}
