import type { I18n } from '@root/lang'

/** What a quality is called where one is chosen, such as `无损音质 FLAC`. */
export const getQualityName = (t: I18n['t'], quality: LX.Quality) => {
  switch (quality) {
    case 'master':
    case 'atmos_plus':
    case 'atmos':
    case 'flac24bit':
      return t(`quality__${quality}`)
    case 'flac':
    case 'ape':
    case 'wav':
      return `${t('download__lossless')} ${quality.toUpperCase()}`
    case '320k':
      return `${t('download__high_quality')} ${quality.toUpperCase()}`
    case '192k':
    case '128k':
      return `${t('download__normal')} ${quality.toUpperCase()}`
  }
}
