import { getNeteaseUserPlaylistPage } from '@common/platform-api/netease/endpoints'
import type { NeteaseClient } from '@common/platform-api/netease/request'
import { parseNeteaseUserPlaylistPage } from '@common/platform-api/netease/userPlaylists'
import { assertNeteaseResponse, callNetease } from './client'

const playlistError = 'Failed to load user playlists'
const pageLimit = 1000

export const createNeteaseUserPlaylistService = ({
  client,
  getCookie,
  getProfile,
}: {
  client: NeteaseClient
  getCookie: () => string
  getProfile: () => LX.Netease.Profile | null
}) => {
  const getUserPlaylists = async(kinds: readonly LX.PlatformPlaylistKind[] = ['created', 'collected']): Promise<LX.PlatformPlaylistSummary[]> => {
    if (!kinds.length) return []
    const cookie = getCookie()
    const profile = getProfile()
    if (!cookie || !profile) throw new Error('Not logged in')

    const accountKey = String(profile.userId)
    const playlistIds = new Set<string>()
    const playlists: LX.Netease.UserPlaylistSummary[] = []
    let offset = 0
    let hasMore = true

    while (hasMore) {
      const result = await callNetease(playlistError, () =>
        getNeteaseUserPlaylistPage(client, { uid: accountKey, limit: pageLimit, offset }, cookie))
      assertNeteaseResponse(result, playlistError, { requireCode: true })
      const { rows, more } = parseNeteaseUserPlaylistPage(result.body, accountKey, { aliases: true })
      if (!rows) throw new Error('Invalid user playlist response')
      const previousSize = playlistIds.size
      for (const playlist of rows) {
        if (!playlist || playlistIds.has(playlist.sourceListId)) continue
        playlistIds.add(playlist.sourceListId)
        if (kinds.includes(playlist.kind)) playlists.push(playlist)
      }

      offset += rows.length
      hasMore = more === true && rows.length > 0
      if (hasMore && playlistIds.size == previousSize) throw new Error('User playlist pagination did not advance')
    }

    return playlists
  }

  return { getUserPlaylists }
}
