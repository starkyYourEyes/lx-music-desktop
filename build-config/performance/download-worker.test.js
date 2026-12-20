const assert = require('node:assert/strict')
const test = require('node:test')
const { loadTs, deferred, tick } = require('./download-harness')

const harness = (options = {}) => {
  let created = 0
  const api = loadTs('src/renderer/worker/download/download.ts', {
    '@common/utils/download': { createDownload: () => { created++; return { stop: options.stop ?? (async() => {}) } } },
    './utils': {},
    '@common/constants': { DOWNLOAD_STATUS: {} },
    '@common/utils/nodejs': {
      checkAndCreateDir: options.mkdir ?? (async() => true),
      checkPath: options.pathExists ?? (async() => false),
      getFileStats: options.stat ?? (async() => null),
      removeFile: async() => {},
    },
  })
  const info = { id: 'one', downloaded: 0, metadata: { url: 'https://audio.test', filePath: 'out/one.mp3', fileName: 'one.mp3' } }
  return { api, info, get created() { return created } }
}

test('pause during directory initialization prevents a late transfer from starting', async() => {
  const mkdir = deferred()
  const h = harness({ mkdir: () => mkdir.promise })
  const starting = h.api.startTask(h.info, 'out', false, () => {})
  await tick()
  await h.api.pauseTask('one')
  mkdir.resolve(true); await starting
  assert.equal(h.created, 0)
})

test('pause during existing-file check prevents a late transfer from starting', async() => {
  const stat = deferred()
  const h = harness({ stat: () => stat.promise })
  const starting = h.api.startTask(h.info, 'out', true, () => {})
  await tick()
  await h.api.pauseTask('one')
  stat.resolve(null); await starting
  assert.equal(h.created, 0)
})

test('pause propagates disk-close failure so a shutdown cannot report a successful drain', async() => {
  const h = harness({ stop: async() => { throw new Error('disk close failed') } })
  await h.api.startTask(h.info, 'out', false, () => {})
  await assert.rejects(h.api.pauseTask('one'), /disk close failed/)
})

test('pause waits for resume-reset file cleanup and prevents its delayed retry', async() => {
  const unlink = deferred()
  let unlinkCallback
  const { default: Downloader } = loadTs('src/common/utils/download/Downloader.ts', {
    fs: { promises: { unlink: () => unlink.promise }, unlink: (_path, callback) => { unlinkCallback = callback } },
    './util': { STATUS: { idle: 'idle', running: 'running', stopped: 'stopped', completed: 'completed', init: 'init', error: 'error' } },
    './request': {},
  }, { Buffer })
  const dl = new Downloader('https://audio.test', 'out', 'one.mp3')
  dl.status = 'running'
  dl.resumeLastChunk = Buffer.from('old')
  dl.__handleStop = async() => {}
  let restarts = 0
  dl.start = async() => { restarts++ }
  dl.__handleWriteData(Buffer.from('new'))
  await tick()
  let stopped = false
  const stopping = dl.stop().then(() => { stopped = true })
  await tick()
  assert.equal(stopped, false)
  unlink.resolve(); unlinkCallback?.(null)
  await stopping
  assert.equal(restarts, 0)
})

test('concurrent stops share the same pending disk close', async() => {
  const close = deferred()
  const { default: Downloader } = loadTs('src/common/utils/download/Downloader.ts', {
    './util': { STATUS: { idle: 'idle', running: 'running', stopped: 'stopped', completed: 'completed' } }, './request': {},
  })
  const dl = new Downloader('https://audio.test', 'out', 'one.mp3')
  dl.status = 'running'
  let closes = 0
  dl.__handleStop = () => { closes++; return close.promise }
  const first = dl.stop()
  let secondFinished = false
  const second = dl.stop().then(() => { secondFinished = true })
  await tick()
  assert.equal(secondFinished, false)
  close.resolve(); await Promise.all([first, second])
  assert.equal(closes, 1)
})

test('a failed disk close remains retryable on the next pause', async() => {
  const { default: Downloader } = loadTs('src/common/utils/download/Downloader.ts', {
    './util': { STATUS: { idle: 'idle', running: 'running', stopped: 'stopped', completed: 'completed', error: 'error' } }, './request': {},
  })
  const dl = new Downloader('https://audio.test', 'out', 'one.mp3')
  dl.status = 'running'
  let attempts = 0
  dl.__handleStop = async() => { if (++attempts == 1) throw new Error('close failed') }
  await assert.rejects(dl.stop(), /close failed/)
  await dl.stop()
  assert.equal(attempts, 2)
})

test('slow disks stop the response until drain, and stale drains never restart a cancelled response', async() => {
  const { EventEmitter } = require('node:events')
  const { default: Downloader } = loadTs('src/common/utils/download/Downloader.ts', {
    './util': { STATUS: { idle: 'idle', running: 'running', stopped: 'stopped' } }, './request': {},
  })
  const dl = new Downloader('https://audio.test', 'out', 'one.mp3')
  dl.status = 'running'
  dl.__startTimeout = () => {}
  const stream = dl.ws = Object.assign(new EventEmitter(), { write: () => false })
  const flow = []
  const response = { pause: () => flow.push('pause'), resume: () => flow.push('resume') }
  dl.__handleWriteData(Buffer.from('audio'), response)
  assert.deepEqual(flow, ['pause'])
  stream.emit('drain')
  dl.__handleWriteData(Buffer.from('next'), response)
  dl.status = 'stopped'
  stream.emit('drain')
  assert.deepEqual(flow, ['pause', 'resume', 'pause'])
})

test('MF audio headers are replaced on refresh and never forwarded through redirects, including chunked audio', async t => {
  const fs = require('node:fs')
  const http = require('node:http')
  const path = require('node:path')
  const { once } = require('node:events')
  const fixture = require('../storage/helpers/test-storage-root').createTestStorageRoot('mf-download')
  const root = fixture.path
  const seen = []
  const server = http.createServer((req, res) => {
    seen.push(req.headers.referer)
    if (req.url == '/redirect') {
      res.writeHead(302, { Location: '/song' })
      res.end()
    } else {
      res.write('audio')
      res.end('data')
    }
  })
  t.after(() => { server.close(); fixture.cleanup() })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { default: Downloader } = loadTs('src/common/utils/download/Downloader.ts', {
    './util': loadTs('src/common/utils/download/util.ts'),
    './request': loadTs('src/common/utils/download/request.ts'),
  }, { Buffer, URL })
  const url = 'http://127.0.0.1:' + server.address().port + '/redirect'
  const dl = new Downloader(url, root, 'one.mp3', { mediaHeaders: { Referer: 'old' } })
  dl.refreshUrl(url, { Referer: 'new' })
  const done = once(dl, 'completed', { signal: AbortSignal.timeout(3000) })
  await dl.start()
  await done
  assert.deepEqual(seen, ['new', undefined])
  assert.equal(fs.readFileSync(path.join(root, 'one.mp3'), 'utf8'), 'audiodata')
  assert.equal(dl.progress.total, 9)
})
