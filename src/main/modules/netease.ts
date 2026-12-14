import { NETEASE_HOME_CHART_CONFIGS, buildNeteasePlaylistChart, parseNeteaseSalesChart } from '@common/platform-api/netease/charts'
import {
  createNeteaseDailyCategoryPlaylist,
  getDailySongCategoryTagKey,
  isNeteaseDailyCategoryDemoted,
  parseDailySongCategoryPlaylistId,
  parseNeteaseDailyCategorySongs,
  parseNeteaseDailySongCategories,
  parseNeteaseDailySongSeeds,
} from '@common/platform-api/netease/dailyCategory'
import { parseNeteaseDailySongs } from '@common/platform-api/netease/dailyRecommend'
import {
  NETEASE_HOMEPAGE_BATCH_API,
  NETEASE_PC_CUSTOMIZE_BATCH_API,
  NETEASE_SONG_DETAIL_LIMIT,
  createNeteaseHomepageBlockPageBatchEntry,
  createNeteasePcCustomizeBlockPageBatchEntry,
  formatNeteaseClientTime,
  getNeteaseBatch,
  getNeteaseDailyRcmdBlock,
  getNeteaseDailySongCategoryConfig,
  getNeteaseDailySongCategorySongs,
  getNeteaseHomepageBlockPage,
  getNeteasePersonalFm,
  getNeteasePersonalFmBySubMode,
  getNeteasePersonalizedNewSongs,
  getNeteasePersonalizedPlaylists,
  getNeteasePlaylistDetailV6,
  getNeteasePlaylistTrackIdsV3,
  getNeteaseRecommendResource,
  getNeteaseRecommendSongs,
  getNeteaseSongDetail,
  getNeteaseSongSaleBoard,
  getNeteaseToplistDetail,
  likeNeteaseSong as requestNeteaseLike,
  removeNeteasePlaylistTracksEapi,
  saveNeteaseDailySongCategoryTag,
  trashNeteasePersonalFmSongInBody,
} from '@common/platform-api/netease/endpoints'
import { neteaseFormatSpaced } from '@common/platform-api/netease/format'
import {
  NETEASE_HOME_BLOCK_CODES as HOME_BLOCK_CODES,
  collectNeteaseHomeSongs,
  findNeteaseHomeBlock,
  getNeteaseHomeBlockTitle,
  parseNeteaseBatchBlocks,
  parseNeteaseHomeBlocks,
  parseNeteaseHomePlaylistBlock,
} from '@common/platform-api/netease/homeBlocks'
import {
  NETEASE_FALLBACK_RADAR_PLAYLIST_IDS,
  applyNeteasePlaylistSummary,
  excludeNeteasePrivateRadar,
  mergeNeteasePlaylists,
  overrideNeteasePlaylistFromSummary,
  parseNeteasePersonalizedPlaylists,
  parseNeteasePlaylistSummary,
  parseNeteaseRecommendResource,
} from '@common/platform-api/netease/playlist'
import {
  assembleNeteasePlaylistTracks,
  getNeteaseMissingTrackIds,
  parseNeteasePlaylistDetail,
  parseNeteasePlaylistTrackIds,
} from '@common/platform-api/netease/playlistDetail'
import { parseNeteasePrivateFm, toNeteasePrivateFmSubModeRequest } from '@common/platform-api/netease/privateFm'
import type { NeteaseResponse } from '@common/platform-api/netease/request'
import { normalizeNeteaseSongs, parseNeteaseNewSongs, parseNeteaseSongDetail } from '@common/platform-api/netease/song'
import { createNeteaseAccountService } from './netease/account'
import { createNeteaseUserPlaylistService } from './netease/userPlaylists'
import {
  NETEASE_LONG_TIMEOUT_MS, assertNeteaseResponse, callNetease, neteaseClient, toNeteaseError,
} from './netease/client'
import { getFeatureMode } from '@common/performance/featurePolicy'
import { type OptionalResourceState, reportOptionalResourceState } from '@main/services/optionalResources'

let recommendationLoaded = false
let recommendationsInFlight = 0

const reportRecommendationState = (state: Partial<OptionalResourceState>) => {
  try {
    reportOptionalResourceState('neteaseRecommend', state)
  } catch {
    // A reporting failure must never interrupt a request or mask its error.
  }
}

export const prepareNeteaseRecommendation = () => {
  if (recommendationLoaded) return
  recommendationLoaded = true
  reportRecommendationState({
    loaded: true,
    restartRequired: getFeatureMode(global.lx.appSetting, 'neteaseRecommend') == 'off',
    error: undefined,
  })
}

const lenient = { requireCode: false }
const requestNetease = async(fallback: string, call: () => Promise<NeteaseResponse>, options = { requireCode: true }) => {
  const result = await callNetease(fallback, call)
  assertNeteaseResponse(result, fallback, options)
  return result
}

const requestRecommendation = async(...args: Parameters<typeof requestNetease>) => {
  prepareNeteaseRecommendation()
  if (++recommendationsInFlight == 1) reportRecommendationState({ active: true })
  try {
    return await requestNetease(...args)
  } finally {
    if (--recommendationsInFlight == 0) reportRecommendationState({ active: false })
  }
}

let accountService: ReturnType<typeof createNeteaseAccountService> | undefined
let userPlaylistService: ReturnType<typeof createNeteaseUserPlaylistService> | undefined

const getAccountService = () => {
  if (accountService) return accountService
  const accounts = global.lx.accountRepository
  if (accounts == null) throw new Error('Account repository has not been initialized')
  const musicUrlAuthorization = global.lx.musicUrlAuthorization
  if (musicUrlAuthorization == null) throw new Error('Music URL authorization has not been initialized')
  accountService = createNeteaseAccountService({
    accounts,
    client: neteaseClient,
    musicUrlAuthorization,
  })
  return accountService
}

const getAccountCookie = () => getAccountService().getCookie()

// Liked songs sync: identifies the stored login, or '' when logged out. It stays the same while a
// status refresh rewrites the cookie or fills in the profile, and never contains the cookie.
export const getNeteaseAccountIdentity = (): string => getAccountService().getAccountIdentity()
// The logged-in user id as the platform playlists use it (accountKey), or '' when it is not known.
export const getNeteaseAccountKey = (): string => {
  const account = getAccountService()
  const userId = account.getCookie() ? account.getProfile()?.userId : null
  return userId ? String(userId) : ''
}
// Whether the login of this identity was cleared because a status refresh found it expired.
export const isNeteaseLoginExpired = (identity: string): boolean => getAccountService().wasLoginExpired(identity)

const getUserPlaylistService = () => {
  if (userPlaylistService) return userPlaylistService
  const account = getAccountService()
  userPlaylistService = createNeteaseUserPlaylistService({
    client: neteaseClient,
    getCookie: account.getCookie,
    getProfile: account.getProfile,
  })
  return userPlaylistService
}

export const getAccountStatus = async(): Promise<LX.Netease.AccountStatus> => {
  return getAccountService().getAccountStatus()
}

export const createLoginQr = async(): Promise<LX.Netease.LoginQr> => getAccountService().createLoginQr()

export const checkLoginQr = async(key: string): Promise<LX.Netease.LoginQrCheck> => {
  return getAccountService().checkLoginQr(key)
}

export const logout = async() => getAccountService().logout()

export const getNeteaseUserPlaylists = async(kinds?: readonly LX.PlatformPlaylistKind[]): Promise<LX.PlatformPlaylistSummary[]> => {
  return getUserPlaylistService().getUserPlaylists(kinds)
}

const formatPlayCount = (count: unknown): string => {
  const value = Number(count)
  if (!Number.isFinite(value) || value <= 0) return ''
  if (value >= 100000000) return `${Math.floor(value / 10000000) / 10}亿`
  if (value >= 10000) return `${Math.floor(value / 1000) / 10}万`
  return String(Math.floor(value))
}

export const getRecommendSongs = async(): Promise<LX.Music.MusicInfoOnline[]> => {
  const cookie = getAccountCookie()
  if (!cookie) throw new Error('Not logged in')

  const result = await requestRecommendation('Failed to load recommendations', () => getNeteaseRecommendSongs(neteaseClient, cookie))
  return parseNeteaseDailySongs(result.body, neteaseFormatSpaced, { withRecommendTag: false })
}

export const getPrivateFmSongs = async(params: LX.Netease.PrivateFmParams = {}): Promise<LX.Music.MusicInfoOnline[]> => {
  const cookie = getAccountCookie()
  if (!cookie) throw new Error('Not logged in')

  const mode = params.mode ?? 'DEFAULT'
  const limit = Math.max(1, params.limit ?? 3)
  const result = await requestNetease('Failed to load private FM', () => mode == 'DEFAULT'
    ? getNeteasePersonalFm(neteaseClient, cookie)
    : getNeteasePersonalFmBySubMode(neteaseClient, { ...toNeteasePrivateFmSubModeRequest(mode), limit }, cookie), lenient)
  return parseNeteasePrivateFm(result.body, neteaseFormatSpaced)
}

const playlistDetailLimit = 1000

const getPlaylistTracks = async(trackIds: string[], tracks: unknown, privileges: unknown, cookie: string) => {
  const missingIds = getNeteaseMissingTrackIds(trackIds, tracks).filter(id => /^\d+$/.test(id))
  const detailSongs: unknown[] = []
  const detailPrivileges: unknown[] = []
  for (let index = 0; index < missingIds.length; index += NETEASE_SONG_DETAIL_LIMIT) {
    const chunk = missingIds.slice(index, index + NETEASE_SONG_DETAIL_LIMIT)
    const result = await requestNetease('Failed to load song details', () => getNeteaseSongDetail(neteaseClient, chunk, cookie))
    const detail = parseNeteaseSongDetail(result.body)
    detailSongs.push(...detail.songs)
    detailPrivileges.push(...detail.privileges)
  }
  return assembleNeteasePlaylistTracks({ trackIds, tracks, privileges, detailSongs, detailPrivileges }, neteaseFormatSpaced)
}

export const getDailySongCategories = async(): Promise<LX.Netease.DailySongCategory[]> => {
  const cookie = getAccountCookie()
  if (!cookie) throw new Error('Not logged in')

  const result = await requestNetease('Failed to load daily song categories', () => getNeteaseDailySongCategoryConfig(neteaseClient, cookie))
  return parseNeteaseDailySongCategories(result.body)
}

const getDailySongCategorySeedMap = async(cookie: string): Promise<Map<string, string>> => {
  const result = await requestNetease('Failed to load daily song category seeds', () =>
    getNeteaseDailyRcmdBlock(neteaseClient, formatNeteaseClientTime(new Date()), cookie), lenient).catch(() => null)
  return parseNeteaseDailySongSeeds(result?.body)
}

const getDailySongCategorySongs = async(
  tag: LX.Netease.DailySongTag,
  cookie: string,
  seedMap?: Map<string, string>,
) => {
  const songId = seedMap?.get(getDailySongCategoryTagKey(tag.categoryId, tag.tagId)) ?? ''
  if (!songId) return getSavedDailySongCategorySongs(tag, cookie)

  const { categoryId, tagId } = tag
  const result = await requestNetease('Failed to load daily song category songs', () =>
    getNeteaseDailySongCategorySongs(neteaseClient, { categoryId, tagId, songId }, cookie))

  if (isNeteaseDailyCategoryDemoted(result.body)) return getSavedDailySongCategorySongs(tag, cookie)
  return parseNeteaseDailyCategorySongs(result.body, neteaseFormatSpaced, { withRecommendTag: false })
}

const saveDailySongCategoryTag = async(tag: LX.Netease.DailySongTag, cookie: string) => {
  await requestNetease('Failed to save daily song category tag', () => saveNeteaseDailySongCategoryTag(neteaseClient, tag, cookie))
}

const getSavedDailySongCategorySongs = async(
  tag: LX.Netease.DailySongTag,
  cookie: string,
) => {
  await saveDailySongCategoryTag(tag, cookie)
  const result = await requestNetease('Failed to load daily song category songs', () =>
    getNeteaseDailySongCategorySongs(neteaseClient, undefined, cookie))
  if (isNeteaseDailyCategoryDemoted(result.body)) throw new Error('Daily song category returned demoted songs')
  return parseNeteaseDailyCategorySongs(result.body, neteaseFormatSpaced, { withRecommendTag: false })
}

const getDefaultDailySongCategoryTagKeys = (categories: LX.Netease.DailySongCategory[]) => {
  return (categories[0]?.tags ?? []).slice(0, 6).map(tag => getDailySongCategoryTagKey(tag.categoryId, tag.tagId))
}

const resolveDailySongCategoryTags = (
  categories: LX.Netease.DailySongCategory[],
  selectedTagKeys: LX.AppSetting['recommend.dailySongCategoryTagKeys'] = global.lx.appSetting['recommend.dailySongCategoryTagKeys'],
) => {
  const tagMap = new Map<string, LX.Netease.DailySongTag>()
  for (const category of categories) {
    for (const tag of category.tags) {
      tagMap.set(getDailySongCategoryTagKey(category.categoryId, tag.tagId), tag)
    }
  }

  const tagKeys = Array.isArray(selectedTagKeys)
    ? selectedTagKeys
    : getDefaultDailySongCategoryTagKeys(categories)

  return tagKeys
    .map(key => tagMap.get(key))
    .filter((tag: LX.Netease.DailySongTag | undefined): tag is LX.Netease.DailySongTag => !!tag)
}

const getDailySongCategoryPlaylists = async(): Promise<LX.Netease.Playlist[]> => {
  const cookie = getAccountCookie()
  if (!cookie) return []

  const categories = await getDailySongCategories().catch(() => [])
  const tags = resolveDailySongCategoryTags(categories)
  if (!tags.length) return []

  const seedMap = await getDailySongCategorySeedMap(cookie).catch(() => new Map<string, string>())
  const playlists: LX.Netease.Playlist[] = []
  for (const tag of tags) {
    const songs = await getDailySongCategorySongs(tag, cookie, seedMap).catch(() => [])
    const { categoryId, categoryName, tagId, tagName } = tag
    const playlist = createNeteaseDailyCategoryPlaylist({ categoryId, categoryName }, { tagId, tagName }, songs)
    if (playlist) playlists.push(playlist)
  }

  return playlists
}

const getDailySongCategoryPlaylistDetail = async(id: string, page = 1): Promise<LX.Netease.PlaylistDetailInfo> => {
  const cookie = getAccountCookie()
  if (!cookie) throw new Error('Not logged in')

  const parsedId = parseDailySongCategoryPlaylistId(id)
  if (!parsedId) throw new Error('Invalid daily song category playlist')

  const categories = await getDailySongCategories()
  const tag = resolveDailySongCategoryTags(categories, [getDailySongCategoryTagKey(parsedId.categoryId, parsedId.tagId)])[0]
  if (!tag) throw new Error('Daily song category tag not found')

  const seedMap = await getDailySongCategorySeedMap(cookie).catch(() => new Map<string, string>())
  const list = await getDailySongCategorySongs(tag, cookie, seedMap)
  const safePage = Math.max(1, page)
  const rangeStart = (safePage - 1) * playlistDetailLimit
  const img = list[0]?.meta?.picUrl ?? ''

  return {
    list: list.slice(rangeStart, playlistDetailLimit * safePage),
    page: safePage,
    limit: playlistDetailLimit,
    total: list.length,
    source: 'wy',
    desc: tag.categoryName,
    key: null,
    id,
    info: {
      play_count: '每日更新',
      name: `${tag.tagName}日推`,
      img,
      desc: tag.categoryName,
      author: tag.categoryName,
    },
    noItemLabel: '',
  }
}

const requestPlaylistDetailV6 = async(id: string, cookie: string, options?: { requireCode: boolean }) =>
  requestNetease('Failed to load playlist detail', () =>
    getNeteasePlaylistDetailV6(neteaseClient, id, cookie, { timeoutMs: NETEASE_LONG_TIMEOUT_MS }), options)

const requestPlaylistDetail = async(id: string, cookie: string) => {
  const result = await requestPlaylistDetailV6(id, cookie)
  const detail = parseNeteasePlaylistDetail(result.body)
  if (!detail.exists) throw new Error('Playlist not found')
  return { body: result.body, detail }
}

export const getRecommendPlaylistDetail = async(id: string, page = 1): Promise<LX.Netease.PlaylistDetailInfo> => {
  const cookie = getAccountCookie()
  if (!cookie) throw new Error('Not logged in')

  if (parseDailySongCategoryPlaylistId(id)) return getDailySongCategoryPlaylistDetail(id, page)

  const { body, detail } = await requestPlaylistDetail(id, cookie)
  const list = await getPlaylistTracks(detail.assemblyTrackIds, detail.tracks, detail.privileges, cookie)
  const normalizedPlaylist = parseNeteasePlaylistSummary(body, formatPlayCount)
  const safePage = Math.max(1, page)
  const rangeStart = (safePage - 1) * playlistDetailLimit

  return {
    list: list.slice(rangeStart, playlistDetailLimit * safePage),
    page: safePage,
    limit: playlistDetailLimit,
    total: list.length,
    source: 'wy',
    desc: detail.description ?? null,
    key: null,
    id: String(id),
    info: {
      play_count: normalizedPlaylist?.play_count ?? '',
      name: normalizedPlaylist?.name ?? detail.name ?? '',
      img: normalizedPlaylist?.img ?? detail.coverImgUrl ?? '',
      desc: normalizedPlaylist?.desc ?? detail.description ?? null,
      author: normalizedPlaylist?.author ?? detail.creatorNickname ?? '',
    },
    noItemLabel: '',
  }
}

// One page of a playlist in platform order: only this page's missing song details are requested.
export const getNeteasePlaylistPage = async(id: string, page: number, limit: number): Promise<{ list: LX.Music.MusicInfoOnline[], total: number }> => {
  const cookie = getAccountCookie()
  if (!cookie) throw new Error('Not logged in')

  const { detail } = await requestPlaylistDetail(id, cookie)
  const { assemblyTrackIds: trackIds, privileges } = detail
  const start = (Math.max(1, page) - 1) * limit
  if (!trackIds.length) {
    const tracks: unknown[] = Array.isArray(detail.tracks) ? detail.tracks : []
    return { list: await getPlaylistTracks([], tracks.slice(start, start + limit), privileges, cookie), total: tracks.length }
  }
  const pageIds = trackIds.slice(start, start + limit)
  if (!pageIds.length) return { list: [], total: trackIds.length }
  return { list: await getPlaylistTracks(pageIds, detail.tracks, privileges, cookie), total: trackIds.length }
}

// Every track id of a playlist in platform order from one request, without song details.
export const getNeteasePlaylistTrackIds = async(id: string): Promise<string[]> => {
  const cookie = getAccountCookie()
  if (!cookie) throw new Error('Not logged in')

  const fallback = 'Failed to load playlist track ids'
  const result = await requestNetease(fallback, () => getNeteasePlaylistTrackIdsV3(neteaseClient, id, cookie))
  try {
    return parseNeteasePlaylistTrackIds(result.body, { strict: true })
  } catch (error) {
    // Strict parser errors carry the desktop message on the error itself.
    throw toNeteaseError(error, error instanceof Error ? error.message : fallback)
  }
}

const specialPlaylistIds = new Set(['3136952023', '2829883282', '2829816518', '2829896389'])

const getPlaylistSummary = async(id: string, cookie: string): Promise<LX.Netease.Playlist | null> => {
  const result = await requestPlaylistDetailV6(id, cookie, lenient).catch(() => null)
  return parseNeteasePlaylistSummary(result?.body, formatPlayCount)
}

const replaceSpecialRecommendResult = async(playlists: LX.Netease.Playlist[], cookie: string) => {
  return Promise.all(playlists.map(async playlist => {
    if (!specialPlaylistIds.has(playlist.id)) return playlist
    return overrideNeteasePlaylistFromSummary(playlist, await getPlaylistSummary(playlist.id, cookie))
  }))
}

const getHomeBlock = (blocks: unknown[], blockCode: string) => {
  return findNeteaseHomeBlock(blocks, blockCode, { matchShowType: true })
}

const getHomeBlockTitle = (blocks: unknown[], blockCode: string) => {
  return getNeteaseHomeBlockTitle(getHomeBlock(blocks, blockCode), { fallbacks: 'all' })
}

const parseHomepagePlaylistBlock = (blocks: unknown[], blockCode: string, limit: number): LX.Netease.Playlist[] => {
  const block = getHomeBlock(blocks, blockCode)
  return parseNeteaseHomePlaylistBlock(block, formatPlayCount, { requireImage: true, inheritCreative: true }).slice(0, limit)
}

const getHomepageBlocks = async(cookie: string, refresh: boolean, blockCodes: string[]) => {
  const result = await requestRecommendation('Failed to load homepage blocks', () =>
    getNeteaseHomepageBlockPage(neteaseClient, { blockCodes, refresh }, cookie))
  return parseNeteaseHomeBlocks(result.body)
}

const homepageBatchError = 'Failed to load homepage batch blocks'
const pcCustomizeBatchError = 'Failed to load pc customize batch blocks'

// The outer response was already checked. Each sub-response can also omit its code.
const parseBatchBlocks = (result: NeteaseResponse, apiPath: string, fallback: string): unknown[] => {
  try {
    return parseNeteaseBatchBlocks(result.body, apiPath, fallback)
  } catch (error) {
    throw toNeteaseError(error, fallback)
  }
}

const getHomepageBatchBlocks = async(cookie: string, refresh: boolean, blockCodes: string[]) => {
  const result = await requestRecommendation(homepageBatchError, () => getNeteaseBatch(neteaseClient, {
    [NETEASE_HOMEPAGE_BATCH_API]: createNeteaseHomepageBlockPageBatchEntry(blockCodes, refresh),
  }, cookie), lenient)
  return parseBatchBlocks(result, NETEASE_HOMEPAGE_BATCH_API, homepageBatchError)
}

const getHomeBatchBlocks = async(
  cookie: string,
  forceRefresh = false,
  blockCodes: string[] = [],
  includePcCustomize = false,
) => {
  const query: Record<string, string> = {}
  if (blockCodes.length) query[NETEASE_HOMEPAGE_BATCH_API] = createNeteaseHomepageBlockPageBatchEntry(blockCodes, forceRefresh)
  if (includePcCustomize) query[NETEASE_PC_CUSTOMIZE_BATCH_API] = createNeteasePcCustomizeBlockPageBatchEntry(forceRefresh)

  const result = await requestRecommendation(blockCodes.length ? homepageBatchError : pcCustomizeBatchError, () =>
    getNeteaseBatch(neteaseClient, query, cookie), lenient)
  let homepageBlocks: unknown[] = []
  let pcCustomizeBlocks: unknown[] = []

  if (blockCodes.length) {
    try {
      homepageBlocks = parseBatchBlocks(result, NETEASE_HOMEPAGE_BATCH_API, homepageBatchError)
    } catch {
      homepageBlocks = []
    }
  }

  if (includePcCustomize) {
    try {
      pcCustomizeBlocks = parseBatchBlocks(result, NETEASE_PC_CUSTOMIZE_BATCH_API, pcCustomizeBatchError)
    } catch {
      pcCustomizeBlocks = []
    }
  }

  return {
    homepageBlocks,
    pcCustomizeBlocks,
  }
}

const getPcCustomizeBatchBlocks = async(cookie: string, refresh: boolean, showType: string) => {
  const result = await requestRecommendation(pcCustomizeBatchError, () => getNeteaseBatch(neteaseClient, {
    [NETEASE_PC_CUSTOMIZE_BATCH_API]: createNeteasePcCustomizeBlockPageBatchEntry(refresh, showType),
  }, cookie), lenient)
  return parseBatchBlocks(result, NETEASE_PC_CUSTOMIZE_BATCH_API, pcCustomizeBatchError)
}

const parsePcCustomizePlaylistBlock = async(
  blocks: unknown[],
  blockCode: string,
  limit: number,
  cookie: string,
): Promise<LX.Netease.Playlist[]> => {
  const block = getHomeBlock(blocks, blockCode)
  const playlists = parseNeteaseHomePlaylistBlock(block, formatPlayCount, { requireImage: false, inheritCreative: true }).slice(0, limit)
  return Promise.all(playlists.map(async playlist => {
    if (playlist.name && playlist.img) return playlist
    return applyNeteasePlaylistSummary(playlist, await getPlaylistSummary(playlist.id, cookie))
  }))
}

const getFallbackRadarPlaylists = async(cookie: string): Promise<LX.Netease.Playlist[]> => {
  const playlists = await Promise.all(NETEASE_FALLBACK_RADAR_PLAYLIST_IDS.map(async id => getPlaylistSummary(id, cookie)))
  return playlists.filter((playlist: LX.Netease.Playlist | null): playlist is LX.Netease.Playlist => !!playlist)
}

const getHomeRadarPlaylists = async(
  blocks: unknown[],
  cookie: string,
  limit: number,
  forceRefresh = false,
): Promise<LX.Netease.Playlist[]> => {
  let radarPlaylists = await parsePcCustomizePlaylistBlock(blocks, HOME_BLOCK_CODES.radarPlaylists, limit, cookie)
  if (!radarPlaylists.length) {
    const pcCustomizeBlocks = await getPcCustomizeBatchBlocks(cookie, forceRefresh, HOME_BLOCK_CODES.radarPlaylists).catch(() => [])
    radarPlaylists = await parsePcCustomizePlaylistBlock(pcCustomizeBlocks, HOME_BLOCK_CODES.radarPlaylists, limit, cookie)
  }
  if (!radarPlaylists.length) {
    const radarBlocks = await getHomepageBlocks(cookie, forceRefresh, [HOME_BLOCK_CODES.legacyRadarPlaylists]).catch(() => [])
    radarPlaylists = parseHomepagePlaylistBlock(radarBlocks, HOME_BLOCK_CODES.legacyRadarPlaylists, limit)
  }
  if (!radarPlaylists.length) return getFallbackRadarPlaylists(cookie)
  return radarPlaylists
}

const parseHomepageSongBlock = (blocks: unknown[], blockCode: string, limit: number): LX.Music.MusicInfoOnline[] => {
  return collectNeteaseHomeSongs(getHomeBlock(blocks, blockCode), neteaseFormatSpaced, { inheritCreative: true, limit })
}

const getHomeStyleSongs = async(
  blocks: unknown[],
  cookie: string,
  limit: number,
  forceRefresh = false,
): Promise<{ title: string, songs: LX.Music.MusicInfoOnline[] }> => {
  let title = getHomeBlockTitle(blocks, HOME_BLOCK_CODES.styleSongs)
  let songs = parseHomepageSongBlock(blocks, HOME_BLOCK_CODES.styleSongs, limit)

  if (!songs.length) {
    const styleSongBlocks = await getHomepageBatchBlocks(cookie, forceRefresh, [HOME_BLOCK_CODES.styleSongs]).catch(() => [])
    title ||= getHomeBlockTitle(styleSongBlocks, HOME_BLOCK_CODES.styleSongs)
    songs = parseHomepageSongBlock(styleSongBlocks, HOME_BLOCK_CODES.styleSongs, limit)
  }
  if (!songs.length) {
    const styleSongBlocks = await getHomepageBlocks(cookie, forceRefresh, [HOME_BLOCK_CODES.styleSongs]).catch(() => [])
    title ||= getHomeBlockTitle(styleSongBlocks, HOME_BLOCK_CODES.styleSongs)
    songs = parseHomepageSongBlock(styleSongBlocks, HOME_BLOCK_CODES.styleSongs, limit)
  }

  return {
    title: title || '多元旋律之旅',
    songs,
  }
}

const getPersonalizedNewSongs = async(cookie: string, limit: number): Promise<LX.Music.MusicInfoOnline[]> => {
  const result = await requestRecommendation('Failed to load new songs', () => getNeteasePersonalizedNewSongs(neteaseClient, limit, cookie))
  return parseNeteaseNewSongs(result.body, neteaseFormatSpaced, limit)
}

const getHomeSimilarSongs = async(blocks: unknown[], cookie: string, limit: number, forceRefresh = false): Promise<LX.Music.MusicInfoOnline[]> => {
  let blockSongs = parseHomepageSongBlock(blocks, HOME_BLOCK_CODES.similarSongs, limit)
  if (!blockSongs.length) {
    const redSongBlocks = await getHomepageBatchBlocks(cookie, forceRefresh, [HOME_BLOCK_CODES.similarSongs]).catch(() => [])
    blockSongs = parseHomepageSongBlock(redSongBlocks, HOME_BLOCK_CODES.similarSongs, limit)
  }
  if (!blockSongs.length) {
    const redSongBlocks = await getHomepageBlocks(cookie, forceRefresh, [HOME_BLOCK_CODES.similarSongs]).catch(() => [])
    blockSongs = parseHomepageSongBlock(redSongBlocks, HOME_BLOCK_CODES.similarSongs, limit)
  }
  if (blockSongs.length) return blockSongs

  if (cookie) {
    const dailySongs = await getRecommendSongs().catch(() => [])
    if (dailySongs.length) return dailySongs.slice(0, limit)
  }

  return getPersonalizedNewSongs(cookie, limit).catch(() => [])
}

const getHomeRecommendPlaylists = async(
  blocks: unknown[],
  cookie: string,
  limit: number,
  forceRefresh = false,
): Promise<LX.Netease.Playlist[]> => {
  let recommendPlaylists = parseHomepagePlaylistBlock(blocks, HOME_BLOCK_CODES.legacyRecommendPlaylists, limit)
  if (!recommendPlaylists.length) {
    const recommendBlocks = await getHomepageBatchBlocks(cookie, forceRefresh, [HOME_BLOCK_CODES.legacyRecommendPlaylists]).catch(() => [])
    recommendPlaylists = parseHomepagePlaylistBlock(recommendBlocks, HOME_BLOCK_CODES.legacyRecommendPlaylists, limit)
  }
  if (!recommendPlaylists.length) {
    const fallbackBlocks = await getHomepageBlocks(cookie, forceRefresh, [HOME_BLOCK_CODES.legacyRecommendPlaylists]).catch(() => [])
    recommendPlaylists = parseHomepagePlaylistBlock(fallbackBlocks, HOME_BLOCK_CODES.legacyRecommendPlaylists, limit)
  }
  if (recommendPlaylists.length) return recommendPlaylists

  return getRecommendPlaylists(limit, true).catch(() => [])
}

const getPlaylistChart = async(
  config: typeof NETEASE_HOME_CHART_CONFIGS[number],
  cookie: string,
  toplistMap: Map<string, any>,
): Promise<LX.Netease.HomeChart | null> => {
  const meta = toplistMap.get(config.id)
  const result = await requestPlaylistDetailV6(config.id, cookie, lenient).catch(() => null)

  const detail = parseNeteasePlaylistDetail(result?.body)
  const tracks = Array.isArray(detail.tracks) ? detail.tracks.slice(0, 3) : []
  return buildNeteasePlaylistChart({
    config,
    toplistRow: meta,
    playlist: parseNeteasePlaylistSummary(result?.body, formatPlayCount),
    playlistUpdateFrequency: detail.updateFrequency,
    songs: normalizeNeteaseSongs(tracks, detail.privileges, neteaseFormatSpaced),
  }, formatPlayCount)
}

const getSalesChart = async(cookie: string): Promise<LX.Netease.HomeChart | null> => {
  const result = await requestRecommendation('Failed to load sales chart', () => getNeteaseSongSaleBoard(neteaseClient, cookie), lenient).catch(() => null)
  return parseNeteaseSalesChart(result?.body)
}

const getHomeCharts = async(cookie: string): Promise<LX.Netease.HomeChart[]> => {
  const toplistResult = await requestRecommendation('Failed to load charts', () => getNeteaseToplistDetail(neteaseClient, cookie), lenient).catch(() => null)
  const toplistMap = new Map<string, any>()
  for (const chart of toplistResult?.body?.list ?? []) {
    if (chart?.id == null) continue
    toplistMap.set(String(chart.id), chart)
  }

  const [playlistCharts, salesChart] = await Promise.all([
    Promise.all(NETEASE_HOME_CHART_CONFIGS.map(async config => getPlaylistChart(config, cookie, toplistMap))),
    getSalesChart(cookie),
  ])

  return [
    ...playlistCharts,
    salesChart,
  ].filter((chart: LX.Netease.HomeChart | null): chart is LX.Netease.HomeChart => !!chart)
}

export const getRecommendPlaylists = async(limit = 10, removePrivateRecommend = false): Promise<LX.Netease.Playlist[]> => {
  const cookie = getAccountCookie()

  if (!cookie) {
    const result = await requestRecommendation('Failed to load playlists', () => getNeteasePersonalizedPlaylists(neteaseClient, limit, ''))
    return parseNeteasePersonalizedPlaylists(result.body, formatPlayCount).slice(0, limit)
  }

  const [dailyResult, publicResult] = await Promise.all([
    requestRecommendation('Failed to load playlists', () => getNeteaseRecommendResource(neteaseClient, Date.now(), cookie), lenient).catch(() => null),
    requestRecommendation('Failed to load playlists', () => getNeteasePersonalizedPlaylists(neteaseClient, limit, cookie)),
  ])

  let dailyRecommend = parseNeteaseRecommendResource(dailyResult?.body, formatPlayCount)
  if (removePrivateRecommend) dailyRecommend = dailyRecommend.slice(1)
  dailyRecommend = await replaceSpecialRecommendResult(dailyRecommend, cookie)

  return mergeNeteasePlaylists(
    dailyRecommend,
    excludeNeteasePrivateRadar(parseNeteasePersonalizedPlaylists(publicResult.body, formatPlayCount)),
  ).slice(0, limit)
}

export const getHomeRecommendation = async(params: LX.Netease.HomeRecommendationParams = {}): Promise<LX.Netease.HomeRecommendation> => {
  const cookie = getAccountCookie()
  const sectionSet = new Set(params.sections ?? ['radarPlaylists', 'styleSongs', 'dailySongCategories', 'similarSongs', 'recommendPlaylists', 'charts'])
  const needRadarPlaylists = sectionSet.has('radarPlaylists')
  const needStyleSongs = sectionSet.has('styleSongs')
  const needDailySongCategories = sectionSet.has('dailySongCategories')
  const needSimilarSongs = sectionSet.has('similarSongs')
  const needRecommendPlaylists = sectionSet.has('recommendPlaylists')
  const needCharts = sectionSet.has('charts')
  const blockCodes: string[] = []
  if (needStyleSongs) blockCodes.push(HOME_BLOCK_CODES.styleSongs)
  if (needSimilarSongs) blockCodes.push(HOME_BLOCK_CODES.similarSongs)
  if (needRecommendPlaylists) blockCodes.push(HOME_BLOCK_CODES.legacyRecommendPlaylists)
  const playlistLimit = Math.max(6, params.playlistLimit ?? 12)
  const songLimit = Math.max(6, params.songLimit ?? 12)
  const batchResult = blockCodes.length || needRadarPlaylists
    ? await getHomeBatchBlocks(
      cookie,
      !!params.forceRefresh,
      blockCodes,
      needRadarPlaylists,
    ).catch(() => ({ homepageBlocks: [], pcCustomizeBlocks: [] }))
    : { homepageBlocks: [], pcCustomizeBlocks: [] }

  const [radarPlaylists, styleSongSection, dailySongCategoryPlaylists, recommendPlaylists, similarSongs, charts] = await Promise.all([
    needRadarPlaylists
      ? getHomeRadarPlaylists(batchResult.pcCustomizeBlocks, cookie, playlistLimit, !!params.forceRefresh)
      : Promise.resolve<LX.Netease.Playlist[]>([]),
    needStyleSongs
      ? getHomeStyleSongs(batchResult.homepageBlocks, cookie, songLimit, !!params.forceRefresh)
      : Promise.resolve({ title: '', songs: [] as LX.Music.MusicInfoOnline[] }),
    needDailySongCategories
      ? getDailySongCategoryPlaylists().catch(() => [])
      : Promise.resolve<LX.Netease.Playlist[]>([]),
    needRecommendPlaylists
      ? getHomeRecommendPlaylists(batchResult.homepageBlocks, cookie, playlistLimit, !!params.forceRefresh)
      : Promise.resolve<LX.Netease.Playlist[]>([]),
    needSimilarSongs
      ? getHomeSimilarSongs(batchResult.homepageBlocks, cookie, songLimit, !!params.forceRefresh)
      : Promise.resolve<LX.Music.MusicInfoOnline[]>([]),
    needCharts
      ? getHomeCharts(cookie).catch(() => [])
      : Promise.resolve<LX.Netease.HomeChart[]>([]),
  ])

  return {
    radarPlaylists,
    styleSongsTitle: styleSongSection.title,
    styleSongs: styleSongSection.songs,
    dailySongCategoryPlaylists,
    similarSongs,
    recommendPlaylists,
    charts,
  }
}

export const likeNeteaseSong = async(musicInfo: LX.Music.MusicInfo) => {
  const cookie = getAccountCookie()
  if (!cookie) throw new Error('Not logged in')
  const songId = String(musicInfo.meta.songId || musicInfo.id).replace(/^wy_/, '')
  if (!/^\d+$/.test(songId)) throw new Error('Missing NetEase song id')

  await requestNetease('Failed to like song', () => requestNeteaseLike(neteaseClient, { trackId: songId, like: true }, cookie))
}

// radio/like with like=false answers 200 but keeps the song, so removal edits the playlist itself.
export const removeNeteasePlaylistTracks = async(pid: string, songIds: string[]) => {
  const cookie = getAccountCookie()
  if (!cookie) throw new Error('Not logged in')

  const fallback = 'Failed to remove songs from playlist'
  const result = await removeNeteasePlaylistTracksEapi(neteaseClient, { pid, ids: songIds }, cookie).catch((error: unknown) => {
    throw toNeteaseError(error, fallback)
  })
  assertNeteaseResponse(result, fallback, { requireCode: true })
}

export const trashPrivateFmMusic = async({ musicInfo, time = 25 }: LX.Netease.PrivateFmTrashParams) => {
  const cookie = getAccountCookie()
  if (!cookie || musicInfo.source != 'wy') return
  const songId = musicInfo.meta.songId ?? musicInfo.id?.replace(/^wy_/, '')
  if (!songId) throw new Error('Missing NetEase song id')

  await requestNetease('Failed to reduce private FM recommendation', () =>
    trashNeteasePersonalFmSongInBody(neteaseClient, { songId, time }, cookie), lenient)
}
