const assert = require('node:assert')
const path = require('node:path')

const loadTsModule = require('./test-utils/load-ts-module')

const githubUserApi = require('../src/common/utils/githubUserApi')
const {
  GITHUB_USER_API_LIMITS,
  GITHUB_USER_API_REPOS,
  getGitHubUserApiRepo,
  getGitHubUserApiSourceGroup,
  formatGitHubUserApiName,
  createGitHubUserApiError,
  parseGitHubUserApiSnapshot,
  buildGitHubUserApiRawUrl,
  buildGitHubUserApiCdnUrl,
  downloadGitHubUserApiScripts,
} = require('../src/common/utils/githubUserApi')

const repository = 'pdone/lx-music-source'
const commitSha = 'a'.repeat(40)
const branchUrl = `https://api.github.com/repos/${repository}/branches/main`
const treeUrl = `https://api.github.com/repos/${repository}/git/trees/${commitSha}?recursive=1`

const expectGitHubError = code => err => {
  assert.strictEqual(err?.code, code)
  return true
}

const createTreeData = (entries, truncated = false) => ({
  truncated,
  tree: entries,
})
const createTreeEntry = path => ({
  type: 'tree',
  path,
  sha: '9'.repeat(40),
})

const createSnapshot = files => ({
  repository,
  commitSha,
  version: 'main',
  files,
})

const createResponseRequest = responses => {
  const calls = []
  const request = (url, options) => {
    calls.push({ url, options })
    const response = responses.get(url)
    return {
      promise: response instanceof Error
        ? Promise.reject(response)
        : Promise.resolve(response),
    }
  }
  request.calls = calls
  return request
}

const loadGitHubUserApiClient = request => loadTsModule(
  path.join(__dirname, '../src/renderer/utils/githubUserApi.js'),
  {
    './request': { httpFetch: request },
    '@common/utils/githubUserApi': githubUserApi,
  },
)

const treeData = createTreeData([
  createTreeEntry('fish'),
  createTreeEntry('中文 音源'),
  createTreeEntry('.github'),
  { type: 'blob', path: 'fish/1.9.0.js', sha: 'a'.repeat(40), size: 120 },
  { type: 'blob', path: 'fish/latest.js', sha: 'b'.repeat(40), size: 220 },
  { type: 'blob', path: '中文 音源/latest.js', sha: 'c'.repeat(40), size: 320 },
  ...[
    'README.md', 'outside.js', 'latest.js', '.github/latest.js',
    'fish/archive/latest.js', 'fish/latest.js.map', 'fish/latest.json',
    'v260724/online/old.js', '../latest.js', '/latest.js',
  ].map(path => ({ type: 'blob', path, sha: 'd'.repeat(40), size: 10 })),
  { type: 'tree', path: 'directory/latest.js', sha: 'e'.repeat(40) },
  { type: 'commit', path: 'submodule/latest.js', sha: 'f'.repeat(40) },
])

assert.deepStrictEqual(GITHUB_USER_API_LIMITS, {
  maxScriptBytes: 9_000_000,
  maxFiles: 200,
  maxTotalBytes: 50_000_000,
  maxConcurrency: 4,
  maxArchiveBytes: 50_000_000,
  maxArchiveEntries: 500,
})
assert(Object.isFrozen(GITHUB_USER_API_LIMITS))

const customError = createGitHubUserApiError('GITHUB_TEST', 'detail')
assert(customError instanceof Error)
assert.strictEqual(customError.code, 'GITHUB_TEST')
assert.strictEqual(customError.detail, 'detail')
assert.match(customError.message, /GITHUB_TEST: detail/)

const snapshot = parseGitHubUserApiSnapshot(
  repository,
  { commit: { sha: commitSha } },
  treeData,
)

assert.strictEqual(snapshot.repository, repository)
assert.strictEqual(snapshot.version, 'main')
assert.strictEqual(snapshot.commitSha, commitSha)
assert.deepStrictEqual(snapshot.files, [
  { path: 'fish/latest.js', blobSha: 'b'.repeat(40), size: 220, group: 'fish' },
  { path: '中文 音源/latest.js', blobSha: 'c'.repeat(40), size: 320, group: '中文 音源' },
])

assert.strictEqual(
  buildGitHubUserApiRawUrl(repository, commitSha, snapshot.files[1].path),
  `https://raw.githubusercontent.com/pdone/lx-music-source/${commitSha}/%E4%B8%AD%E6%96%87%20%E9%9F%B3%E6%BA%90/latest.js`,
)
assert.strictEqual(
  buildGitHubUserApiCdnUrl(repository, commitSha, snapshot.files[1].path),
  `https://cdn.jsdelivr.net/gh/pdone/lx-music-source@${commitSha}/%E4%B8%AD%E6%96%87%20%E9%9F%B3%E6%BA%90/latest.js`,
)

assert.throws(
  () => buildGitHubUserApiRawUrl(repository, 'bad', snapshot.files[0].path),
  expectGitHubError('GITHUB_INVALID_RESPONSE'),
)

assert.throws(
  () => parseGitHubUserApiSnapshot(repository, { commit: { sha: commitSha } }, createTreeData([], true)),
  expectGitHubError('GITHUB_TREE_TRUNCATED'),
)
assert.throws(
  () => parseGitHubUserApiSnapshot(repository, { commit: { sha: commitSha } }, createTreeData([])),
  expectGitHubError('GITHUB_SCRIPTS_NOT_FOUND'),
)
assert.throws(
  () => parseGitHubUserApiSnapshot(repository, { commit: { sha: 'bad' } }, createTreeData([])),
  expectGitHubError('GITHUB_INVALID_RESPONSE'),
)
assert.throws(
  () => parseGitHubUserApiSnapshot(repository, { commit: { sha: commitSha } }, null),
  expectGitHubError('GITHUB_INVALID_RESPONSE'),
)
assert.throws(
  () => parseGitHubUserApiSnapshot(repository, { commit: { sha: commitSha } }, createTreeData([null])),
  expectGitHubError('GITHUB_INVALID_RESPONSE'),
)
assert.throws(
  () => parseGitHubUserApiSnapshot(repository, { commit: { sha: commitSha } }, createTreeData([
    createTreeEntry('v260724'),
    { type: 'blob', path: 'v260724/group/bad.js', sha: 'bad', size: 1 },
  ])),
  expectGitHubError('GITHUB_INVALID_RESPONSE'),
)
assert.throws(
  () => parseGitHubUserApiSnapshot(repository, { commit: { sha: commitSha } }, createTreeData([
    createTreeEntry('v260724'),
    { type: 'commit', path: 'v260724/submodule', sha: 'bad' },
    {
      type: 'blob',
      path: 'fish/latest.js',
      sha: '1'.repeat(40),
      size: 1,
    },
  ])),
  expectGitHubError('GITHUB_INVALID_RESPONSE'),
)
assert.throws(
  () => parseGitHubUserApiSnapshot(repository, { commit: { sha: commitSha } }, createTreeData([
    { type: 'tree', path: 'v260724', sha: 'bad' },
    {
      type: 'blob',
      path: 'fish/latest.js',
      sha: '1'.repeat(40),
      size: 1,
    },
  ])),
  expectGitHubError('GITHUB_INVALID_RESPONSE'),
)
assert.throws(
  () => parseGitHubUserApiSnapshot(repository, { commit: { sha: commitSha } }, createTreeData([
    createTreeEntry('v260724'),
  ])),
  expectGitHubError('GITHUB_SCRIPTS_NOT_FOUND'),
)
assert.throws(
  () => parseGitHubUserApiSnapshot(repository, { commit: { sha: commitSha } }, createTreeData([
    createTreeEntry('v260724'),
    ...Array.from({ length: 201 }, (_, index) => ({
      type: 'blob',
      path: `source-${index}/latest.js`,
      sha: index.toString(16).padStart(40, '0'),
      size: 1,
    })),
  ])),
  expectGitHubError('GITHUB_BATCH_LIMIT'),
)
assert.throws(
  () => parseGitHubUserApiSnapshot(repository, { commit: { sha: commitSha } }, createTreeData([
    createTreeEntry('v260724'),
    {
      type: 'blob',
      path: 'fish/latest.js',
      sha: '1'.repeat(40),
      size: 9_000_001,
    },
  ])),
  expectGitHubError('GITHUB_BATCH_LIMIT'),
)
assert.throws(
  () => parseGitHubUserApiSnapshot(repository, { commit: { sha: commitSha } }, createTreeData([
    createTreeEntry('v260724'),
    ...Array.from({ length: 6 }, (_, index) => ({
      type: 'blob',
      path: `source-${index}/latest.js`,
      sha: String(index + 1).repeat(40),
      size: 8_500_000,
    })),
  ])),
  expectGitHubError('GITHUB_BATCH_LIMIT'),
)

const IKUN = 'Macrohard0001/lx-ikun-music-sources'
const astral = '𝖧౿ᥣᥣ𝗈 Ԝ𝗈𝗋ᥣᑯ260809.js'
const ikunTree = createTreeData([
  createTreeEntry('v260724'), createTreeEntry('V260817'), createTreeEntry('files'),
  { type: 'blob', path: 'V260817/推荐/屿溪-终章.js', sha: '1'.repeat(40), size: 10 },
  { type: 'blob', path: `V260817/其他/${astral}`, sha: '2'.repeat(40), size: 10 },
  { type: 'blob', path: 'V260817/root.JS', sha: '3'.repeat(40), size: 10 },
  { type: 'blob', path: 'V260817/推荐/readme.md', sha: '4'.repeat(40), size: 10 },
  { type: 'blob', path: 'v260724/online/old.js', sha: '5'.repeat(40), size: 10 },
  { type: 'blob', path: 'files/x.js', sha: '6'.repeat(40), size: 10 },
])
const ikunSnapshot = parseGitHubUserApiSnapshot(IKUN, { commit: { sha: commitSha } }, ikunTree)
assert.strictEqual(ikunSnapshot.repository, IKUN)
assert.strictEqual(ikunSnapshot.version, 'V260817')
assert.deepStrictEqual(ikunSnapshot.files.map(f => [f.path, f.group]), [
  ['V260817/推荐/屿溪-终章.js', '推荐'],
  [`V260817/其他/${astral}`, '其他'],
  ['V260817/root.JS', 'V260817'],
])
// 分级合集：总数超限时丢掉最深一层（全版本收集/<系列>/），保留 A级…E级
{
  const blob = (path, index) => ({ type: 'blob', path, sha: index.toString(16).padStart(40, '0'), size: 10 })
  const graded = Array.from({ length: 150 }, (_, i) => blob(`V261204/${'ABCDE'[i % 5]}级/${String(i).padStart(3, '0')}_[${'ABCDE'[i % 5]}]源${i}.js`, i + 1))
  const archive = Array.from({ length: 300 }, (_, i) => blob(`V261204/全版本收集/系列${i % 40}/${i}.js`, i + 1000))
  const tree = createTreeData([createTreeEntry('V261204'), ...graded, ...archive])
  const snapshot = parseGitHubUserApiSnapshot(IKUN, { commit: { sha: commitSha } }, tree)
  assert.strictEqual(snapshot.files.length, 150)
  assert.deepStrictEqual([...new Set(snapshot.files.map(f => f.group))], ['A级', 'B级', 'C级', 'D级', 'E级'])

  // Within the limits nothing is dropped, deeper folders included.
  const small = parseGitHubUserApiSnapshot(IKUN, { commit: { sha: commitSha } }, createTreeData([
    createTreeEntry('V261204'), ...graded.slice(0, 5), ...archive.slice(0, 5),
  ]))
  assert.strictEqual(small.files.length, 10)

  // Too many even at the top level is still refused.
  const flat = Array.from({ length: 201 }, (_, i) => blob(`V261204/A级/${i}.js`, i + 1))
  assert.throws(() => parseGitHubUserApiSnapshot(IKUN, { commit: { sha: commitSha } }, createTreeData([
    createTreeEntry('V261204'), ...flat,
  ])), expectGitHubError('GITHUB_BATCH_LIMIT'))
}
// 最新版本目录没有脚本 → 不回退旧目录
assert.throws(() => parseGitHubUserApiSnapshot(IKUN, { commit: { sha: commitSha } }, createTreeData([
  createTreeEntry('v260724'), createTreeEntry('V260817'),
  { type: 'blob', path: 'v260724/online/old.js', sha: '5'.repeat(40), size: 10 },
])), expectGitHubError('GITHUB_SCRIPTS_NOT_FOUND'))
assert.throws(() => parseGitHubUserApiSnapshot(IKUN, { commit: { sha: commitSha } }, createTreeData([
  { type: 'blob', path: 'fish/latest.js', sha: '1'.repeat(40), size: 1 },
])), expectGitHubError('GITHUB_VERSION_NOT_FOUND'))
assert.throws(() => parseGitHubUserApiSnapshot('someone/else', { commit: { sha: commitSha } }, treeData),
  expectGitHubError('GITHUB_INVALID_RESPONSE'))
assert.throws(() => buildGitHubUserApiRawUrl('someone/else', commitSha, 'a.js'),
  expectGitHubError('GITHUB_INVALID_RESPONSE'))
assert.strictEqual(
  buildGitHubUserApiRawUrl(IKUN, commitSha, '(推荐)裤佬SVIP音源（酷狗挂了）.js'),
  `https://raw.githubusercontent.com/${IKUN}/${commitSha}/${encodeURIComponent('(推荐)裤佬SVIP音源（酷狗挂了）.js')}`,
)
// 仓库表
assert(Object.isFrozen(GITHUB_USER_API_REPOS))
assert.deepStrictEqual(GITHUB_USER_API_REPOS.map(r => [r.key, r.repository, r.branch, r.layout]), [
  ['pdone', 'pdone/lx-music-source', 'main', 'latest'],
  ['ikun', IKUN, 'main', 'versioned'],
  ['guoyue', 'guoyue2010/lxmusic-', 'main', 'release'],
])
assert(GITHUB_USER_API_REPOS.every(Object.isFrozen))
assert.strictEqual(getGitHubUserApiRepo(IKUN).key, 'ikun')
assert.strictEqual(getGitHubUserApiRepo('someone/else'), null)
assert.strictEqual(getGitHubUserApiRepo(undefined), null)
// group 规则
assert.strictEqual(getGitHubUserApiSourceGroup('pdone/lx-music-source', 'main', 'fish/latest.js'), 'fish')
assert.strictEqual(getGitHubUserApiSourceGroup('pdone/lx-music-source', 'v260724', 'fish/latest.js'), null)
assert.strictEqual(getGitHubUserApiSourceGroup(IKUN, 'V260817', 'V260817/推荐/a.js'), '推荐')
assert.strictEqual(getGitHubUserApiSourceGroup(IKUN, 'V260817', 'V260817/a.js'), 'V260817')
for (const bad of ['V260818/推荐/a.js', 'V260817/../a.js', 'V260817//a.js', 'V260817/推荐\\a.js', 'V260817/.js', 'V260817/a.json'])
  assert.strictEqual(getGitHubUserApiSourceGroup(IKUN, 'V260817', bad), null, bad)
assert.strictEqual(getGitHubUserApiSourceGroup(IKUN, 'main', 'main/a.js'), null)
assert.strictEqual(getGitHubUserApiSourceGroup('someone/else', 'main', 'fish/latest.js'), null)
// 显示名
assert.strictEqual(formatGitHubUserApiName('非常刀 v5', { repository: IKUN }), '非常刀 v5 · ikun')
assert.strictEqual(formatGitHubUserApiName('fish', { repository: 'pdone/lx-music-source' }), 'fish · pdone')
assert.strictEqual(formatGitHubUserApiName('local', undefined), 'local')
assert.strictEqual(formatGitHubUserApiName('aya `https://t.me/aya_app_tool`', { repository: 'guoyue2010/lxmusic-' }), 'aya · guoyue')
assert.strictEqual(githubUserApi.formatUserApiName('aya `https://t.me/aya_app_tool`'), 'aya')
assert.strictEqual(githubUserApi.formatUserApiName('x `www.example.com` y'), 'x y')
// Only backtick-quoted links go; code spans and names that are nothing but a link stay.
assert.strictEqual(githubUserApi.formatUserApiName('a `code` b'), 'a `code` b')
assert.strictEqual(githubUserApi.formatUserApiName('`https://t.me/x`'), '`https://t.me/x`')
assert.strictEqual(githubUserApi.formatUserApiName(undefined), undefined)
assert.strictEqual(formatGitHubUserApiName('x', { repository: 'someone/else' }), 'x')

const main = async() => {
  // 下载结果带仓库
  const [ikunDownloaded] = await downloadGitHubUserApiScripts(ikunSnapshot, async() => 'script')
  assert.strictEqual(ikunDownloaded.remote.repository, IKUN)
  assert.strictEqual(ikunDownloaded.remote.version, 'V260817')

  // 客户端按仓库取快照
  const ikunBranchUrl = `https://api.github.com/repos/${IKUN}/branches/main`
  const ikunTreeUrl = `https://api.github.com/repos/${IKUN}/git/trees/${commitSha}?recursive=1`
  const ikunRequest = createResponseRequest(new Map([
    [ikunBranchUrl, { statusCode: 200, body: { commit: { sha: commitSha } } }],
    [ikunTreeUrl, { statusCode: 200, body: ikunTree }],
  ]))
  const ikunClient = loadGitHubUserApiClient(ikunRequest).createGitHubUserApiClient(ikunRequest, async() => {})
  const fromClient = await ikunClient.getSnapshot(IKUN)
  assert.strictEqual(fromClient.version, 'V260817')
  assert.strictEqual(fromClient.repository, IKUN)
  assert.deepStrictEqual(ikunRequest.calls.map(c => c.url), [ikunBranchUrl, ikunTreeUrl])
  await assert.rejects(ikunClient.getSnapshot('someone/else'), expectGitHubError('GITHUB_INVALID_RESPONSE'))
  assert.strictEqual(ikunRequest.calls.length, 2) // 未知仓库不发请求

  // ikun 下载回退到 jsDelivr
  const ikunFile = fromClient.files[0]
  const ikunRawUrl = buildGitHubUserApiRawUrl(IKUN, commitSha, ikunFile.path)
  const ikunCdnUrl = `https://cdn.jsdelivr.net/gh/${IKUN}@${commitSha}/${ikunFile.path.split('/').map(encodeURIComponent).join('/')}`
  const ikunFallbackRequest = createResponseRequest(new Map([
    [ikunRawUrl, { statusCode: 404, body: 'missing' }],
    [ikunCdnUrl, { statusCode: 200, body: '/* @name ikun CDN */' }],
  ]))
  const ikunFallback = await loadGitHubUserApiClient(ikunFallbackRequest)
    .createGitHubUserApiClient(ikunFallbackRequest, async() => {})
    .downloadSnapshot({ ...fromClient, files: [ikunFile] })
  assert.strictEqual(ikunFallback[0].script, '/* @name ikun CDN */')
  assert.strictEqual(ikunFallback[0].remote.repository, IKUN)
  assert.deepStrictEqual(ikunFallbackRequest.calls.map(c => c.url), [ikunRawUrl, ikunCdnUrl])

  const clientTreeData = createTreeData([
    createTreeEntry('中文 音源'),
    { type: 'blob', path: '中文 音源/latest.js', sha: 'b'.repeat(40), size: 120 },
  ])
  const rawUrl = buildGitHubUserApiRawUrl(repository, commitSha, '中文 音源/latest.js')
  const cdnUrl = buildGitHubUserApiCdnUrl(repository, commitSha, '中文 音源/latest.js')
  const request = createResponseRequest(new Map([
    [branchUrl, { statusCode: 200, body: { commit: { sha: commitSha } } }],
    [treeUrl, { statusCode: 200, body: clientTreeData }],
    [rawUrl, { statusCode: 200, body: '/* @name GitHub source */' }],
  ]))
  const {
    createGitHubUserApiClient,
    getGitHubUserApiSnapshot,
    downloadGitHubUserApiSnapshot,
  } = loadGitHubUserApiClient(request)

  const discoveredSnapshot = await getGitHubUserApiSnapshot(repository)
  assert.deepStrictEqual(discoveredSnapshot, {
    repository,
    commitSha,
    version: 'main',
    files: [{
      path: '中文 音源/latest.js',
      blobSha: 'b'.repeat(40),
      size: 120,
      group: '中文 音源',
    }],
  })
  assert.deepStrictEqual(request.calls.slice(0, 2), [
    {
      url: branchUrl,
      options: {
        headers: { Accept: 'application/vnd.github+json' },
        follow_max: 3,
        timeout: 15_000,
      },
    },
    {
      url: treeUrl,
      options: {
        headers: { Accept: 'application/vnd.github+json' },
        follow_max: 3,
        timeout: 15_000,
      },
    },
  ])

  const downloaded = await downloadGitHubUserApiSnapshot(discoveredSnapshot)
  assert.deepStrictEqual(downloaded, [{
    script: '/* @name GitHub source */',
    remote: {
      provider: 'github',
      repository,
      version: 'main',
      group: '中文 音源',
      path: '中文 音源/latest.js',
      blobSha: 'b'.repeat(40),
      commitSha,
    },
  }])
  assert.deepStrictEqual(request.calls[2], {
    url: rawUrl,
    options: { format: 'text', follow_max: 3, timeout: 30_000 },
  })
  const rawScriptCases = [
    {
      response: { statusCode: 200, body: {}, raw: Buffer.from('{}') },
      expected: '{}',
    },
    {
      response: {
        statusCode: 200,
        body: 'JSON string source',
        raw: Uint8Array.from(Buffer.from('"JSON string source"')),
      },
      expected: '"JSON string source"',
    },
  ]
  for (const { response, expected } of rawScriptCases) {
    const rawRequest = createResponseRequest(new Map([[rawUrl, response]]))
    const rawDownloads = await createGitHubUserApiClient(rawRequest)
      .downloadSnapshot(discoveredSnapshot)
    assert.strictEqual(rawDownloads[0].script, expected)
  }

  const resetError = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })
  const retryCalls = []
  const retryDelays = []
  let branchAttempts = 0
  const retryRequest = (url, options) => {
    retryCalls.push({ url, options })
    if (url == branchUrl && branchAttempts++ == 0) {
      return { promise: Promise.reject(resetError) }
    }
    return {
      promise: Promise.resolve(url == branchUrl
        ? { statusCode: 200, body: { commit: { sha: commitSha } } }
        : { statusCode: 200, body: clientTreeData }),
    }
  }
  const retrySnapshot = await createGitHubUserApiClient(
    retryRequest,
    async delay => { retryDelays.push(delay) },
  ).getSnapshot(repository)
  assert.deepStrictEqual(retrySnapshot, discoveredSnapshot)
  assert.strictEqual(retryCalls.length, 3)
  assert.deepStrictEqual(retryCalls[0], retryCalls[1])
  assert.deepStrictEqual(retryDelays, [250])

  let exhaustedAttempts = 0
  const exhaustedDelays = []
  const exhaustedRequest = () => {
    exhaustedAttempts++
    return { promise: Promise.reject(resetError) }
  }
  await assert.rejects(
    createGitHubUserApiClient(
      exhaustedRequest,
      async delay => { exhaustedDelays.push(delay) },
    ).getSnapshot(repository),
    err => err === resetError,
  )
  assert.strictEqual(exhaustedAttempts, 3)
  assert.deepStrictEqual(exhaustedDelays, [250, 1_000])

  const fallbackCalls = []
  const fallbackRequest = (url, options) => {
    fallbackCalls.push({ url, options })
    return {
      promise: url == rawUrl
        ? Promise.reject(resetError)
        : Promise.resolve({ statusCode: 200, body: '/* @name CDN source */' }),
    }
  }
  const fallbackDownloads = await createGitHubUserApiClient(fallbackRequest)
    .downloadSnapshot(discoveredSnapshot)
  assert.strictEqual(fallbackDownloads[0].script, '/* @name CDN source */')
  assert.deepStrictEqual(fallbackCalls.map(call => call.url), [rawUrl, cdnUrl])

  const cdnRetryCalls = []
  const cdnRetryDelays = []
  let cdnAttempts = 0
  const cdnRetryRequest = (url, options) => {
    cdnRetryCalls.push({ url, options })
    return {
      promise: url == rawUrl || cdnAttempts++ == 0
        ? Promise.reject(resetError)
        : Promise.resolve({ statusCode: 200, body: '/* @name Retried CDN source */' }),
    }
  }
  const cdnRetryDownloads = await createGitHubUserApiClient(
    cdnRetryRequest,
    async delay => { cdnRetryDelays.push(delay) },
  ).downloadSnapshot(discoveredSnapshot)
  assert.strictEqual(cdnRetryDownloads[0].script, '/* @name Retried CDN source */')
  assert.deepStrictEqual(cdnRetryCalls.map(call => call.url), [rawUrl, cdnUrl, cdnUrl])
  assert.deepStrictEqual(cdnRetryDelays, [250])

  const httpFallbackRequest = createResponseRequest(new Map([
    [rawUrl, { statusCode: 404, body: 'missing' }],
    [cdnUrl, { statusCode: 200, body: '/* @name HTTP fallback source */' }],
  ]))
  const httpFallbackDownloads = await createGitHubUserApiClient(httpFallbackRequest)
    .downloadSnapshot(discoveredSnapshot)
  assert.strictEqual(httpFallbackDownloads[0].script, '/* @name HTTP fallback source */')
  assert.deepStrictEqual(httpFallbackRequest.calls.map(call => call.url), [rawUrl, cdnUrl])

  const expectClientError = async(responses, operation, code, detail) => {
    const errorRequest = createResponseRequest(new Map(responses))
    const client = createGitHubUserApiClient(errorRequest)
    await assert.rejects(
      operation(client),
      err => {
        assert.strictEqual(err?.code, code)
        assert.match(err?.detail ?? '', detail)
        return true
      },
    )
    return errorRequest
  }

  const transportError = new Error('transport failed')
  const transportRequest = createResponseRequest(new Map([[branchUrl, transportError]]))
  await assert.rejects(
    createGitHubUserApiClient(transportRequest).getSnapshot(repository),
    err => err === transportError,
  )
  assert.strictEqual(transportRequest.calls.length, 1)

  await expectClientError(
    [
      [branchUrl, { statusCode: 200, body: { commit: { sha: commitSha } } }],
      [treeUrl, { statusCode: 502, body: {} }],
    ],
    client => client.getSnapshot(repository),
    'GITHUB_HTTP_ERROR',
    /502.*git\/trees/,
  )
  await expectClientError(
    [
      [branchUrl, { statusCode: 200, body: { commit: { sha: commitSha } } }],
      [treeUrl, {
        statusCode: 403,
        headers: {
          'x-ratelimit-remaining': '0',
          'x-ratelimit-reset': '1784950001',
        },
        body: {},
      }],
    ],
    client => client.getSnapshot(repository),
    'GITHUB_RATE_LIMIT',
    /^1784950001$/,
  )

  await expectClientError(
    [[branchUrl, { statusCode: 500, body: {} }]],
    client => client.getSnapshot(repository),
    'GITHUB_HTTP_ERROR',
    /500.*branches\/main/,
  )
  await expectClientError(
    [[branchUrl, {
      statusCode: 403,
      headers: {
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': '1784950000',
      },
      body: {},
    }]],
    client => client.getSnapshot(repository),
    'GITHUB_RATE_LIMIT',
    /^1784950000$/,
  )
  const malformedRequest = await expectClientError(
    [[branchUrl, { statusCode: 200, body: { commit: { sha: 'bad' } } }]],
    client => client.getSnapshot(repository),
    'GITHUB_INVALID_RESPONSE',
    /commit SHA/,
  )
  assert.strictEqual(malformedRequest.calls.length, 1)
  await expectClientError(
    [
      [rawUrl, { statusCode: 404, body: 'missing' }],
      [cdnUrl, { statusCode: 404, body: 'missing' }],
    ],
    client => client.downloadSnapshot(discoveredSnapshot),
    'GITHUB_HTTP_ERROR',
    /404.*cdn\.jsdelivr\.net/,
  )
  await expectClientError(
    [[rawUrl, { statusCode: 200, body: Buffer.from('not text') }]],
    client => client.downloadSnapshot(discoveredSnapshot),
    'GITHUB_INVALID_SCRIPT',
    /中文 音源\/latest\.js/,
  )

  const concurrencySnapshot = createSnapshot(Array.from({ length: 9 }, (_, index) => ({
    path: `source-${index}/latest.js`,
    blobSha: index.toString(16).padStart(40, '0'),
    size: 1,
    group: `source-${index}`,
  })))
  let active = 0
  let maxActive = 0
  const scripts = await downloadGitHubUserApiScripts(concurrencySnapshot, async file => {
    active++
    maxActive = Math.max(maxActive, active)
    const index = Number.parseInt(file.group.substring('source-'.length))
    await new Promise(resolve => setTimeout(resolve, (9 - index) % 4))
    active--
    return `script-${index}`
  })

  assert.strictEqual(maxActive, 4)
  assert.deepStrictEqual(scripts.map(item => item.script), Array.from(
    { length: 9 },
    (_, index) => `script-${index}`,
  ))
  assert.deepStrictEqual(scripts[0].remote, {
    provider: 'github',
    repository,
    version: 'main',
    group: 'source-0',
    path: 'source-0/latest.js',
    blobSha: '0'.repeat(40),
    commitSha,
  })
  assert.deepStrictEqual(Object.keys(scripts[0].remote), [
    'provider',
    'repository',
    'version',
    'group',
    'path',
    'blobSha',
    'commitSha',
  ])

  const observeControlledFailure = async rejectionReason => {
    const queuedSnapshot = createSnapshot(Array.from({ length: 6 }, (_, index) => ({
      path: `source-${index}/latest.js`,
      blobSha: index.toString(16).padStart(40, '0'),
      size: 1,
      group: `source-${index}`,
    })))
    const started = []
    const controls = []
    let active = 0
    const controlledDownload = downloadGitHubUserApiScripts(queuedSnapshot, file => {
      const index = Number.parseInt(file.group.substring('source-'.length))
      started.push(index)
      active++
      if (index >= GITHUB_USER_API_LIMITS.maxConcurrency) {
        active--
        return Promise.resolve(`unexpected-${index}`)
      }
      return new Promise((resolve, reject) => {
        controls[index] = {
          resolve(script) {
            active--
            resolve(script)
          },
          reject(reason) {
            active--
            reject(reason)
          },
        }
      })
    })
    await new Promise(resolve => setImmediate(resolve))
    const initialStarted = started.slice()
    const initialActive = active

    let downloadSettled = false
    const outcomePromise = controlledDownload.then(
      value => ({ status: 'fulfilled', value }),
      reason => ({ status: 'rejected', reason }),
    ).finally(() => {
      downloadSettled = true
    })
    controls[0].reject(rejectionReason)
    await new Promise(resolve => setImmediate(resolve))
    const settledBeforeActive = downloadSettled
    controls.slice(1).forEach(control => control.resolve('started before failure'))
    const outcome = await outcomePromise

    return {
      outcome,
      initialStarted,
      initialActive,
      settledBeforeActive,
      finalStarted: started,
      finalActive: active,
    }
  }

  const controlledError = new Error('controlled failure')
  const controlledCases = []
  for (const reason of [controlledError, undefined, null]) {
    controlledCases.push({ reason, observation: await observeControlledFailure(reason) })
  }
  for (const { reason, observation } of controlledCases) {
    assert.deepStrictEqual(observation.initialStarted, [0, 1, 2, 3])
    assert.strictEqual(observation.initialActive, 4)
    assert.strictEqual(observation.settledBeforeActive, false)
    assert.strictEqual(observation.outcome.status, 'rejected', `rejection reason: ${String(reason)}`)
    assert.strictEqual(observation.outcome.reason, reason)
    assert.deepStrictEqual(observation.finalStarted, [0, 1, 2, 3])
    assert.strictEqual(observation.finalActive, 0)
  }

  const exactCountSnapshot = parseGitHubUserApiSnapshot(
    repository,
    { commit: { sha: commitSha } },
    createTreeData([
      createTreeEntry('v260724'),
      ...Array.from({ length: 200 }, (_, index) => ({
        type: 'blob',
        path: `source-${index}/latest.js`,
        sha: index.toString(16).padStart(40, '0'),
        size: 1,
      })),
    ]),
  )
  const exactCountDownloads = await downloadGitHubUserApiScripts(
    exactCountSnapshot,
    async() => 'x',
  )
  assert.strictEqual(exactCountDownloads.length, 200)

  const exactSizes = [9_000_000, 9_000_000, 9_000_000, 9_000_000, 9_000_000, 5_000_000]
  const exactTotalSnapshot = parseGitHubUserApiSnapshot(
    repository,
    { commit: { sha: commitSha } },
    createTreeData([
      createTreeEntry('v260724'),
      ...exactSizes.map((size, index) => ({
        type: 'blob',
        path: `source-${index}/latest.js`,
        sha: String(index + 1).repeat(40),
        size,
      })),
    ]),
  )
  const exactScript = '\u754c'.repeat(3_000_000)
  const exactRemainder = 'x'.repeat(5_000_000)
  const exactTotalDownloads = await downloadGitHubUserApiScripts(exactTotalSnapshot, async file => {
    return file.size == GITHUB_USER_API_LIMITS.maxScriptBytes ? exactScript : exactRemainder
  })
  assert.strictEqual(Buffer.byteLength(exactTotalDownloads[0].script, 'utf8'), 9_000_000)
  assert.strictEqual(exactTotalDownloads.reduce(
    (total, item) => total + Buffer.byteLength(item.script, 'utf8'),
    0,
  ), 50_000_000)

  const downloadError = new Error('download failed')
  await assert.rejects(
    downloadGitHubUserApiScripts(snapshot, async file => {
      if (file.path.endsWith('latest.js')) throw downloadError
      return '/* @name OK */'
    }),
    err => err === downloadError,
  )
  await assert.rejects(
    downloadGitHubUserApiScripts(snapshot, async() => Buffer.from('not a string')),
    expectGitHubError('GITHUB_INVALID_SCRIPT'),
  )
  await assert.rejects(
    downloadGitHubUserApiScripts(createSnapshot([{
      path: 'online/latest.js',
      blobSha: '1'.repeat(40),
      size: 1,
      group: 'online',
    }]), async() => 'x'.repeat(9_000_001)),
    expectGitHubError('GITHUB_BATCH_LIMIT'),
  )
  await assert.rejects(
    downloadGitHubUserApiScripts(createSnapshot([{
      path: 'online/latest.js',
      blobSha: '2'.repeat(40),
      size: 1,
      group: 'online',
    }]), async() => '\u754c'.repeat(3_000_001)),
    expectGitHubError('GITHUB_BATCH_LIMIT'),
  )
  await assert.rejects(
    downloadGitHubUserApiScripts(createSnapshot(Array.from({ length: 6 }, (_, index) => ({
      path: `source-${index}/latest.js`,
      blobSha: String(index + 1).repeat(40),
      size: 1,
      group: `source-${index}`,
    }))), async() => 'x'.repeat(8_500_000)),
    expectGitHubError('GITHUB_BATCH_LIMIT'),
  )
  let fetched = false
  await assert.rejects(
    downloadGitHubUserApiScripts(createSnapshot(Array.from({ length: 201 }, (_, index) => ({
      path: `source-${index}/latest.js`,
      blobSha: index.toString(16).padStart(40, '0'),
      size: 1,
      group: `source-${index}`,
    }))), async() => {
      fetched = true
      return 'script'
    }),
    expectGitHubError('GITHUB_BATCH_LIMIT'),
  )
  assert.strictEqual(fetched, false)

  console.log('GitHub user API helper tests passed')
}

main().catch(err => {
  console.error(err)
  process.exitCode = 1
})
