// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import type { MusicInfoWy } from '../types'
import type { NeteaseFormat } from './format'
import { normalizeNeteaseSongs } from './song'
import type { NeteaseDailySongCategory, NeteasePlaylist } from './types'
import { asObject, asObjectArray, asOptionalObject } from './value'

export const DAILY_SONG_CATEGORY_TAG_KEY_SEPARATOR = ':'
export const DAILY_SONG_CATEGORY_PLAYLIST_ID_PREFIX = 'daily_song_category'

export const getDailySongCategoryTagKey = (categoryId: string | number, tagId: string | number) => {
  return `${categoryId}${DAILY_SONG_CATEGORY_TAG_KEY_SEPARATOR}${tagId}`
}

export const parseDailySongCategoryTagKey = (key: string) => {
  const [categoryId, tagId] = String(key).split(DAILY_SONG_CATEGORY_TAG_KEY_SEPARATOR)
  if (!categoryId || !tagId) return null
  return { categoryId, tagId }
}

export const getDailySongCategoryPlaylistId = (categoryId: string | number, tagId: string | number) => {
  return `${DAILY_SONG_CATEGORY_PLAYLIST_ID_PREFIX}__${categoryId}__${tagId}`
}

export const parseDailySongCategoryPlaylistId = (id: string) => {
  const [prefix, categoryId, tagId] = String(id).split('__')
  if (prefix != DAILY_SONG_CATEGORY_PLAYLIST_ID_PREFIX || !categoryId || !tagId) return null
  return { categoryId, tagId }
}

export const parseNeteaseDailySongCategories = (body: unknown): NeteaseDailySongCategory[] => {
  const result = asObject(body)
  const categories = asObjectArray(result.data?.categorys ?? result.data?.categories ?? result.categorys)
  return categories.map(category => {
    const categoryId = String(category.categoryId ?? category.id ?? '')
    const categoryName = category.categoryName ?? category.name ?? ''
    const tags = asObjectArray(category.tagVOList ?? category.tags).map(tag => ({
      categoryId,
      categoryName,
      tagId: String(tag.tagId ?? tag.id ?? ''),
      tagName: tag.tagName ?? tag.name ?? '',
    })).filter(tag => tag.categoryId && tag.tagId)
    return { categoryId, categoryName, tags }
  }).filter(category => category.categoryId && category.tags.length)
}

const normalizeSongIdSeed = (value: any): string => {
  if (Array.isArray(value)) {
    return value.map(item => {
      if (typeof item == 'object' && item) return item.id ?? item.songId ?? item.itemId
      return item
    }).filter(Boolean).join(',')
  }
  if (typeof value == 'object' && value) return normalizeSongIdSeed(value.id ?? value.songId ?? value.itemId)
  return value == null ? '' : String(value)
}

const getSeedWeight = (songId: string) => String(songId).split(',').filter(Boolean).length

const getSeedQuery = (value: unknown) => {
  if (typeof value != 'string' || !value.includes('?')) return {}
  const params = new URLSearchParams(value.slice(value.indexOf('?') + 1))
  return {
    categoryId: params.get('categoryId') ?? '',
    tagId: params.get('tagId') ?? '',
    songId: params.get('songId') ?? '',
  }
}

export const collectNeteaseDailySongSeeds = (data: unknown, seeds = new Map<string, string>()): Map<string, string> => {
  if (Array.isArray(data)) {
    for (const item of data) collectNeteaseDailySongSeeds(item, seeds)
    return seeds
  }
  const value = asOptionalObject(data)
  if (!value) return seeds

  const info = value.resourceExtInfo
  const ext = value.extData ?? info?.extData
  const query = getSeedQuery(value.playBtnData?.playOrpheus ?? value.targetUrl ?? value.resourceUrl)
  const categoryId = value.categoryId ?? ext?.categoryId ?? info?.categoryId ??
    value.uiElement?.categoryId ?? query.categoryId
  const tagId = value.tagId ?? ext?.tagId ?? info?.tagId ?? value.uiElement?.tagId ?? query.tagId
  const songId = normalizeSongIdSeed(
    value.songId ?? value.songIds ?? value.seedSongId ?? value.seedSongIds ??
    ext?.songId ?? ext?.songIds ?? ext?.rcmdData ?? info?.songId ?? info?.songIds ?? query.songId,
  )
  if (categoryId && tagId && songId) {
    const key = getDailySongCategoryTagKey(String(categoryId), String(tagId))
    const previous = seeds.get(key)
    if (!previous || getSeedWeight(songId) > getSeedWeight(previous)) seeds.set(key, songId)
  }

  for (const item of Object.values(value)) collectNeteaseDailySongSeeds(item, seeds)
  return seeds
}

export const parseNeteaseDailySongSeeds = (body: unknown, seeds?: Map<string, string>): Map<string, string> => {
  return collectNeteaseDailySongSeeds(asObject(body).data ?? body, seeds)
}

export const isNeteaseDailyCategoryDemoted = (body: unknown): boolean => !!asObject(body).data?.demote

export const parseNeteaseDailyCategorySongs = (
  body: unknown, format: NeteaseFormat, options?: { withRecommendTag?: boolean },
): MusicInfoWy[] => {
  const result = asObject(body)
  const songs = asObjectArray(result.data?.dailySongs ?? result.data?.songs ?? result.songs)
  const privileges = asObjectArray(result.data?.privileges ?? result.privileges)
  return normalizeNeteaseSongs(songs, privileges, format, options?.withRecommendTag !== false
    ? () => ({ recommendTag: result.data?.title ?? null })
    : undefined)
}

export const createNeteaseDailyCategoryPlaylist = (
  category: { categoryId: string, categoryName: string }, tag: { tagId: string, tagName: string }, songs: readonly MusicInfoWy[],
): NeteasePlaylist | null => {
  if (!songs.length) return null
  return {
    id: getDailySongCategoryPlaylistId(category.categoryId, tag.tagId),
    name: `${tag.tagName}日推`,
    img: songs[0]?.meta.picUrl ?? '',
    author: category.categoryName,
    play_count: '每日更新',
    desc: category.categoryName,
    source: 'wy',
    total: String(songs.length),
  }
}
