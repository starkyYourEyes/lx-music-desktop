type Provider = LX.PlatformPlaylistProvider
type LikedReport = LX.PlatformLiked.Report
type LikedFailure = LX.PlatformLiked.Failure
type Translate = (key: string, vars?: Record<string, string | number>) => string

const MAX_NAMES = 5
const platformNames: Record<Provider, string> = {
  netease: 'platform_playlist__provider_netease',
  qq_music: 'platform_playlist__provider_qq_music',
  kugou: 'platform_playlist__provider_kugou',
}
const actionKeys = { add: 'liked_sync_add_failed', remove: 'liked_sync_remove_failed' } as const

const formatNames = (failed: LikedFailure[], t: Translate) => {
  const names = failed.slice(0, MAX_NAMES).map(item => t('liked_sync_name', { name: item.song.name })).join(t('liked_sync_separator'))
  return failed.length > MAX_NAMES ? names + t('liked_sync_more', { count: failed.length - MAX_NAMES }) : names
}

export const formatLikedReports = (reports: LikedReport[], t: Translate): { title: string, message: string } => {
  const groups = new Map<string, LikedReport>()
  for (const report of reports) {
    const id = `${report.provider}:${report.action}`
    const group = groups.get(id)
    if (group) group.failed.push(...report.failed)
    else groups.set(id, { ...report, failed: [...report.failed] })
  }
  const lines = [...groups.values()].filter(group => group.failed.length).map(group => t(actionKeys[group.action], {
    platform: t(platformNames[group.provider]),
    names: formatNames(group.failed, t),
    error: group.failed[0].error,
  }))
  return { title: t('liked_sync_failed_title'), message: lines.join('\n') }
}

// 短时间内的报告合并成一个框；框还开着时来的报告等它关掉后再合并弹出，不叠加
export const createLikedReporter = (show: (title: string, message: string) => Promise<void>, t: Translate, windowMs = 800) => {
  const pending: LikedReport[] = []
  let timer: ReturnType<typeof setTimeout> | null = null
  let showing = false

  const schedule = () => {
    if (!showing && !timer && pending.length) timer = setTimeout(flush, windowMs)
  }
  const flush = () => {
    timer = null
    const { title, message } = formatLikedReports(pending.splice(0), t)
    showing = true
    void Promise.resolve().then(async() => { await show(title, message) }).catch(() => {}).finally(() => {
      showing = false
      schedule()
    })
  }

  return (report: LikedReport) => {
    if (!report.failed.length) return
    pending.push(report)
    schedule()
  }
}
