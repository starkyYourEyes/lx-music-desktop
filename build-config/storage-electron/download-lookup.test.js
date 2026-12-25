const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')
const { test } = require('node:test')
const typescript = require('typescript')

// eslint-disable-next-line n/no-deprecated-api
require.extensions['.ts'] = (module, filename) => {
  const output = typescript.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { target: typescript.ScriptTarget.ESNext, module: typescript.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText
  module._compile(output, filename)
}
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function(request, ...args) {
  if (request.startsWith('@common/')) request = path.resolve(__dirname, '../../src/common', request.slice('@common/'.length))
  return originalResolveFilename.call(this, request, ...args)
}

const dbService = require('../../src/main/worker/dbService/db.ts')
const downloads = require('../../src/main/worker/dbService/modules/download/index.ts')
const { createPhase4DurableFixture } = require('../storage/helpers/phase4-durable-fixture.js')

const task = (musicId, tier) => ({
  id: `${musicId}_${tier}`,
  isComplate: true,
  status: 'completed',
  statusText: '',
  downloaded: 1,
  total: 1,
  metadata: {
    musicInfo: { id: musicId, source: 'wy', name: 'Song', singer: 'Singer', meta: {} },
    url: null,
    quality: 'flac',
    reportedQuality: null,
    ext: 'flac',
    fileName: 'song.flac',
    filePath: '/music/song.flac',
  },
})

test('the tasks of one song are found by its id, whatever quality and file type they were stored with', async t => {
  const fixture = createPhase4DurableFixture({ layout: 'installed' })
  t.after(() => {
    dbService.close()
    fixture.cleanup()
  })
  const { status } = await dbService.init({
    dataPath: fixture.profileRoot,
    cacheRoot: fixture.cacheRoot,
    backupsRoot: fixture.backupsRoot,
    previousShutdownWasClean: true,
    targetSchemaVersion: 6,
  })
  assert.equal(status, 'ready')
  downloads.downloadInfoSave([
    task('wy_1', '320k_mp3'),
    // Archived songs keep the container of the cached file.
    task('wy_1', '320k_m4a'),
    task('wy_1', 'master_flac'),
    // Neighbours that a pattern or an open range would catch as well.
    task('wy_10', '320k_mp3'),
    task('wy_1a', '320k_mp3'),
    task('wy_2', '320k_mp3'),
    task('wyx1', '320k_mp3'),
  ], 'bottom')

  assert.deepEqual(downloads.getDownloadList('wy_1').map(({ id }) => id), ['wy_1_320k_mp3', 'wy_1_320k_m4a', 'wy_1_master_flac'])
  assert.deepEqual(downloads.getDownloadList('wy_3'), [])
})
