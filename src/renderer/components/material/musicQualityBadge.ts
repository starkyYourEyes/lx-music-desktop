import { hasQuality } from '@common/utils/quality'

const badges = {
  master: { key: 'tag__master', variant: 'primary' },
  atmos_plus: { key: 'tag__atmos_plus', variant: 'primary' },
  atmos: { key: 'tag__atmos', variant: 'primary' },
  flac24bit: { key: 'tag__lossless_24bit', variant: 'primary' },
  lossless: { key: 'tag__lossless', variant: 'primary' },
  high: { key: 'tag__high_quality', variant: 'secondary' },
} as const

export const getMusicQualityBadge = (musicInfo: LX.Music.MusicInfo | null | undefined) => {
  const meta = musicInfo?.meta
  const qualitys = meta && '_qualitys' in meta && meta._qualitys
  if (!qualitys) return null
  if (qualitys.master) return badges.master
  if (qualitys.atmos_plus) return badges.atmos_plus
  if (qualitys.atmos) return badges.atmos
  if (hasQuality(qualitys, 'flac24bit')) return badges.flac24bit
  if (qualitys.ape ?? qualitys.flac ?? qualitys.wav) return badges.lossless
  if (qualitys['320k']) return badges.high
  return null
}
