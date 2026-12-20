type PlaybackSourceSetting = Pick<
LX.AppSetting,
'common.apiSource' | 'common.apiFallbackSources' | 'common.apiFallbackMode' | 'common.apiSourceByPlatform'
>

export const PLAYBACK_PLATFORMS: readonly LX.OnlineSource[] = ['kw', 'kg', 'tx', 'wy', 'mg']

export const getPlaybackPrimarySource = (
  setting: Pick<LX.AppSetting, 'common.apiSource'> & Partial<Pick<LX.AppSetting, 'common.apiSourceByPlatform'>>,
  platform?: LX.Source,
): string => {
  const apiId = platform && platform != 'local' && platform != 'webdav' && platform != 'mf'
    ? setting['common.apiSourceByPlatform']?.[platform]
    : undefined
  return typeof apiId == 'string' && apiId ? apiId : setting['common.apiSource']
}

export const normalizePlaybackSourceSetting = (
  setting: Partial<PlaybackSourceSetting>,
  availableApiIds?: ReadonlySet<string>,
): Pick<PlaybackSourceSetting, 'common.apiFallbackSources' | 'common.apiFallbackMode' | 'common.apiSourceByPlatform'> => {
  const primaryId = typeof setting['common.apiSource'] == 'string' ? setting['common.apiSource'] : ''
  const fallbackIds = Array.isArray(setting['common.apiFallbackSources'])
    ? setting['common.apiFallbackSources']
    : []
  const seen = new Set<string>()
  const normalizedIds: string[] = []
  for (const id of fallbackIds) {
    if (typeof id != 'string' || !id || id == primaryId || seen.has(id)) continue
    if (availableApiIds && !availableApiIds.has(id)) continue
    seen.add(id)
    normalizedIds.push(id)
  }
  const platformSources: PlaybackSourceSetting['common.apiSourceByPlatform'] = {}
  const configured = setting['common.apiSourceByPlatform']
  if (configured && typeof configured == 'object' && !Array.isArray(configured)) {
    for (const platform of PLAYBACK_PLATFORMS) {
      const id = configured[platform]
      if (typeof id != 'string' || !id || (availableApiIds && !availableApiIds.has(id))) continue
      platformSources[platform] = id
    }
  }
  return {
    'common.apiSourceByPlatform': platformSources,
    'common.apiFallbackSources': normalizedIds,
    'common.apiFallbackMode': 'serial',
  }
}

export const changePrimaryPlaybackSource = (
  setting: PlaybackSourceSetting,
  primaryId: string,
): PlaybackSourceSetting => ({
  'common.apiSource': primaryId,
  ...normalizePlaybackSourceSetting({ ...setting, 'common.apiSource': primaryId }),
})

export const addPlaybackFallback = (ids: readonly string[], apiId: string): string[] => (
  !apiId || ids.includes(apiId) ? [...ids] : [...ids, apiId]
)

export const movePlaybackFallback = (ids: readonly string[], apiId: string, offset: -1 | 1): string[] => {
  const next = [...ids]
  const index = next.indexOf(apiId)
  const target = index + offset
  if (index < 0 || target < 0 || target >= next.length) return next
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}

export const removePlaybackFallback = (ids: readonly string[], apiId: string): string[] => (
  ids.filter(id => id != apiId)
)

export const reconcilePlaybackSourceRegistry = (
  setting: PlaybackSourceSetting,
  builtinIds: readonly string[],
  customIds: readonly string[],
  authoritative: boolean,
) => normalizePlaybackSourceSetting(
  setting,
  authoritative ? new Set([...builtinIds, ...customIds]) : undefined,
)

export interface PlaybackSourceChoice {
  id: string
  disabled: boolean
}

export const getAddablePlaybackSources = <T extends PlaybackSourceChoice>(
  sources: readonly T[],
  primaryId: string,
  fallbackIds: readonly string[],
): T[] => {
  const selected = new Set(fallbackIds)
  return sources.filter(source => (
    !source.disabled && source.id != primaryId && !selected.has(source.id)
  ))
}
