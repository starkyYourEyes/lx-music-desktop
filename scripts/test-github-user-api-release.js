const assert = require('node:assert')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { deflateRawSync } = require('node:zlib')

const loadTsModule = require('./test-utils/load-ts-module')
const githubUserApi = require('../src/common/utils/githubUserApi')
const { crc32, readZipEntries } = require('../src/common/utils/zipReader')

const {
  getGitHubUserApiRepo,
  parseGitHubUserApiRelease,
  parseGitHubUserApiReleaseArchive,
  parseGitHubUserApiSnapshot,
} = githubUserApi

const GUOYUE = 'guoyue2010/lxmusic-'
const TAG = 'V261208'
const COMMIT_SHA = 'b'.repeat(40)
const limits = { maxEntries: 50, maxEntryBytes: 1_000, maxTotalBytes: 5_000 }

const expectCode = (code, detail) => err => {
  assert.strictEqual(err?.code, code)
  if (detail) assert.match(String(err.detail), detail)
  return true
}

// GBK bytes for "一般" and "音源", as Windows zip tools on Chinese systems write them.
const GBK_YIBAN = Buffer.from([0xd2, 0xbb, 0xb0, 0xe3])
const GBK_YINYUAN = Buffer.from([0xd2, 0xf4, 0xd4, 0xb4])

const unicodePathExtra = (rawName, name) => {
  const utf8 = Buffer.from(name, 'utf8')
  const extra = Buffer.alloc(4 + 5 + utf8.length)
  extra.writeUInt16LE(0x7075, 0)
  extra.writeUInt16LE(5 + utf8.length, 2)
  extra[4] = 1
  extra.writeUInt32LE(crc32(rawName), 5)
  utf8.copy(extra, 9)
  return extra
}

/**
 * Builds a zip archive. Each entry: { name: Buffer|string, data?: Buffer|string,
 * flags?, method?, extra?, crc?, size? }.
 */
const buildZip = entries => {
  const locals = []
  const centrals = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.isBuffer(entry.name) ? entry.name : Buffer.from(entry.name, 'utf8')
    const data = Buffer.from(entry.data ?? '')
    const method = entry.method ?? 8
    const compressed = method == 8 ? deflateRawSync(data) : data
    const flags = entry.flags ?? 0
    const extra = entry.extra ?? Buffer.alloc(0)
    const crc = entry.crc ?? crc32(data)
    const size = entry.size ?? data.length

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(size, 22)
    local.writeUInt16LE(name.length, 26)
    locals.push(local, name, compressed)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(flags, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(compressed.length, 20)
    central.writeUInt32LE(size, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt16LE(extra.length, 30)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, name, extra)

    offset += local.length + name.length + compressed.length
  }
  const directory = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(directory.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, eocd])
}

// --- zip reader ---

{
  const gbkName = Buffer.concat([Buffer.from(`${TAG}/`), GBK_YIBAN, Buffer.from('/a.js')])
  const gbkWithExtra = Buffer.concat([Buffer.from(`${TAG}/`), GBK_YINYUAN, Buffer.from('.js')])
  const zip = buildZip([
    { name: `${TAG}/`, method: 0 },
    { name: `${TAG}/优质/b.js`, data: 'utf8 flag', flags: 0x800 },
    { name: gbkName, data: 'gbk name' },
    { name: gbkWithExtra, data: 'unicode extra', extra: unicodePathExtra(gbkWithExtra, `${TAG}/音源（正确）.js`) },
    { name: `${TAG}/stored.js`, data: 'stored', method: 0 },
  ])
  const entries = readZipEntries(zip, limits)
  assert.deepStrictEqual(entries.map(entry => [entry.path, entry.data.toString()]), [
    [`${TAG}/优质/b.js`, 'utf8 flag'],
    [`${TAG}/一般/a.js`, 'gbk name'],
    [`${TAG}/音源（正确）.js`, 'unicode extra'],
    [`${TAG}/stored.js`, 'stored'],
  ])

  // A Unicode path extra whose CRC does not match the raw name is ignored.
  const staleExtra = unicodePathExtra(Buffer.from('other'), `${TAG}/wrong.js`)
  const [stale] = readZipEntries(buildZip([{ name: gbkName, data: 'x', extra: staleExtra }]), limits)
  assert.strictEqual(stale.path, `${TAG}/一般/a.js`)
}

assert.throws(() => readZipEntries(buildZip([{ name: 'a.js', data: 'x', crc: 1 }]), limits),
  expectCode('ZIP_INVALID', /checksum/))
assert.throws(() => readZipEntries(buildZip([{ name: 'a.js', data: 'x', flags: 1 }]), limits),
  expectCode('ZIP_INVALID', /encrypted/))
assert.throws(() => readZipEntries(buildZip([{ name: 'a.js', data: 'x', method: 12 }]), limits),
  expectCode('ZIP_INVALID', /compression method/))
assert.throws(() => readZipEntries(buildZip([{ name: 'a.js', data: 'x'.repeat(1_001) }]), limits),
  expectCode('ZIP_INVALID', /entry size/))
assert.throws(() => readZipEntries(buildZip(Array.from({ length: 6 }, (_, i) => ({ name: `${i}.js`, data: 'x'.repeat(900) }))), limits),
  expectCode('ZIP_INVALID', /total size/))
assert.throws(() => readZipEntries(buildZip(Array.from({ length: 51 }, (_, i) => ({ name: `${i}.js` }))), limits),
  expectCode('ZIP_INVALID', /entry count/))
// A declared size smaller than the real data must not let inflate run past it.
assert.throws(() => readZipEntries(buildZip([{ name: 'a.js', data: 'x'.repeat(500), size: 10 }]), limits),
  expectCode('ZIP_INVALID', /entry data|checksum/))
assert.throws(() => readZipEntries(Buffer.from('not a zip at all, definitely not'), limits),
  expectCode('ZIP_INVALID', /end of central directory/))

// --- release metadata ---

assert.strictEqual(getGitHubUserApiRepo(GUOYUE).layout, 'release')
assert.throws(() => parseGitHubUserApiSnapshot(GUOYUE, { commit: { sha: COMMIT_SHA } }, { truncated: false, tree: [] }),
  expectCode('GITHUB_INVALID_RESPONSE'))

const assetUrl = `https://github.com/${GUOYUE}/releases/download/${TAG}/${TAG}.zip`
const createRelease = (archive, overrides = {}) => ({
  tag_name: TAG,
  draft: false,
  assets: [
    { name: 'notes.zip', size: 10, browser_download_url: `https://github.com/${GUOYUE}/releases/download/${TAG}/notes.zip` },
    {
      name: `${TAG}.zip`,
      size: archive.length,
      browser_download_url: assetUrl,
      digest: 'sha256:' + createHash('sha256').update(archive).digest('hex'),
    },
  ],
  ...overrides,
})

{
  const archive = Buffer.from('zip')
  const release = parseGitHubUserApiRelease(GUOYUE, createRelease(archive))
  assert.strictEqual(release.version, TAG)
  assert.strictEqual(release.asset.name, `${TAG}.zip`)
  assert.strictEqual(release.asset.url, assetUrl)
  assert.strictEqual(release.asset.sha256, createHash('sha256').update(archive).digest('hex'))

  const single = parseGitHubUserApiRelease(GUOYUE, createRelease(archive, {
    assets: [{ name: 'sources.zip', size: 5, browser_download_url: assetUrl, digest: null }],
  }))
  assert.strictEqual(single.asset.name, 'sources.zip')
  assert.strictEqual(single.asset.sha256, null)

  assert.throws(() => parseGitHubUserApiRelease('pdone/lx-music-source', createRelease(archive)),
    expectCode('GITHUB_INVALID_RESPONSE'))
  assert.throws(() => parseGitHubUserApiRelease(GUOYUE, createRelease(archive, { tag_name: 'latest' })),
    expectCode('GITHUB_VERSION_NOT_FOUND'))
  assert.throws(() => parseGitHubUserApiRelease(GUOYUE, createRelease(archive, { draft: true })),
    expectCode('GITHUB_INVALID_RESPONSE'))
  assert.throws(() => parseGitHubUserApiRelease(GUOYUE, createRelease(archive, { assets: [] })),
    expectCode('GITHUB_SCRIPTS_NOT_FOUND'))
  assert.throws(() => parseGitHubUserApiRelease(GUOYUE, createRelease(archive, {
    assets: [{ name: `${TAG}.zip`, size: 5, browser_download_url: 'https://example.com/V261208.zip' }],
  })), expectCode('GITHUB_INVALID_RESPONSE'))
  assert.throws(() => parseGitHubUserApiRelease(GUOYUE, createRelease(archive, {
    assets: [{ name: `${TAG}.zip`, size: 60_000_000, browser_download_url: assetUrl }],
  })), expectCode('GITHUB_BATCH_LIMIT'))
  assert.throws(() => parseGitHubUserApiRelease(GUOYUE, createRelease(archive, {
    assets: [{ name: `${TAG}.zip`, size: 5, browser_download_url: assetUrl, digest: 'md5:abc' }],
  })), expectCode('GITHUB_INVALID_RESPONSE', /digest/))
}

// --- release archive ---

const gitBlobSha = text => createHash('sha1')
  .update(`blob ${Buffer.byteLength(text)}\0`)
  .update(text)
  .digest('hex')

const archive = buildZip([
  { name: `${TAG}/`, method: 0 },
  { name: Buffer.concat([Buffer.from(`${TAG}/`), GBK_YIBAN, Buffer.from('/a.js')]), data: 'script a' },
  { name: `${TAG}/优质/b.js`, data: 'script b', flags: 0x800 },
  { name: `${TAG}/本期更新说明.txt`, data: 'notes', flags: 0x800 },
])
const release = parseGitHubUserApiRelease(GUOYUE, createRelease(archive))

{
  const snapshot = parseGitHubUserApiReleaseArchive(GUOYUE, release, COMMIT_SHA, archive)
  assert.strictEqual(snapshot.repository, GUOYUE)
  assert.strictEqual(snapshot.version, TAG)
  assert.strictEqual(snapshot.commitSha, COMMIT_SHA)
  assert.deepStrictEqual(snapshot.files, [
    { path: `${TAG}/一般/a.js`, blobSha: gitBlobSha('script a'), size: 8, group: '一般', script: 'script a' },
    { path: `${TAG}/优质/b.js`, blobSha: gitBlobSha('script b'), size: 8, group: '优质', script: 'script b' },
  ])
  // Matches `git hash-object` for an empty file.
  assert.strictEqual(gitBlobSha(''), 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391')

  // Archives without the tag folder are placed under it.
  const flat = buildZip([{ name: '一般/c.js', data: 'c', flags: 0x800 }])
  const flatSnapshot = parseGitHubUserApiReleaseArchive(GUOYUE, parseGitHubUserApiRelease(GUOYUE, createRelease(flat)), COMMIT_SHA, flat)
  assert.deepStrictEqual(flatSnapshot.files.map(file => [file.path, file.group]), [[`${TAG}/一般/c.js`, '一般']])

  const tampered = Buffer.from(archive)
  tampered[tampered.length - 30] ^= 1
  assert.throws(() => parseGitHubUserApiReleaseArchive(GUOYUE, release, COMMIT_SHA, tampered),
    expectCode('GITHUB_INVALID_RESPONSE', /digest/))
  assert.throws(() => parseGitHubUserApiReleaseArchive(GUOYUE, release, COMMIT_SHA, archive.subarray(1)),
    expectCode('GITHUB_INVALID_RESPONSE', /size/))
  assert.throws(() => parseGitHubUserApiReleaseArchive(GUOYUE, release, 'main', archive),
    expectCode('GITHUB_INVALID_RESPONSE', /commit SHA/))

  const onlyNotes = buildZip([{ name: `${TAG}/readme.txt`, data: 'x' }])
  assert.throws(() => parseGitHubUserApiReleaseArchive(GUOYUE, parseGitHubUserApiRelease(GUOYUE, createRelease(onlyNotes)), COMMIT_SHA, onlyNotes),
    expectCode('GITHUB_SCRIPTS_NOT_FOUND'))
  const broken = buildZip([{ name: `${TAG}/a.js`, data: 'x', crc: 7 }])
  assert.throws(() => parseGitHubUserApiReleaseArchive(GUOYUE, parseGitHubUserApiRelease(GUOYUE, createRelease(broken)), COMMIT_SHA, broken),
    expectCode('GITHUB_BATCH_LIMIT', /checksum/))
}

// --- renderer client ---

const main = async() => {
  const releaseUrl = `https://api.github.com/repos/${GUOYUE}/releases/latest`
  const commitUrl = `https://api.github.com/repos/${GUOYUE}/commits/${TAG}`
  const calls = []
  const responses = new Map([
    [releaseUrl, { statusCode: 200, body: createRelease(archive) }],
    [commitUrl, { statusCode: 200, body: { sha: COMMIT_SHA } }],
    [assetUrl, { statusCode: 200, raw: archive, body: archive.toString() }],
  ])
  const request = (url, options) => {
    calls.push({ url, options })
    const response = responses.get(url)
    return { promise: response ? Promise.resolve(response) : Promise.reject(new Error(`unexpected ${url}`)) }
  }
  const client = loadTsModule(path.join(__dirname, '../src/renderer/utils/githubUserApi.js'), {
    './request': { httpFetch: request },
    '@common/utils/githubUserApi': githubUserApi,
  }).createGitHubUserApiClient(request, async() => {})

  const snapshot = await client.getSnapshot(GUOYUE)
  assert.deepStrictEqual(calls.map(call => call.url), [releaseUrl, commitUrl, assetUrl])
  assert.strictEqual(calls[2].options.follow_max, 5)
  assert.strictEqual(snapshot.files.length, 2)

  const items = await client.downloadSnapshot(snapshot)
  assert.strictEqual(calls.length, 3, 'scripts come from the archive, not the network')
  assert.deepStrictEqual(items.map(item => [item.script, item.remote]), [
    ['script a', {
      provider: 'github',
      repository: GUOYUE,
      version: TAG,
      group: '一般',
      path: `${TAG}/一般/a.js`,
      blobSha: gitBlobSha('script a'),
      commitSha: COMMIT_SHA,
    }],
    ['script b', {
      provider: 'github',
      repository: GUOYUE,
      version: TAG,
      group: '优质',
      path: `${TAG}/优质/b.js`,
      blobSha: gitBlobSha('script b'),
      commitSha: COMMIT_SHA,
    }],
  ])

  // A failed archive download surfaces as an HTTP error.
  responses.set(assetUrl, { statusCode: 404, headers: {} })
  await assert.rejects(() => client.getSnapshot(GUOYUE), expectCode('GITHUB_HTTP_ERROR'))

  console.log('GitHub user API release tests passed')
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
