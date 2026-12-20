import { sizeFormate } from '@common/utils/common'
import { QUALITY_ORDER } from '@common/utils/quality'

export type QualityMap = Partial<Record<LX.Quality, { size: string | null, hash?: string }>>

const ascending = [...QUALITY_ORDER].reverse()

export const formatQualities = (_types: QualityMap) => {
  const types: Array<LX.Music.MusicQualityType & { hash?: string }> = []
  for (const type of ascending) {
    const entry = _types[type]
    if (entry) types.push({ type, ...entry })
  }
  return { types, _types }
}

const formatSize = (bytes: unknown) => {
  const size = typeof bytes == 'string' ? Number(bytes) : bytes
  return typeof size == 'number' && Number.isSafeInteger(size) && size > 0 ? sizeFormate(size) : null
}

export const readTxQualities = (file: any): QualityMap => {
  const result: QualityMap = {}
  const add = (type: LX.Quality, bytes: unknown) => {
    const size = formatSize(bytes)
    if (size) result[type] = { size }
  }
  add('128k', file?.size_128mp3)
  add('320k', file?.size_320mp3)
  add('flac', file?.size_flac)
  add('flac24bit', file?.size_hires)
  if (Array.isArray(file?.size_new)) {
    add('master', file.size_new[0])
    add('atmos', file.size_new[1])
    add('atmos_plus', file.size_new[2])
  }
  return result
}

export const readWyQualities = (song: any, privilege = song.privilege): QualityMap => {
  const result: QualityMap = {}
  const level = privilege?.maxBrLevel
  const maxbr = privilege?.maxbr
  const rates = privilege?.chargeInfoList
  const hasRate = (rate: number) => Array.isArray(rates) && rates.some(item => item?.rate === rate)
  const add = (type: LX.Quality, bytes: unknown, reported: boolean, allowSize = true) => {
    const size = formatSize(bytes)
    if (reported || (allowSize && size)) result[type] = { size }
  }
  // Catalog responses may carry files outside the reported bitrate limit.
  // The single-track detail response supplies file sizes without privileges.
  add('128k', song.l?.size ?? song.lMusic?.size ?? song.m?.size, maxbr >= 128000 || hasRate(128000), maxbr == null)
  add('320k', song.h?.size ?? song.hMusic?.size, maxbr >= 320000 || hasRate(320000), maxbr == null)
  add('flac', song.sq?.size ?? song.sqMusic?.size, maxbr >= 999000 || hasRate(999000), maxbr == null)
  add('flac24bit', song.hr?.size ?? song.hrMusic?.size, level == 'hires' || hasRate(1999000),
    maxbr == null || level == 'jymaster' || level == 'jyeffect')
  add('atmos', song.je?.size ?? song.jeMusic?.size, level == 'jyeffect')
  add('master', song.jm?.size ?? song.jmMusic?.size, level == 'jymaster')
  return result
}

const kgQualityNames = new Map<string, LX.Quality>([
  ['128', '128k'], ['320', '320k'], ['flac', 'flac'], ['high', 'flac24bit'],
  ['viper_atmos', 'atmos'], ['viper_clear', 'master'],
])

export const readKgQualities = (song: any): QualityMap => {
  const result: QualityMap = {}
  const add = (type: LX.Quality, bytes: unknown, hash: unknown) => {
    const size = formatSize(bytes)
    if (size && typeof hash == 'string' && hash.trim()) result[type] = { size, hash }
  }
  const file = song.audio_info ?? song
  add('128k', file.filesize ?? file.FileSize, file.hash ?? file.FileHash)
  add('320k', file.filesize_320 ?? file['320filesize'] ?? file.HQFileSize, file.hash_320 ?? file['320hash'] ?? file.HQFileHash)
  add('ape', file.filesize_ape, file.hash_ape)
  add('flac', file.filesize_flac ?? file.sqfilesize ?? file.SQFileSize, file.hash_flac ?? file.sqhash ?? file.SQFileHash)
  add('flac24bit', file.filesize_high ?? file.ResFileSize, file.hash_high ?? file.ResFileHash)
  const goods = song.relate_goods ?? file.relate_goods
  if (Array.isArray(goods)) {
    for (const item of goods) {
      const type = kgQualityNames.get(String(item?.quality))
      if (type) add(type, item.info?.filesize, item.hash)
    }
  }
  return result
}
