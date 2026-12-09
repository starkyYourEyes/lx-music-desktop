export interface ZipEntry {
  path: string
  data: Buffer
}

export interface ZipReadLimits {
  maxEntries: number
  maxEntryBytes: number
  maxTotalBytes: number
}

export const crc32: (data: Uint8Array) => number
export const readZipEntries: (buffer: Buffer, limits: ZipReadLimits) => ZipEntry[]
