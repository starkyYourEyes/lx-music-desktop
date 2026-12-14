// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import type { MusicInfoWy } from '../types'
import type { NeteaseFormat } from './format'
import { normalizeNeteaseSongs } from './song'
import { asObject, asObjectArray } from './value'

export const parseNeteaseDailySongs = (
  body: unknown, format: NeteaseFormat, options?: { withRecommendTag?: boolean },
): MusicInfoWy[] => {
  const result = asObject(body)
  const songs = asObjectArray(result.data?.dailySongs ?? result.recommend)
  const privileges = asObjectArray(result.data?.privileges ?? result.privileges)
  return normalizeNeteaseSongs(songs, privileges, format, options?.withRecommendTag !== false
    ? song => ({ recommendTag: song.reason ?? song.recommendReason ?? null })
    : undefined)
}
