import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { storageFramedSha256 } from '../../common/storage/cachePhase'
import {
  closeDirectDirectory,
  createDirectChildDirectory,
  observeDirectChild,
  revalidateDirectDirectory,
  validateDirectDirectory,
  type DirectDirectoryGuard,
} from '../storage/directDirectory'

const AUDIO_CACHE_DIR_NAME = 'audio-cache'
const FILE_KEY_PATTERN = /^[0-9a-f]{64}$/
const SAFE_EXT_PATTERN = /^[a-z0-9]{1,8}$/
const AUDIO_CACHE_FILE_PATTERN = /^([0-9a-f]{64})\.(?:part|[a-z0-9]{1,8})$/
const FILE_MODE = 0o600
const DIR_MODE = 0o700

/** One open `.part` file: write chunks through it, then close it. */
export interface AudioCachePartWriter {
  write: (offset: number, data: Uint8Array) => Promise<void>
  close: () => Promise<void>
}

export interface AudioCacheStorage {
  readonly audioCacheRoot: string
  readonly defaultAudioCacheRoot: string
  getAudioCacheRoot: () => string
  computeFileKey: (provider: LX.OnlineSource, sourceTrackId: string, quality: LX.Quality) => string
  ensureDirectory: () => void
  getPartPath: (fileKey: string) => string
  getCompletePath: (fileKey: string, ext: string) => string
  /** Validates the directory and opens the `.part` file once, for a run of chunk writes. */
  openPartWriter: (fileKey: string) => Promise<AudioCachePartWriter>
  writePartAt: (fileKey: string, offset: number, data: Uint8Array) => Promise<void>
  readPartSlice: (fileKey: string, start: number, end: number) => Promise<Buffer>
  createPartReadStream: (fileKey: string, start: number, endInclusive: number) => fs.ReadStream
  promotePartToComplete: (fileKey: string, ext: string, expectedBytes: number) => Promise<string>
  verifyCompleteFile: (fileKey: string, ext: string, expectedBytes: number) => Promise<string | null>
  verifyPartFile: (fileKey: string) => Promise<{ path: string, size: number } | null>
  deleteEntryFiles: (fileKey: string, ext?: string | null) => Promise<void>
  reconcileOrphans: (knownFileKeys: ReadonlySet<string>) => Promise<number>
  clearAllFiles: () => Promise<void>
  migrateEntriesToDir: (
    fromDir: string,
    toDir: string,
    entries: Array<{ fileKey: string, ext: string, state: 'partial' | 'complete' }>,
  ) => Promise<{ migrated: number, missingKeys: string[] }>
  copyCompleteFileAtomically: (
    fileKey: string,
    ext: string,
    targetPath: string,
    allowedRootDir: string,
  ) => Promise<void>
}

const isMissing = (error: unknown): boolean =>
  error != null && typeof error == 'object' && 'code' in error && error.code == 'ENOENT'

const assertValidFileKey = (fileKey: string): string => {
  if (typeof fileKey != 'string' || !FILE_KEY_PATTERN.test(fileKey)) {
    throw new Error('audio_cache_file_key_invalid')
  }
  return fileKey
}

const assertValidExt = (ext: string): string => {
  const normalized = ext.toLowerCase().replace(/^\./, '')
  if (!SAFE_EXT_PATTERN.test(normalized)) {
    throw new Error('audio_cache_ext_invalid')
  }
  return normalized
}

const noFollowFlag = (): number => typeof fs.constants.O_NOFOLLOW == 'number' ? fs.constants.O_NOFOLLOW : 0

const isPathWithinRoot = (rootDir: string, candidatePath: string): boolean => {
  const resolvedRoot = path.resolve(rootDir)
  const resolvedTarget = path.resolve(candidatePath)
  const rel = path.relative(resolvedRoot, resolvedTarget)
  return rel != '' && rel != '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)
}

export const createAudioCacheStorage = ({
  cacheRoot,
  getCustomDir,
}: {
  cacheRoot: string
  getCustomDir?: () => string | null | undefined
}): AudioCacheStorage => {
  const resolvedCacheRoot = path.resolve(cacheRoot)
  const defaultAudioCacheRoot = path.join(resolvedCacheRoot, AUDIO_CACHE_DIR_NAME)

  const getAudioCacheRoot = (): string => {
    const raw = getCustomDir?.()
    if (typeof raw == 'string') {
      const trimmed = raw.trim()
      if (trimmed.length > 0 && path.isAbsolute(trimmed)) {
        return path.resolve(trimmed)
      }
    }
    return defaultAudioCacheRoot
  }

  const isSameDir = (a: string, b: string): boolean => {
    const normA = path.normalize(path.resolve(a))
    const normB = path.normalize(path.resolve(b))
    return process.platform == 'win32'
      ? normA.toLowerCase() == normB.toLowerCase()
      : normA == normB
  }

  const openValidatedDefaultGuards = (): { rootGuard: DirectDirectoryGuard, childGuard: DirectDirectoryGuard } => {
    let rootGuard: DirectDirectoryGuard | null = null
    let childGuard: DirectDirectoryGuard | null = null
    try {
      if (!fs.existsSync(resolvedCacheRoot)) {
        fs.mkdirSync(resolvedCacheRoot, { recursive: true, mode: DIR_MODE })
      }
      rootGuard = validateDirectDirectory(resolvedCacheRoot)
      const observed = observeDirectChild(rootGuard, AUDIO_CACHE_DIR_NAME)
      childGuard = observed.status == 'present'
        ? observed.guard
        : createDirectChildDirectory(rootGuard, AUDIO_CACHE_DIR_NAME, { mode: DIR_MODE })
      revalidateDirectDirectory(rootGuard)
      revalidateDirectDirectory(childGuard)
      return { rootGuard, childGuard }
    } catch (error) {
      if (childGuard != null) try { closeDirectDirectory(childGuard) } catch {}
      if (rootGuard != null) try { closeDirectDirectory(rootGuard) } catch {}
      throw error
    }
  }

  const ensureCustomDirReady = (targetDir: string): string => {
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true, mode: DIR_MODE })
    }
    const stat = fs.lstatSync(targetDir)
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error('audio_cache_dir_invalid')
    }
    return targetDir
  }

  const withValidatedAudioDir = <T>(operation: (dirPath: string) => T): T => {
    const activeRoot = getAudioCacheRoot()
    if (isSameDir(activeRoot, defaultAudioCacheRoot)) {
      const { rootGuard, childGuard } = openValidatedDefaultGuards()
      try {
        return operation(childGuard.path)
      } finally {
        try { closeDirectDirectory(childGuard) } catch {}
        try { closeDirectDirectory(rootGuard) } catch {}
      }
    }
    return operation(ensureCustomDirReady(activeRoot))
  }

  const withValidatedAudioDirAsync = async<T>(operation: (dirPath: string) => Promise<T>): Promise<T> => {
    const activeRoot = getAudioCacheRoot()
    if (isSameDir(activeRoot, defaultAudioCacheRoot)) {
      const { rootGuard, childGuard } = openValidatedDefaultGuards()
      try {
        return await operation(childGuard.path)
      } finally {
        try { closeDirectDirectory(childGuard) } catch {}
        try { closeDirectDirectory(rootGuard) } catch {}
      }
    }
    return operation(ensureCustomDirReady(activeRoot))
  }

  const computeFileKey = (
    provider: LX.OnlineSource,
    sourceTrackId: string,
    quality: LX.Quality,
  ): string => storageFramedSha256('audio_cache_v1', {
    provider,
    sourceTrackId,
    quality,
  })

  const getPartPath = (fileKey: string): string =>
    path.join(getAudioCacheRoot(), `${assertValidFileKey(fileKey)}.part`)

  const getCompletePath = (fileKey: string, ext: string): string =>
    path.join(getAudioCacheRoot(), `${assertValidFileKey(fileKey)}.${assertValidExt(ext)}`)

  const ensureDirectory = (): void => {
    withValidatedAudioDir(() => {})
  }

  // The directory checks are synchronous, so a stream pays for them once per run of chunks rather
  // than once per chunk. The open handle stays bound to this file even if the path changes later.
  const openPartWriter = async(fileKey: string): Promise<AudioCachePartWriter> => {
    const safeKey = assertValidFileKey(fileKey)
    const handle = await withValidatedAudioDirAsync(async dirPath => {
      const partPath = path.join(dirPath, `${safeKey}.part`)
      const flags = fs.constants.O_CREAT | fs.constants.O_RDWR | noFollowFlag()
      const opened = await fsp.open(partPath, flags, FILE_MODE)
      try {
        const stat = await opened.stat({ bigint: true })
        if (!stat.isFile()) throw new Error('audio_cache_target_invalid')
        if (process.platform != 'win32') {
          try { await opened.chmod(FILE_MODE) } catch {}
        }
        return opened
      } catch (error) {
        await opened.close().catch(() => {})
        throw error
      }
    })
    let closed = false
    return {
      write: async(offset, data) => {
        if (closed) throw new Error('audio_cache_writer_closed')
        if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('audio_cache_offset_invalid')
        let written = 0
        while (written < data.byteLength) {
          const { bytesWritten } = await handle.write(data, written, data.byteLength - written, offset + written)
          if (bytesWritten <= 0) throw new Error('audio_cache_write_short')
          written += bytesWritten
        }
      },
      close: async() => {
        if (closed) return
        closed = true
        await handle.close()
      },
    }
  }

  const writePartAt = async(fileKey: string, offset: number, data: Uint8Array): Promise<void> => {
    if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('audio_cache_offset_invalid')
    assertValidFileKey(fileKey)
    if (data.byteLength == 0) return
    const writer = await openPartWriter(fileKey)
    try {
      await writer.write(offset, data)
    } finally {
      await writer.close()
    }
  }

  const readPartSlice = async(fileKey: string, start: number, end: number): Promise<Buffer> => {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) {
      throw new Error('audio_cache_range_invalid')
    }
    const safeKey = assertValidFileKey(fileKey)
    return withValidatedAudioDirAsync(async dirPath => {
      const partPath = path.join(dirPath, `${safeKey}.part`)
      const flags = fs.constants.O_RDONLY | noFollowFlag()
      const handle = await fsp.open(partPath, flags)
      try {
        const stat = await handle.stat({ bigint: true })
        if (!stat.isFile()) throw new Error('audio_cache_target_invalid')
        const length = end - start
        const buffer = Buffer.allocUnsafe(length)
        let offset = 0
        while (offset < length) {
          const { bytesRead } = await handle.read(buffer, offset, length - offset, start + offset)
          if (bytesRead <= 0) throw new Error('audio_cache_unexpected_eof')
          offset += bytesRead
        }
        return buffer
      } finally {
        await handle.close()
      }
    })
  }

  const createPartReadStream = (fileKey: string, start: number, endInclusive: number): fs.ReadStream => {
    const safeKey = assertValidFileKey(fileKey)
    const partPath = path.join(getAudioCacheRoot(), `${safeKey}.part`)
    const fd = fs.openSync(partPath, fs.constants.O_RDONLY | noFollowFlag())
    return fs.createReadStream('', {
      fd,
      start,
      end: endInclusive,
      autoClose: true,
    })
  }

  const verifyPartFile = async(fileKey: string): Promise<{ path: string, size: number } | null> => {
    const safeKey = assertValidFileKey(fileKey)
    try {
      return await withValidatedAudioDirAsync(async dirPath => {
        const partPath = path.join(dirPath, `${safeKey}.part`)
        try {
          const stat = await fsp.lstat(partPath)
          if (stat.isSymbolicLink() || !stat.isFile()) return null
          return { path: partPath, size: stat.size }
        } catch (error) {
          if (isMissing(error)) return null
          throw error
        }
      })
    } catch {
      return null
    }
  }

  const verifyCompleteFile = async(
    fileKey: string,
    ext: string,
    expectedBytes: number,
  ): Promise<string | null> => {
    const safeKey = assertValidFileKey(fileKey)
    const safeExt = assertValidExt(ext)
    if (!Number.isSafeInteger(expectedBytes) || expectedBytes <= 0) return null
    try {
      return await withValidatedAudioDirAsync(async dirPath => {
        const targetPath = path.join(dirPath, `${safeKey}.${safeExt}`)
        try {
          const stat = await fsp.lstat(targetPath)
          if (stat.isSymbolicLink() || !stat.isFile() || stat.size != expectedBytes) return null
          return targetPath
        } catch (error) {
          if (isMissing(error)) return null
          throw error
        }
      })
    } catch {
      return null
    }
  }

  const promotePartToComplete = async(
    fileKey: string,
    ext: string,
    expectedBytes: number,
  ): Promise<string> => {
    const safeKey = assertValidFileKey(fileKey)
    const safeExt = assertValidExt(ext)
    if (!Number.isSafeInteger(expectedBytes) || expectedBytes <= 0) {
      throw new Error('audio_cache_size_invalid')
    }
    return withValidatedAudioDirAsync(async dirPath => {
      const partPath = path.join(dirPath, `${safeKey}.part`)
      const finalPath = path.join(dirPath, `${safeKey}.${safeExt}`)
      const stat = await fsp.lstat(partPath)
      if (stat.isSymbolicLink() || !stat.isFile() || stat.size != expectedBytes) {
        throw new Error('audio_cache_promote_size_mismatch')
      }
      await fsp.rename(partPath, finalPath)
      if (process.platform != 'win32') {
        try { await fsp.chmod(finalPath, FILE_MODE) } catch {}
      }
      return finalPath
    })
  }

  const deleteEntryFiles = async(fileKey: string, ext?: string | null): Promise<void> => {
    const safeKey = assertValidFileKey(fileKey)
    try {
      await withValidatedAudioDirAsync(async dirPath => {
        const names = [`${safeKey}.part`]
        if (ext) {
          try { names.push(`${safeKey}.${assertValidExt(ext)}`) } catch {}
        }
        const entries = await fsp.readdir(dirPath).catch(() => [])
        for (const name of entries) {
          if (name.startsWith(`${safeKey}.`) && !names.includes(name)) names.push(name)
        }
        for (const name of names) {
          const filePath = path.join(dirPath, name)
          try {
            const stat = await fsp.lstat(filePath)
            if (!stat.isSymbolicLink() && stat.isFile()) await fsp.unlink(filePath)
          } catch (error) {
            if (!isMissing(error)) throw error
          }
        }
      })
    } catch {}
  }

  const reconcileOrphans = async(knownFileKeys: ReadonlySet<string>): Promise<number> => {
    let removed = 0
    try {
      await withValidatedAudioDirAsync(async dirPath => {
        const entries = await fsp.readdir(dirPath)
        for (const name of entries) {
          const match = AUDIO_CACHE_FILE_PATTERN.exec(name)
          if (!match || knownFileKeys.has(match[1])) continue
          const targetPath = path.join(dirPath, name)
          try {
            const stat = await fsp.lstat(targetPath)
            if (!stat.isSymbolicLink() && stat.isFile()) {
              await fsp.unlink(targetPath)
              removed++
            }
          } catch {}
        }
      })
    } catch {}
    return removed
  }

  const clearAllFiles = async(): Promise<void> => {
    try {
      await withValidatedAudioDirAsync(async dirPath => {
        const entries = await fsp.readdir(dirPath)
        for (const name of entries) {
          if (!AUDIO_CACHE_FILE_PATTERN.test(name)) continue
          const targetPath = path.join(dirPath, name)
          try {
            const stat = await fsp.lstat(targetPath)
            if (!stat.isSymbolicLink() && stat.isFile()) await fsp.unlink(targetPath)
          } catch {}
        }
      })
    } catch {}
  }

  const moveFileCrossDevice = async(srcPath: string, destPath: string): Promise<void> => {
    try {
      await fsp.rename(srcPath, destPath)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code
      if (code != 'EXDEV') throw error
      const destDir = path.dirname(destPath)
      const tempPath = path.join(destDir, `.lx-migrate-${crypto.randomBytes(8).toString('hex')}.tmp`)
      try {
        await fsp.copyFile(srcPath, tempPath)
        await fsp.rename(tempPath, destPath)
        await fsp.unlink(srcPath).catch(() => {})
      } catch (copyError) {
        await fsp.unlink(tempPath).catch(() => {})
        throw copyError
      }
    }
    if (process.platform != 'win32') {
      try { await fsp.chmod(destPath, FILE_MODE) } catch {}
    }
  }

  const migrateEntriesToDir: AudioCacheStorage['migrateEntriesToDir'] = async(
    fromDir,
    toDir,
    entries,
  ) => {
    const resolvedFrom = path.resolve(fromDir)
    const resolvedTo = path.resolve(toDir)
    if (isSameDir(resolvedFrom, resolvedTo)) {
      return { migrated: 0, missingKeys: [] }
    }
    ensureCustomDirReady(resolvedTo)
    let migrated = 0
    const missingKeys: string[] = []
    for (const entry of entries) {
      let safeKey: string
      let fileName: string
      try {
        safeKey = assertValidFileKey(entry.fileKey)
        fileName = entry.state == 'complete'
          ? `${safeKey}.${assertValidExt(entry.ext)}`
          : `${safeKey}.part`
      } catch {
        continue
      }
      const srcPath = path.join(resolvedFrom, fileName)
      const destPath = path.join(resolvedTo, fileName)
      try {
        const stat = await fsp.lstat(srcPath)
        if (stat.isSymbolicLink() || !stat.isFile()) {
          missingKeys.push(safeKey)
          continue
        }
        await moveFileCrossDevice(srcPath, destPath)
        migrated++
      } catch (error) {
        if (isMissing(error)) missingKeys.push(safeKey)
      }
    }
    return { migrated, missingKeys }
  }

  const copyCompleteFileAtomically = async(
    fileKey: string,
    ext: string,
    targetPath: string,
    allowedRootDir: string,
  ): Promise<void> => {
    const safeKey = assertValidFileKey(fileKey)
    const safeExt = assertValidExt(ext)
    if (!isPathWithinRoot(allowedRootDir, targetPath)) {
      throw new Error('audio_cache_archive_target_invalid')
    }
    const resolvedTarget = path.resolve(targetPath)
    const targetDir = path.dirname(resolvedTarget)
    await fsp.mkdir(targetDir, { recursive: true })

    await withValidatedAudioDirAsync(async dirPath => {
      const sourcePath = path.join(dirPath, `${safeKey}.${safeExt}`)
      const sourceStat = await fsp.lstat(sourcePath)
      if (sourceStat.isSymbolicLink() || !sourceStat.isFile()) {
        throw new Error('audio_cache_source_missing')
      }
      const tempPath = path.join(targetDir, `.lx-archive-${crypto.randomBytes(8).toString('hex')}.tmp`)
      try {
        await fsp.copyFile(sourcePath, tempPath)
        await fsp.rename(tempPath, resolvedTarget)
      } catch (error) {
        try { await fsp.unlink(tempPath) } catch {}
        throw error
      }
    })
  }

  return {
    get audioCacheRoot() { return getAudioCacheRoot() },
    defaultAudioCacheRoot,
    getAudioCacheRoot,
    computeFileKey,
    ensureDirectory,
    getPartPath,
    getCompletePath,
    openPartWriter,
    writePartAt,
    readPartSlice,
    createPartReadStream,
    promotePartToComplete,
    verifyCompleteFile,
    verifyPartFile,
    deleteEntryFiles,
    reconcileOrphans,
    clearAllFiles,
    migrateEntriesToDir,
    copyCompleteFileAtomically,
  }
}
