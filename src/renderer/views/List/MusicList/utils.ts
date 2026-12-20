import { encodePath } from '@common/utils/common'

export interface PlaylistTrackEntry {
  item: LX.Music.MusicInfo
  originalIndex: number
}

export const buildCoverUrl = (coverUrl?: string | null): string => {
  if (!coverUrl) return ''
  const trimmed = coverUrl.trim()
  if (!trimmed || trimmed.startsWith('webdav:')) return ''
  if (/^(https?:|file:|data:)/.test(trimmed)) return trimmed
  return `file:///${encodePath(trimmed)}`
}

export const filterPlaylistTracks = (
  list: readonly LX.Music.MusicInfo[],
  keyword: string,
): PlaylistTrackEntry[] => {
  const normalized = keyword.trim().toLowerCase()
  if (!normalized) {
    return list.map((item, originalIndex) => ({ item, originalIndex }))
  }
  const tokens = normalized.split(/\s+/).filter(Boolean)
  const result: PlaylistTrackEntry[] = []
  for (let originalIndex = 0; originalIndex < list.length; originalIndex++) {
    const item = list[originalIndex]
    const haystack = `${item.name ?? ''}\0${item.singer ?? ''}\0${item.meta?.albumName ?? ''}`.toLowerCase()
    if (tokens.every(token => haystack.includes(token))) {
      result.push({ item, originalIndex })
    }
  }
  return result
}

export const parsePlatformPlaylistIdentity = (
  listId: string,
): { provider: LX.PlatformPlaylistProvider, kind: LX.PlatformPlaylistKind } | null => {
  const match = /^platform:(netease|qq_music|kugou):[^:]+:(created|collected):/.exec(listId)
  if (!match) return null
  return {
    provider: match[1] as LX.PlatformPlaylistProvider,
    kind: match[2] as LX.PlatformPlaylistKind,
  }
}

export const calculateCenteredScrollOffset = (
  containerHeight: number | undefined,
  itemHeight: number,
): number => {
  if (!Number.isFinite(containerHeight) || !containerHeight || containerHeight <= itemHeight) return -150
  return -Math.max(0, Math.round((containerHeight - itemHeight) / 2))
}
