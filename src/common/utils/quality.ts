// The order is independent of how a source happens to list its capabilities.
export const QUALITY_ORDER = [
  'master', 'atmos_plus', 'atmos', 'flac24bit', 'flac', 'wav', 'ape', '320k', '192k', '128k',
] as const satisfies readonly LX.Quality[]

export const PREMIUM_QUALITIES = ['master', 'atmos_plus', 'atmos', 'flac24bit'] as const

export const MF_TIERS: Partial<Record<LX.Quality, string>> = {
  flac24bit: 'super', flac: 'high', '320k': 'standard', '128k': 'low',
}

// Many plugins only report available tiers when resolving a track.
export const getMFQualities = (track: string): LX.Quality[] => {
  const all = Object.keys(MF_TIERS) as LX.Quality[]
  try {
    const declared = JSON.parse(track).qualities
    if (declared && typeof declared == 'object') {
      const available = all.filter(q => declared[MF_TIERS[q]!] != null && declared[MF_TIERS[q]!] !== false)
      if (available.length) return available
    }
  } catch {}
  return all
}

export const normalizeQuality = (value: unknown): LX.Quality | undefined => {
  if (value === 'hires') return 'flac24bit'
  return typeof value == 'string' && (QUALITY_ORDER as readonly string[]).includes(value)
    ? value as LX.Quality
    : undefined
}

export const getQualityOrder = (requested: LX.Quality, strict = false): LX.Quality[] => {
  const index = QUALITY_ORDER.indexOf(requested)
  if (index < 0) return []
  return strict ? [requested] : QUALITY_ORDER.slice(index)
}

export const matchesQuality = (requested: LX.Quality, reported: LX.Quality | null | undefined, strict = false): boolean => {
  if (strict) return reported === requested
  return reported == null || QUALITY_ORDER.indexOf(reported) >= QUALITY_ORDER.indexOf(requested)
}

// Some pre-upgrade QQ and KuGou list entries formatted absent Hi-Res sizes as zero.
// A null size is valid when the catalog explicitly reports a tier without a file size.
export const hasQuality = (qualitys: LX.Music._MusicQualityType | undefined, quality: LX.Quality): boolean => {
  const entry = qualitys?.[quality]
  if (!entry) return false
  return quality != 'flac24bit' || (entry.size != '0 B' && entry.size != 'NaN undefined')
}

// Avoid requesting detail for a missing lower tier when a better match is already available.
export const missingPremiumQualities = (
  song: LX.Music.MusicInfoOnline,
  supported: readonly LX.Quality[],
  requested: LX.Quality,
  strict = false,
): LX.Quality[] => {
  const missing: LX.Quality[] = []
  for (const quality of PREMIUM_QUALITIES) {
    if (!supported.includes(quality) || !matchesQuality(requested, quality, strict)) continue
    if (hasQuality(song.meta._qualitys, quality)) break
    missing.push(quality)
  }
  return missing
}

export const qualityLabel = (quality: LX.Quality): string => {
  switch (quality) {
    case 'master': return 'Master'
    case 'atmos_plus': return 'Atmos+'
    case 'atmos': return 'Atmos'
    case 'flac24bit': return 'Hi-Res'
    default: return quality.toUpperCase()
  }
}

export const qualityExtension = (quality: LX.Quality): LX.Download.FileExt => {
  switch (quality) {
    case 'ape':
    case 'wav':
      return quality
    case 'flac':
    case 'flac24bit':
    case 'master':
    case 'atmos_plus':
    case 'atmos':
      return 'flac'
    default:
      return 'mp3'
  }
}

export const downloadTaskId = (id: string, quality: LX.Quality) => `${id}_${quality}_${qualityExtension(quality)}`
