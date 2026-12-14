const assert = require('node:assert/strict')
const path = require('node:path')
const { test } = require('node:test')
const load = require('../scripts/test-utils/load-ts-module')

const src = path.resolve(__dirname, '../src')
const modules = path.join(src, 'main/modules')
const library = new Map()
const client = load(path.join(modules, 'netease/client.ts'), {
  '../platformRuntime': {},
  '@main/storage/settings/neteaseInstallId': {},
}, library)
const userPlaylists = load(path.join(modules, 'netease/userPlaylists.ts'), { './client': client }, library)

// Feed response bodies into the public desktop features through the real endpoint functions.
const fixture = (responses, cookie = 'fixture') => {
  const reply = async(uri, data) => {
    const body = responses[uri]
    const payload = typeof body == 'function' ? body(data) : body
    return { status: 200, body: { code: 200, ...payload } }
  }
  global.lx = { accountRepository: {}, musicUrlAuthorization: {}, appSetting: {} }
  return load(path.join(modules, 'netease.ts'), {
    './netease/client': { ...client, neteaseClient: { weapi: reply, eapi: reply, api: reply } },
    './netease/account': { createNeteaseAccountService: () => ({ getCookie: () => cookie, getProfile: () => ({ userId: 42 }) }) },
    './netease/userPlaylists': userPlaylists,
    '@common/performance/featurePolicy': { getFeatureMode: () => 'onDemand' },
    '@main/services/optionalResources': { reportOptionalResourceState: () => {} },
  }, library)
}

const song = {
  id: 7,
  name: 'Track',
  dt: 0,
  ar: [{ name: 'A' }, { name: 'B' }],
  al: { id: 1, name: 'Album', picUrl: 'art' },
  l: { size: 1024 },
  h: { size: 1048576 },
  reason: 'reason',
}
const expectedSong = {
  id: 'wy_7',
  name: 'Track',
  singer: 'A、B',
  source: 'wy',
  interval: '--/--',
  meta: {
    songId: 7,
    albumId: 1,
    albumName: 'Album',
    picUrl: 'art',
    qualitys: [{ type: '128k', size: '1.00 KB' }, { type: '320k', size: '1.00 MB' }],
    _qualitys: { '320k': { size: '1.00 MB' }, '128k': { size: '1.00 KB' } },
  },
}
const daily = '/weapi/v3/discovery/recommend/songs'
const detail = '/api/v6/playlist/detail'
const personalized = '/weapi/personalized/playlist'
const batch = '/api/batch'
const homepage = '/api/homepage/block/page'
const pc = '/api/pc/customize/block/page'
const style = 'HOMEPAGE_BLOCK_STYLE_RCMD'
const radar = 'PC_CUSTOMIZE_PLAYLIST_SLIDE_PAPE'
const blocks = (...items) => ({ code: 200, data: { blocks: items } })

test('daily recommendations and private FM use spaced sizes, --/-- and no recommendTag field', async() => {
  const main = fixture({ [daily]: { data: { dailySongs: [song] } }, '/weapi/v1/radio/get': { data: [song] } })
  assert.deepEqual(await main.getRecommendSongs(), [expectedSong])
  assert.deepEqual(await main.getPrivateFmSongs(), [expectedSong])
})

test('daily recommendations pair filtered rows with filtered top-level privileges by index', async() => {
  const main = fixture({ [daily]: { recommend: [song, null], privileges: [null, { maxbr: 128000 }] } })
  const songs = await main.getRecommendSongs()
  assert.equal(songs.length, 1)
  assert.deepEqual(songs[0].meta.qualitys, [expectedSong.meta.qualitys[0]])
})

test('the renderer codec keeps the existing category tag keys and playlist IDs', () => {
  const codec = load(path.join(src, 'common/utils/neteaseDailySongCategory.ts'), {}, library)
  const tag = { categoryId: '1', tagId: '2' }
  assert.equal(codec.DAILY_SONG_CATEGORY_TAG_KEY_SEPARATOR, ':')
  assert.equal(codec.DAILY_SONG_CATEGORY_PLAYLIST_ID_PREFIX, 'daily_song_category')
  assert.equal(codec.getDailySongCategoryTagKey(1, 2), '1:2')
  assert.deepEqual(codec.parseDailySongCategoryTagKey('1:2'), tag)
  assert.equal(codec.getDailySongCategoryPlaylistId(1, 2), 'daily_song_category__1__2')
  assert.deepEqual(codec.parseDailySongCategoryPlaylistId('daily_song_category__1__2'), tag)
})

for (const seeded of [true, false]) {
  test(`${seeded ? 'seeded' : 'saved'} daily categories omit recommendation tags from cards and detail songs`, async() => {
    const category = { categoryId: 1, categoryName: '风格', tagVOList: [{ tagId: 2, tagName: '民谣' }] }
    const seeds = []
    const main = fixture({
      '/weapi/homepage/daily/song/config/get': { data: { categorys: [category] } },
      '/api/pc/daily/rcmd/block': seeded ? { data: { targetUrl: 'play?categoryId=1&tagId=2&songId=7' } } : {},
      '/weapi/homepage/category/daily/song/list': ({ songId }) => {
        seeds.push(songId)
        return { data: { title: 'reason', dailySongs: [song] } }
      },
    })
    const id = 'daily_song_category__1__2'
    const home = await main.getHomeRecommendation({ sections: ['dailySongCategories'] })
    assert.deepEqual(home.dailySongCategoryPlaylists, [{
      id, name: '民谣日推', img: 'art', author: '风格', play_count: '每日更新', desc: '风格', source: 'wy', total: '1',
    }])
    assert.deepEqual((await main.getRecommendPlaylistDetail(id)).list, [expectedSong])
    assert.deepEqual(seeds, seeded ? ['7', '7'] : [undefined, undefined])
  })
}

test('daily category aliases and the alternate song list work together', async() => {
  const main = fixture({
    '/weapi/homepage/daily/song/config/get': { data: { categories: [{ id: 1, name: 'A', tags: [{ id: 2, name: 'B' }] }] } },
    '/weapi/homepage/category/daily/song/list': { songs: [song] },
  })
  const result = await main.getRecommendPlaylistDetail('daily_song_category__1__2')
  assert.equal(result.info.name, 'B日推')
  assert.deepEqual(result.list, [expectedSong])
})

test('PC radar matches showType, inherits creative ID and UI, and fills a missing cover from detail', async() => {
  const creative = { creativeId: 11, uiElement: { mainTitle: { title: 'Radar' } }, resources: [{}] }
  const main = fixture({
    [batch]: { [pc]: blocks({ showType: radar, creatives: [creative] }) },
    [detail]: { playlist: { id: 11, name: 'Fallback', coverImgUrl: 'cover', playCount: 15500 } },
  })
  const home = await main.getHomeRecommendation({ sections: ['radarPlaylists'] })
  assert.deepEqual(home.radarPlaylists, [{
    id: '11', name: 'Radar', img: 'cover', author: '', play_count: '1.5万', desc: null, source: 'wy', total: undefined,
  }])
})

test('both playlist blocks floor counts and inherit creative fields, legacy blocks require images', async() => {
  const creative = {
    creativeId: 3,
    uiElement: { mainTitle: { title: 'List' }, image: { imageUrl: 'cover' } },
    resources: [{ resourceExtInfo: { playCount: 15500 } }],
  }
  const main = fixture({
    [batch]: {
      [pc]: blocks({ showType: radar, creatives: [creative] }),
      [homepage]: blocks({ blockCode: 'HOMEPAGE_BLOCK_PLAYLIST_RCMD', creatives: [creative, { id: 4, name: 'No image' }] }),
    },
  })
  const home = await main.getHomeRecommendation({ sections: ['radarPlaylists', 'recommendPlaylists'] })
  const expected = [{ id: '3', name: 'List', img: 'cover', author: '', play_count: '1.5万', desc: null, source: 'wy', total: undefined }]
  assert.deepEqual(home.radarPlaylists, expected)
  assert.deepEqual(home.recommendPlaylists, expected)
})

test('legacy radar and recommend blocks respect playlistLimit', async() => {
  const creatives = Array.from({ length: 7 }, (_, i) => ({ id: i + 1, name: `List ${i + 1}`, picUrl: 'art' }))
  const main = fixture({
    [batch]: { [homepage]: blocks({ blockCode: 'HOMEPAGE_BLOCK_PLAYLIST_RCMD', creatives }) },
    '/weapi/homepage/block/page': blocks({ blockCode: 'HOMEPAGE_BLOCK_MGC_PLAYLIST', creatives }),
  })
  const home = await main.getHomeRecommendation({ sections: ['radarPlaylists', 'recommendPlaylists'], playlistLimit: 6 })
  const expected = ['1', '2', '3', '4', '5', '6']
  assert.deepEqual(home.radarPlaylists.map(item => item.id), expected)
  assert.deepEqual(home.recommendPlaylists.map(item => item.id), expected)
})

test('a batch entry may omit code and playlist resources accept user, copywriter and trackCount', async() => {
  const creatives = [
    { id: 1, name: 'One', picUrl: 'a', user: { nickname: 'A' }, trackCount: 9 },
    { id: 2, name: 'Two', picUrl: 'b', copywriter: 'B' },
  ]
  const main = fixture({ [batch]: { [pc]: { data: { blocks: [{ showType: radar, creatives }] } } } })
  const home = await main.getHomeRecommendation({ sections: ['radarPlaylists'] })
  assert.deepEqual(home.radarPlaylists.map(item => [item.author, item.total]), [['A', '9'], ['B', undefined]])
})

test('style and similar songs inherit the creative recommendation UI and use desktop formatting', async() => {
  const creatives = [{
    creativeId: 1,
    uiElement: { subTitle: { titleType: 'songRcmdTag', title: 'Tag' } },
    resources: [{ resourceExtInfo: { songDatas: [song, song] } }],
  }]
  const main = fixture({
    [batch]: {
      [homepage]: blocks(
        { showType: style, creatives }, { blockCode: 'HOMEPAGE_BLOCK_RED_SIMILAR_SONG', creatives },
      ),
    },
  })
  const home = await main.getHomeRecommendation({ sections: ['styleSongs', 'similarSongs'] })
  const expected = [{ ...expectedSong, meta: { ...expectedSong.meta, recommendTag: 'Tag' } }]
  assert.deepEqual(home.styleSongs, expected)
  assert.deepEqual(home.similarSongs, expected)
})

test('style and similar song blocks respect songLimit', async() => {
  const creatives = [{ songs: Array.from({ length: 7 }, (_, i) => ({ ...song, id: i + 1 })) }]
  const main = fixture({
    [batch]: {
      [homepage]: blocks({ blockCode: style, creatives }, { blockCode: 'HOMEPAGE_BLOCK_RED_SIMILAR_SONG', creatives }),
    },
  })
  const home = await main.getHomeRecommendation({ sections: ['styleSongs', 'similarSongs'], songLimit: 6 })
  const expected = ['wy_1', 'wy_2', 'wy_3', 'wy_4', 'wy_5', 'wy_6']
  assert.deepEqual(home.styleSongs.map(item => item.id), expected)
  assert.deepEqual(home.similarSongs.map(item => item.id), expected)
})

test('the similar-song fallback unwraps new songs and applies the desktop song limit', async() => {
  const result = Array(7).fill({ song })
  const main = fixture({ '/weapi/personalized/newsong': { result } }, '')
  const home = await main.getHomeRecommendation({ sections: ['similarSongs'], songLimit: 6 })
  assert.deepEqual(home.similarSongs, Array(6).fill(expectedSong))
})

test('style title falls back through UI subtitle, UI main title, subtitle, title and 多元旋律之旅', async() => {
  const block = {
    blockCode: style,
    creatives: [{ song }],
    title: 'fourth',
    subTitle: { title: 'third' },
    uiElement: { mainTitle: { title: 'second' }, subTitle: { title: 'first' } },
  }
  const main = fixture({ [batch]: { [homepage]: blocks(block) } })
  const title = async() => (await main.getHomeRecommendation({ sections: ['styleSongs'] })).styleSongsTitle
  assert.equal(await title(), 'first')
  delete block.uiElement.subTitle
  assert.equal(await title(), 'second')
  delete block.uiElement.mainTitle
  assert.equal(await title(), 'third')
  delete block.subTitle
  assert.equal(await title(), 'fourth')
  delete block.title
  assert.equal(await title(), '多元旋律之旅')
})

test('strict track ID extraction rejects missing playlist or invalid trackIds and keeps only digits', async() => {
  const getIds = playlist => fixture({ '/weapi/v3/playlist/detail': { playlist } }).getNeteasePlaylistTrackIds('9')
  await assert.rejects(getIds(null), { name: 'Error', message: 'Playlist not found' })
  await assert.rejects(getIds({ trackIds: {} }), { name: 'Error', message: 'Invalid playlist track ids' })
  assert.deepEqual(await getIds({ trackIds: [null, { id: 1 }, { id: '-1' }, { id: '03' }, { id: 1 }] }), ['1', '03', '1'])
})

test('detail fills only missing digit IDs, keeps platform order and matches privileges by ID', async() => {
  const fetched = []
  const main = fixture({
    [detail]: {
      playlist: {
        id: 9,
        name: 'List',
        playCount: 15500,
        description: 'About',
        creator: { nickname: 'Author' },
        trackIds: [{ id: 8 }, { id: 'bad' }, { id: 7 }, { id: 8 }],
        tracks: [song],
      },
      privileges: [{ id: 7, maxbr: 320000 }],
    },
    '/weapi/v3/song/detail': ({ ids }) => {
      fetched.push(JSON.parse(ids))
      return { songs: [{ ...song, id: 8 }], privileges: [{ id: 8, maxbr: 128000 }] }
    },
  })
  const result = await main.getRecommendPlaylistDetail('9')
  assert.deepEqual(fetched, [[8, 8]])
  assert.deepEqual(result.list.map(s => s.id), ['wy_8', 'wy_7', 'wy_8'])
  assert.deepEqual(result.list[1], expectedSong)
  assert.deepEqual(result.list[0].meta.qualitys, [expectedSong.meta.qualitys[0]])
  assert.deepEqual(result.info, { play_count: '1.5万', name: 'List', img: '', desc: 'About', author: 'Author' })
})

test('detail and liked sync use assembly IDs when fetching missing tracks', async() => {
  const fetched = []
  const main = fixture({
    [detail]: {
      playlist: {
        id: 9,
        trackIds: [{ id: 7 }, { id: 'local' }, { id: 8 }, { id: 9 }],
        tracks: [song, { ...song, id: 'local' }],
      },
    },
    '/weapi/v3/song/detail': ({ ids }) => {
      const missing = JSON.parse(ids)
      fetched.push(missing)
      return { songs: missing.map(id => ({ ...song, id })) }
    },
  })
  const full = await main.getRecommendPlaylistDetail('9')
  const page = await main.getNeteasePlaylistPage('9', 1, 3)
  assert.deepEqual(fetched, [[8, 9], [8]])
  assert.deepEqual(full.list.map(item => item.id), ['wy_7', 'wy_local', 'wy_8', 'wy_9'])
  assert.deepEqual(page.list.map(item => item.id), ['wy_7', 'wy_local', 'wy_8'])
})

test('liked sync slices the supplied tracks when the playlist has no track IDs', async() => {
  const main = fixture({ [detail]: { playlist: { id: 9, tracks: [{ id: 6 }, song] } } })
  assert.deepEqual(await main.getNeteasePlaylistPage('9', 2, 1), { total: 2, list: [expectedSong] })
  assert.deepEqual(await main.getNeteasePlaylistPage('9', 3, 1), { total: 2, list: [] })
})

test('user pages accept aliases and skip missing IDs without changing the offset', async() => {
  const offsets = []
  const main = fixture({
    '/weapi/user/playlist': ({ offset }) => {
      offsets.push(offset)
      return offset ? { playlist: [{ playlistId: 2, name: 'Other', coverUrl: 'b' }] } : {
        more: true, playlist: [{}, { playlistId: 1, name: 'Mine', user: { userId: 42 }, picUrl: 'a', specialType: 5 }],
      }
    },
  })
  assert.deepEqual(await main.getNeteaseUserPlaylists(), [
    { provider: 'netease', kind: 'created', id: '1', sourceListId: '1', name: 'Mine', coverUrl: 'a', accountKey: '42', liked: true },
    { provider: 'netease', kind: 'collected', id: '2', sourceListId: '2', name: 'Other', coverUrl: 'b', accountKey: '42' },
  ])
  assert.deepEqual(offsets, [0, 2])
})

test('only the four desktop special IDs override name and cover, preserving the daily metadata', async() => {
  const special = ['3136952023', '2829883282', '2829816518', '2829896389']
  const ids = [...special, '5320167908']
  const requested = []
  const main = fixture({
    '/weapi/v1/discovery/recommend/resource': { recommend: ids.map(id => ({ id, name: 'Old', picUrl: 'a', playCount: 15500 })) },
    [personalized]: { result: [{ id: 5320167908, name: 'Duplicate' }] },
    [detail]: ({ id }) => {
      requested.push(id)
      return { playlist: { id, name: id == special[0] ? '' : 'New', picUrl: 'b', playCount: 5 } }
    },
  })
  const result = await main.getRecommendPlaylists()
  assert.deepEqual(requested, special)
  assert.deepEqual(result.map(item => [item.id, item.name, item.img, item.play_count]), ids.map((id, index) => [
    id, index == 0 || index == 4 ? 'Old' : 'New', index == 4 ? 'a' : 'b', '1.5万',
  ]))
})

test('recommended playlists apply the limit after removing private radar', async() => {
  const main = fixture({
    '/weapi/v1/discovery/recommend/resource': { recommend: [{ id: 3136952023 }, { id: 1 }] },
    [personalized]: { result: [{ id: 3136952023 }, { id: 2 }, { id: 3 }] },
  })
  assert.deepEqual((await main.getRecommendPlaylists(2, true)).map(item => item.id), ['1', '2'])
})

test('personalized playlists floor 万 and 亿, guard invalid counts and filter private radar only when logged in', async() => {
  const result = [15500, 155000000, 9.9, 0, -1, Infinity, 'bad'].map((playCount, id) => ({ id, playCount }))
  result.push({ id: 3136952023, playCount: 1 })
  const responses = { [personalized]: { result } }
  const counts = ['1.5万', '1.5亿', '9', '', '', '', '']
  assert.deepEqual((await fixture(responses).getRecommendPlaylists()).map(p => p.play_count), counts)
  assert.deepEqual((await fixture(responses, '').getRecommendPlaylists()).map(p => p.play_count), [...counts, '1'])
})

test('personalized playlists also read resource fields and discard negative IDs', async() => {
  const main = fixture({
    [personalized]: {
      result: [
        { id: -1 }, { resourceId: 2, uiElement: { mainTitle: { title: 'Title' } }, resourceExtInfo: { trackCount: 5 } },
      ],
    },
  })
  assert.deepEqual((await main.getRecommendPlaylists()).map(p => [p.id, p.name, p.total]), [['2', 'Title', '5']])
})

test('charts use the four fixed IDs in order, match toplist fallback by ID, then append sales', async() => {
  const ids = ['19723756', '3778678', '7785066739', '5453912201']
  const main = fixture({
    '/weapi/toplist/detail': {
      list: [
        { id: 10, name: 'Unrelated' },
        { id: 3778678, name: 'Fallback', playCount: 15500, tracks: [{ first: 'Top', second: 'Singer' }] },
        { id: 19723756, updateFrequency: 'Daily' },
      ],
    },
    [detail]: ({ id }) => id == ids[1] ? {} : {
      playlist: {
        id, name: `Chart ${id}`, playCount: 15500, updateFrequency: 'Weekly', tracks: [song, song, song, song],
      },
    },
    '/weapi/feealbum/songsaleboard/daily/type': { products: [{ albumName: 'Hit', artistName: 'A', saleNum: 15500 }] },
  })
  const { charts } = await main.getHomeRecommendation({ sections: ['charts'] })
  assert.deepEqual(charts.map(item => item.id), [...ids, 'song_sales_daily'])
  assert.deepEqual(charts.map(item => item.play_count), ['1.5万', '1.5万', '1.5万', '1.5万', '15500'])
  assert.equal(charts[0].updateFrequency, 'Daily')
  assert.equal(charts[2].updateFrequency, 'Weekly')
  assert.deepEqual(charts[0].songs, Array(3).fill({ name: 'Track', singer: 'A、B' }))
  assert.deepEqual(charts[1].songs, [{ name: 'Top', singer: 'Singer' }])
  assert.equal(charts[4].isSales, true)
  assert.equal(charts[4].name, '歌曲畅销指数榜')
  assert.deepEqual(charts[4].songs, [{ name: 'Hit', singer: 'A' }])
})
