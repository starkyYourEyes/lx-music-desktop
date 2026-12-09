const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { afterEach, describe, it } = require('node:test')
const loadTsModule = require('../scripts/test-utils/load-ts-module')
const { createTestStorageRoot } = require('./storage/helpers/test-storage-root.js')

const root = path.resolve(__dirname, '..')
const archiveModulePath = path.join(root, 'src/renderer/core/music/audioCacheArchive.ts')
const storageModulePath = path.join(root, 'src/main/services/audioCacheStorage.ts')

const cleanups = []
afterEach(async() => {
  for (const fn of cleanups.splice(0).reverse()) {
    try { await fn() } catch {}
  }
})

const loadArchiveModule = () => loadTsModule(archiveModulePath, {
  '@common/constants': { DOWNLOAD_STATUS: { COMPLETED: 'completed' } },
  '@common/utils': { log: { error() {} } },
  '@common/utils/common': { filterFileName: name => name.replace(/[\\/:*?"<>|]/g, '_') },
  '@common/utils/nodejs': {
    getFileStats: async filePath => {
      try { return await fs.promises.stat(filePath) } catch { return null }
    },
    joinPath: (...parts) => path.join(...parts),
  },
  '@common/utils/tools': {
    clipFileNameLength: v => v,
    clipNameLength: v => v,
  },
  '@renderer/store/setting': { appSetting: {} },
  '@renderer/store/download/action': {
    postProcessArchivedDownload: async() => {},
    upsertCompletedDownloadTask: async() => {},
  },
  '@renderer/store/download/utils': { buildSavePath: () => '' },
  '@renderer/utils/ipc': { copyAudioCacheToDownload: async() => false },
})

const loadAudioCacheStorage = () => {
  const cachePhase = loadTsModule(path.join(root, 'src/common/storage/cachePhase.ts'), {
    './canonicalJson': loadTsModule(path.join(root, 'src/common/storage/canonicalJson.ts')),
    './phase3': loadTsModule(path.join(root, 'src/common/storage/phase3.ts'), {
      './canonicalJson': loadTsModule(path.join(root, 'src/common/storage/canonicalJson.ts')),
    }),
  })
  return loadTsModule(storageModulePath, {
    '../../common/storage/cachePhase': cachePhase,
  }).createAudioCacheStorage
}

const sampleEvent = {
  provider: 'wy',
  sourceTrackId: 'song-42',
  quality: 'flac',
  ext: 'flac',
  musicInfo: {
    id: 'song-42',
    source: 'wy',
    name: 'My Song',
    singer: 'My Artist',
    interval: '04:00',
    meta: { songId: 'song-42', albumName: 'My Album', _qualitys: { flac: {} } },
  },
}

describe('audio cache auto-archive to download directory (Mode C)', () => {
  it('is a no-op when player.audioCache.autoArchiveDownload is false', async() => {
    const { createAudioCacheArchiver } = loadArchiveModule()
    let copyCalls = 0
    let postCalls = 0
    let recordCalls = 0
    const archiver = createAudioCacheArchiver({
      isAutoArchiveEnabled: () => false,
      getSavePath: () => '/downloads',
      getFileNameFormat: () => '歌手 - 歌名',
      getSkipExistFile: () => true,
      getFileStats: async() => null,
      joinPath: (...p) => path.join(...p),
      copyCompleteToDownload: async() => { copyCalls++; return true },
      postProcessDownload: async() => { postCalls++ },
      recordCompletedDownload: async() => { recordCalls++ },
      getCompletedStatusText: () => 'Completed',
    })

    const outcome = await archiver.archiveCompletedEntry(sampleEvent)
    assert.equal(outcome, 'disabled')
    assert.equal(copyCalls, 0)
    assert.equal(postCalls, 0)
    assert.equal(recordCalls, 0)
  })

  it('copies cached audio atomically, writes metadata/lyrics, and records COMPLETED download item', async() => {
    const fixture = createTestStorageRoot('audio-archive-copy')
    cleanups.push(() => fixture.cleanup())
    const cacheRoot = path.join(fixture.path, 'cache')
    const downloadDir = path.join(fixture.path, 'downloads')
    fs.mkdirSync(downloadDir, { recursive: true })

    const createAudioCacheStorage = loadAudioCacheStorage()
    const storage = createAudioCacheStorage({ cacheRoot })
    const fileKey = storage.computeFileKey('wy', 'song-42', 'flac')
    const audioBytes = Buffer.from('fLaC-fake-lossless-audio-payload-1234567890'.repeat(10))
    await storage.writePartAt(fileKey, 0, audioBytes)
    await storage.promotePartToComplete(fileKey, 'flac', audioBytes.length)

    const { createAudioCacheArchiver } = loadArchiveModule()
    const postProcessed = []
    const recorded = []
    const archiver = createAudioCacheArchiver({
      isAutoArchiveEnabled: () => true,
      getSavePath: () => downloadDir,
      getFileNameFormat: () => '歌手 - 歌名',
      getSkipExistFile: () => true,
      getFileStats: async filePath => {
        try { return await fs.promises.stat(filePath) } catch { return null }
      },
      joinPath: (...p) => path.join(...p),
      copyCompleteToDownload: async input => {
        await storage.copyCompleteFileAtomically(fileKey, 'flac', input.targetPath, downloadDir)
        return true
      },
      postProcessDownload: async item => { postProcessed.push(item.metadata.filePath) },
      recordCompletedDownload: async item => { recorded.push(item) },
      getCompletedStatusText: () => 'Completed',
    })

    const outcome = await archiver.archiveCompletedEntry(sampleEvent)
    assert.equal(outcome, 'copied')

    const expectedPath = path.join(downloadDir, 'My Artist - My Song.flac')
    assert.equal(fs.existsSync(expectedPath), true)
    assert.deepEqual(fs.readFileSync(expectedPath), audioBytes)
    assert.deepEqual(postProcessed, [expectedPath])
    assert.equal(recorded.length, 1)
    assert.equal(recorded[0].isComplate, true)
    assert.equal(recorded[0].status, 'completed')
    assert.equal(recorded[0].progress, 100)
    assert.equal(recorded[0].total, audioBytes.length)
    assert.equal(recorded[0].metadata.filePath, expectedPath)
    assert.equal(recorded[0].metadata.quality, 'flac')
  })

  for (const ext of ['m4a', 'ogg']) {
    it(`archives a cached .${ext} file under its own extension, never as .mp3`, async() => {
      const { createAudioCacheArchiver } = loadArchiveModule()
      const copiedTo = []
      const postProcessed = []
      const recorded = []
      const archiver = createAudioCacheArchiver({
        isAutoArchiveEnabled: () => true,
        getSavePath: () => '/downloads',
        getFileNameFormat: () => '歌手 - 歌名',
        getSkipExistFile: () => false,
        getFileStats: async() => ({ size: 2048 }),
        joinPath: (...p) => path.join(...p),
        copyCompleteToDownload: async input => { copiedTo.push(input.targetPath); return true },
        postProcessDownload: async item => { postProcessed.push(item.metadata.filePath) },
        recordCompletedDownload: async item => { recorded.push(item) },
        getCompletedStatusText: () => 'Completed',
      })

      const outcome = await archiver.archiveCompletedEntry({ ...sampleEvent, quality: '128k', ext })
      assert.equal(outcome, 'copied')
      const expectedPath = path.join('/downloads', `My Artist - My Song.${ext}`)
      assert.deepEqual(copiedTo, [expectedPath])
      assert.deepEqual(postProcessed, [expectedPath])
      assert.equal(recorded[0].metadata.ext, ext)
    })
  }

  it('respects download.skipExistFile and skips overwriting existing files', async() => {
    const fixture = createTestStorageRoot('audio-archive-skip')
    cleanups.push(() => fixture.cleanup())
    const downloadDir = path.join(fixture.path, 'downloads')
    fs.mkdirSync(downloadDir, { recursive: true })
    const existingFile = path.join(downloadDir, 'My Artist - My Song.flac')
    const originalContent = Buffer.alloc(256, 0x42)
    fs.writeFileSync(existingFile, originalContent)

    const { createAudioCacheArchiver } = loadArchiveModule()
    let copyCalls = 0
    const archiver = createAudioCacheArchiver({
      isAutoArchiveEnabled: () => true,
      getSavePath: () => downloadDir,
      getFileNameFormat: () => '歌手 - 歌名',
      getSkipExistFile: () => true,
      getFileStats: async filePath => {
        try { return await fs.promises.stat(filePath) } catch { return null }
      },
      joinPath: (...p) => path.join(...p),
      copyCompleteToDownload: async() => { copyCalls++; return true },
      postProcessDownload: async() => {},
      recordCompletedDownload: async() => {},
      getCompletedStatusText: () => 'Completed',
    })

    const outcome = await archiver.archiveCompletedEntry(sampleEvent)
    assert.equal(outcome, 'skipped_existing')
    assert.equal(copyCalls, 0)
    assert.deepEqual(fs.readFileSync(existingFile), originalContent)
  })

  it('deduplicates concurrent archive triggers for the same track and quality (single-flight)', async() => {
    const { createAudioCacheArchiver } = loadArchiveModule()
    let copyCalls = 0
    let releaseCopy
    const copyGate = new Promise(resolve => { releaseCopy = resolve })

    const archiver = createAudioCacheArchiver({
      isAutoArchiveEnabled: () => true,
      getSavePath: () => '/downloads',
      getFileNameFormat: () => '歌手 - 歌名',
      getSkipExistFile: () => false,
      getFileStats: async() => ({ size: 1024 }),
      joinPath: (...p) => path.join(...p),
      copyCompleteToDownload: async() => {
        copyCalls++
        await copyGate
        return true
      },
      postProcessDownload: async() => {},
      recordCompletedDownload: async() => {},
      getCompletedStatusText: () => 'Completed',
    })

    const first = archiver.archiveCompletedEntry(sampleEvent)
    const second = archiver.archiveCompletedEntry(sampleEvent)
    releaseCopy()
    const [o1, o2] = await Promise.all([first, second])
    assert.equal(o1, 'copied')
    assert.equal(o2, 'deduped')
    assert.equal(copyCalls, 1)
  })
})
