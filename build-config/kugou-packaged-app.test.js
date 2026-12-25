const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')
const test = require('node:test')
const typescript = require('typescript')
const vm = require('node:vm')
const asar = require('@electron/asar')

const root = path.resolve(__dirname, '..')
const archivePath = path.join(root, 'build/win-unpacked/resources/app.asar')

const readSource = relativePath => fs.readFileSync(path.join(root, relativePath), 'utf8')

const loadTypeScriptModule = (relativePath, mocks) => {
  const filename = path.join(root, relativePath)
  const output = typescript.transpileModule(readSource(relativePath), {
    compilerOptions: {
      esModuleInterop: true,
      module: typescript.ModuleKind.CommonJS,
      target: typescript.ScriptTarget.ES2022,
    },
    fileName: filename,
  }).outputText
  const fixtureModule = new Module(filename, module)
  fixtureModule.filename = filename
  fixtureModule.paths = []
  fixtureModule.require = (request) => {
    if (Object.hasOwn(mocks, request)) return mocks[request]
    throw new Error(`Unexpected fixture dependency: ${request}`)
  }
  fixtureModule._compile(output, filename)
  return fixtureModule.exports
}

const extractVerifiedFile = (filePath) => {
  const file = asar.extractFile(archivePath, filePath)
  const metadata = asar.statFile(archivePath, filePath)
  const hash = crypto.createHash('sha256').update(file).digest('hex')

  assert.equal(hash, metadata.integrity.hash, `${filePath} failed its ASAR integrity check`)
  return file
}

const withPackagedArtifact = (t) => {
  if (fs.existsSync(archivePath)) return true
  t.skip('packaged artifact required: run npm run pack:dir')
  return false
}

test('getListDetail and getListDetailAll resolve source kg through musicSdk.kg.songList', async() => {
  const sdkCalls = []
  const musicSdk = {
    kg: {
      songList: {
        getListDetail: async(id, page) => {
          sdkCalls.push({ id, page })
          return {
            source: 'kg',
            info: {},
            list: [{ id: `${id}-${page}`, source: 'kg' }],
            total: 3,
            limit: 2,
            page,
          }
        },
      },
    },
  }
  const failIpc = async() => { throw new Error('unexpected playlist IPC') }
  const action = loadTypeScriptModule('src/renderer/store/songList/action.ts', {
    '@common/kugouMusic': loadTypeScriptModule('src/common/kugouMusic.ts', {}),
    '@common/performance/boundedCache': loadTypeScriptModule('src/common/performance/boundedCache.ts', {}),
    '@common/performance/cacheProfile': loadTypeScriptModule('src/common/performance/cacheProfile.ts', {}),
    '@renderer/utils': { deduplicationList: list => list, toNewMusicInfo: item => item },
    '@renderer/utils/musicSdk': { __esModule: true, default: musicSdk },
    '@renderer/utils/ipc': { getNeteasePlaylistDetail: failIpc, getQQMusicPlaylistDetail: failIpc },
    '@renderer/store/kugouMusic': { getKugouMusicAccountKey: () => null },
    '@renderer/store/qqMusic': { getQQMusicAccountKey: () => null },
    '@renderer/store/dailyRecommend/action': {
      getDailyRecommendPlaylistDetail: failIpc,
      loadDailyRecommendSongs: failIpc,
    },
    '@renderer/store/dailyRecommend/state': { DAILY_RECOMMEND_TEMP_LIST_ID: 'wy-daily' },
    '@renderer/store/qqDailyRecommend/action': { getQQDailyRecommendPlaylistDetail: failIpc },
    '@renderer/store/qqDailyRecommend/state': {
      QQ_DAILY_RECOMMEND_LIST_ID: 'tx-daily',
      qqDailyRecommendGeneration: { value: 0 },
    },
    '@common/utils/vueTools': { markRaw: value => value, markRawList: value => value },
    './state': {
      tags: {},
      listInfo: { list: [] },
      listDetailInfo: { list: [] },
      selectListInfo: {},
      isVisibleListDetail: { value: false },
      openSongListInputInfo: {},
    },
  })

  const detail = await action.getListDetail('kg-single', 'kg', 1, true)
  assert.equal(detail.source, 'kg')
  assert.deepEqual(sdkCalls, [{ id: 'kg-single', page: 1 }])

  sdkCalls.length = 0
  const all = await action.getListDetailAll('kg-all', 'kg', true)
  assert.deepEqual(sdkCalls, [
    { id: 'kg-all', page: 1 },
    { id: 'kg-all', page: 2 },
  ])
  assert.deepEqual(all.map(item => item.id), ['kg-all-1', 'kg-all-2'])
})

test('playSongListDetail forwards source kg to both unified detail loaders', async() => {
  const detailCalls = []
  const allCalls = []
  const tempCalls = []
  const firstSong = { id: 'first', source: 'kg' }
  const fullList = [firstSong, { id: 'second', source: 'kg' }]
  const action = loadTypeScriptModule('src/renderer/views/songList/Detail/action.ts', {
    '@renderer/store/list/state': { tempListMeta: { id: '' }, userLists: [] },
    '@renderer/plugins/Dialog': { dialog: { confirm: async() => false } },
    '@renderer/store/list/importSourceList': { importSourceList: async() => {} },
    '@renderer/store/songList/action': {
      getListDetail: async(id, source, page) => {
        detailCalls.push({ id, source, page })
        return { list: [firstSong] }
      },
      getListDetailAll: async(id, source) => {
        allCalls.push({ id, source })
        return fullList
      },
    },
    '@renderer/store/list/action': {
      createUserList: async() => {},
      setTempList: async(id, list) => { tempCalls.push({ id, list }) },
    },
    '@renderer/core/player/action': { playList: () => {} },
    '@common/constants': { LIST_IDS: { TEMP: 'temp' } },
    '@renderer/utils': { toMD5: value => value },
    '@renderer/store/dailyRecommend/state': { DAILY_RECOMMEND_TEMP_LIST_ID: 'wy-daily' },
    '@renderer/store/qqMusic': { getQQMusicAccountKey: () => null },
    '@renderer/store/qqDailyRecommend/action': { playQQDailyRecommend: async() => {} },
    '@renderer/store/qqDailyRecommend/state': { QQ_DAILY_RECOMMEND_LIST_ID: 'tx-daily' },
  })

  await action.playSongListDetail('kg-playlist', 'kg')

  assert.deepEqual(detailCalls, [{ id: 'kg-playlist', source: 'kg', page: 1 }])
  assert.deepEqual(allCalls, [{ id: 'kg-playlist', source: 'kg' }])
  assert.deepEqual(tempCalls.map(call => call.id), ['kg__kg-playlist'])
})

test('Kugou recommendation playlists open and play through their own source', () => {
  const page = readSource('src/renderer/views/KugouRecommend/index.vue')
  const card = readSource('src/renderer/views/songList/PlaylistCard.vue')

  assert.match(page, /<playlist-card v-for="playlist in playlists" [^>]*:playlist="playlist"/)
  assert.match(card, /const \{ source, id, name, img \} = props\.playlist[\s\S]*?query: \{\s*source,\s*id,/)
  assert.match(card, /togglePlaylist\(playlist\.id, playlist\.source\)/)
})

test('packaged main chunks include the shared Kugou client and PNG encoder', t => {
  if (!withPackagedArtifact(t)) return

  const manifest = JSON.parse(extractVerifiedFile('package.json').toString('utf8'))
  const mainPath = manifest.main.replace(/^\.\//, '')
  const main = extractVerifiedFile(mainPath).toString('utf8')
  new vm.Script(main, { filename: mainPath })
  // Only inspect chunks referenced by the webpack entry. Older builds may leave other files in dist.
  const sources = [main]
  for (const [, id] of main.matchAll(/\.e\((\d+)\)/g)) {
    sources.push(extractVerifiedFile(path.posix.join(path.posix.dirname(mainPath), `${id}.js`)).toString('utf8'))
  }
  for (const endpoint of ['/v2/get_userinfo_qrcode', '/v7/get_all_list', '/v2/special_recommend']) {
    assert.ok(sources.some(source => source.includes(endpoint)), `missing bundled endpoint ${endpoint}`)
  }
  assert.ok(sources.some(source => /\.toDataURL\s*=\s*function/.test(source) && source.includes('data:image/png;base64,')))
})
