export type ByteRangeTuple = readonly [start: number, end: number]

export interface ByteRangeSegment {
  kind: 'local' | 'remote'
  start: number
  end: number
}

const isValidRange = (start: unknown, end: unknown): start is number =>
  typeof start == 'number' && typeof end == 'number' &&
  Number.isSafeInteger(start) && Number.isSafeInteger(end) &&
  start >= 0 && end > start

export const normalizeByteRanges = (ranges: readonly ByteRangeTuple[]): ByteRangeTuple[] => {
  const valid: Array<[number, number]> = []
  for (const tuple of ranges) {
    if (!Array.isArray(tuple) || tuple.length != 2) continue
    const [start, end] = tuple
    if (!isValidRange(start, end)) continue
    valid.push([start, end])
  }
  if (valid.length <= 1) return valid
  valid.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const merged: Array<[number, number]> = [valid[0]]
  for (let index = 1; index < valid.length; index++) {
    const [start, end] = valid[index]
    const last = merged[merged.length - 1]
    if (start <= last[1]) {
      if (end > last[1]) last[1] = end
    } else {
      merged.push([start, end])
    }
  }
  return merged
}

export const mergeByteRange = (
  ranges: readonly ByteRangeTuple[],
  start: number,
  end: number,
): ByteRangeTuple[] => {
  if (!isValidRange(start, end)) return normalizeByteRanges(ranges)
  return normalizeByteRanges([...ranges, [start, end]])
}

export const sumByteRanges = (ranges: readonly ByteRangeTuple[]): number => {
  const normalized = normalizeByteRanges(ranges)
  let total = 0
  for (const [start, end] of normalized) total += end - start
  return total
}

export const isCompleteRange = (
  ranges: readonly ByteRangeTuple[],
  totalBytes: number,
): boolean => {
  if (!Number.isSafeInteger(totalBytes) || totalBytes <= 0) return false
  const normalized = normalizeByteRanges(ranges)
  return normalized.length == 1 && normalized[0][0] == 0 && normalized[0][1] == totalBytes
}

export const planByteRangeSegments = (
  ranges: readonly ByteRangeTuple[],
  reqStart: number,
  reqEnd: number,
): ByteRangeSegment[] => {
  if (!isValidRange(reqStart, reqEnd)) return []
  const normalized = normalizeByteRanges(ranges)
  const segments: ByteRangeSegment[] = []
  let cursor = reqStart
  for (const [start, end] of normalized) {
    if (end <= cursor) continue
    if (start >= reqEnd) break
    if (start > cursor) {
      segments.push({ kind: 'remote', start: cursor, end: Math.min(start, reqEnd) })
      cursor = Math.min(start, reqEnd)
    }
    const localEnd = Math.min(end, reqEnd)
    if (localEnd > cursor) {
      segments.push({ kind: 'local', start: cursor, end: localEnd })
      cursor = localEnd
    }
    if (cursor >= reqEnd) break
  }
  if (cursor < reqEnd) {
    segments.push({ kind: 'remote', start: cursor, end: reqEnd })
  }
  return segments
}

export const parseByteRangesJson = (
  raw: string,
  totalBytes?: number,
): ByteRangeTuple[] | null => {
  if (typeof raw != 'string') return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!Array.isArray(parsed)) return null
  const tuples: ByteRangeTuple[] = []
  let prevEnd = -1
  for (const item of parsed) {
    if (!Array.isArray(item) || item.length != 2) return null
    const [start, end] = item as [unknown, unknown]
    if (typeof start != 'number' || typeof end != 'number' || !isValidRange(start, end)) return null
    if (start < prevEnd) return null
    if (totalBytes != null && totalBytes > 0 && end > totalBytes) return null
    tuples.push([start, end])
    prevEnd = end
  }
  return normalizeByteRanges(tuples)
}
