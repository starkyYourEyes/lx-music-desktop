import type { I18n } from '@root/lang'
import { getMusicQualityBadge } from './musicQualityBadge'

/** A tag behind the title of a song. */
export interface SongTag {
  text: string
  variant: 'primary' | 'secondary' | 'tertiary'
  /** What the tag means, if its text does not say it all. */
  tip?: string
}

/** The tags of a song: the short code of its source, if that is of interest, and the best quality it comes in. */
export const getSongTags = (musicInfo: LX.Music.MusicInfo | null, isShowSource: boolean, t: I18n['t']) => {
  const tags: SongTag[] = []
  if (isShowSource && musicInfo) tags.push({ text: musicInfo.source, variant: 'tertiary' })
  const quality = getMusicQualityBadge(musicInfo)
  if (quality) tags.push({ text: t(quality.key), variant: quality.variant })
  return tags
}
