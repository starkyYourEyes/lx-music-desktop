import { PREMIUM_QUALITIES, QUALITY_ORDER, hasQuality } from '@common/utils/quality'
import { httpFetch } from '../request'
import { formatQualities, type QualityMap, readKgQualities, readTxQualities, readWyQualities } from './qualityMetadata'

type Song = LX.Music.MusicInfoOnline
type Provider = 'tx' | 'kg' | 'wy'
type Detail = Promise<QualityMap | undefined>

const batchSize = 100
const timeoutMs = 2500
const cache = new Map<string, { expires: number, detail: Detail }>()

const request = async(url: string, timeout: number, body?: object) => {
  const options = { timeout, method: body ? 'post' : 'get', body }
  const task = httpFetch(url, options) as unknown as {
    promise: Promise<{ statusCode: number, body: any }>
    cancelHttp: () => void
  }
  // The SDK's socket timeout alone doesn't bound the entire response.
  let timer: ReturnType<typeof setTimeout> | undefined
  const expiry = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('Quality detail timed out'))
      task.cancelHttp()
    }, timeout)
  })
  try {
    const response = await Promise.race([task.promise, expiry])
    return response.statusCode == 200 ? response.body : null
  } finally {
    clearTimeout(timer)
  }
}

const fetchDetails = async(source: Provider, ids: string[], timeout: number) => {
  const results = new Map<string, QualityMap>()
  switch (source) {
    case 'tx': {
      const body = await request('https://u.y.qq.com/cgi-bin/musicu.fcg', timeout, {
        comm: { ct: '19', cv: '1859', uin: '0' },
        req: {
          module: 'music.trackInfo.UniformRuleCtrl',
          method: 'CgiGetTrackInfo',
          param: { types: ids.map(() => 1), ids: ids.map(Number), ctx: 0 },
        },
      })
      const tracks = body?.req?.data?.tracks
      if (body?.code != 0 || body.req?.code != 0 || !Array.isArray(tracks)) break
      for (const track of tracks) {
        if (track?.file) results.set(String(track.id), readTxQualities(track.file))
      }
      break
    }
    case 'kg': {
      const url = `https://gateway.kugou.com/goodsmstore/v1/get_res_privilege?appid=1005&clientver=20049&clienttime=${Date.now()}&mid=NeZha`
      const body = await request(url, timeout, {
        behavior: 'play',
        clientver: '20049',
        resource: ids.map(hash => ({ id: 0, type: 'audio', hash })),
        area_code: '1',
        quality: '128',
        qualities: ['128', '320', 'flac', 'high', 'viper_atmos', 'viper_clear'],
      })
      if (body?.error_code != 0 || !Array.isArray(body.data)) break
      for (const [index, song] of body.data.entries()) {
        if (!Array.isArray(song?.relate_goods)) continue
        // Older responses have no hash and only identify the resource by position.
        const hash = song.hash ?? (body.data.length == ids.length ? ids[index] : undefined)
        if (typeof hash == 'string') results.set(hash.toLowerCase(), readKgQualities(song))
      }
      break
    }
    case 'wy': {
      const body = await request(`https://music.163.com/api/song/music/detail/get?songId=${ids[0]}`, timeout)
      if (body?.code == 200 && body.data) results.set(ids[0], readWyQualities(body.data))
      break
    }
  }
  return results
}

const getResourceId = (song: Song) => {
  if (song.source == 'kg') return typeof song.meta.hash == 'string' ? song.meta.hash.trim() : undefined
  const id = song.source == 'tx' ? song.meta.id : song.meta.songId
  if (id == null || !/^\d+$/.test(String(id)) || !Number.isSafeInteger(Number(id)) || Number(id) <= 0) return
  return String(Number(id))
}

const refreshBatch = async(source: Provider, songs: Song[], deadline: number) => {
  const groups = new Map<string, Song[]>()
  const details = new Map<string, Detail>()
  const missing: string[] = []
  for (const song of songs) {
    const id = getResourceId(song)
    if (!id) continue
    const group = groups.get(id)
    if (group) {
      group.push(song)
      continue
    }
    groups.set(id, [song])
    const cached = cache.get(`${source}:${id.toLowerCase()}`)
    if (cached && cached.expires > Date.now()) details.set(id, cached.detail)
    else missing.push(id)
  }

  if (missing.length && deadline > Date.now()) {
    const result = fetchDetails(source, missing, deadline - Date.now()).catch(() => null)
    for (const id of missing) {
      const key = `${source}:${id.toLowerCase()}`
      const detail = result.then(data => data?.get(id.toLowerCase()))
      details.set(id, detail)
      cache.delete(key)
      if (cache.size >= 256) cache.delete(cache.keys().next().value!)
      cache.set(key, { expires: Date.now() + 60_000, detail })
    }
  }

  await Promise.all(Array.from(details, async([id, detail]) => {
    const additions = await detail
    if (!additions || !Object.keys(additions).length) return
    for (const song of groups.get(id)!) {
      if (song.source != source || getResourceId(song) != id || Object.isFrozen(song.meta)) continue
      const merged: QualityMap = { ...song.meta._qualitys }
      for (const { type, ...entry } of song.meta.qualitys ?? []) merged[type] ??= entry
      for (const type of QUALITY_ORDER) {
        const entry = additions[type]
        if (entry) merged[type] = { ...entry }
      }
      song.meta._qualitys = merged
      song.meta.qualitys = formatQualities(merged).types
    }
  }))
}

export const refreshMusicQualityList = async(list: readonly Song[], wanted: readonly LX.Quality[]) => {
  if (!list.length || !PREMIUM_QUALITIES.some(type => wanted.includes(type))) return
  const deadline = Date.now() + timeoutMs
  for (const source of ['tx', 'kg', 'wy'] as const) {
    // NetEase has no batch endpoint. Never fan out a playlist into per-song requests.
    if (source == 'wy' && list.length > 1) continue
    const requested = PREMIUM_QUALITIES.filter(type => wanted.includes(type) && (type != 'atmos_plus' || source == 'tx'))
    if (!requested.length) continue
    const songs: Song[] = []
    for (const song of list) {
      if (song.source != source || !requested.some(type => !hasQuality(song.meta._qualitys, type))) continue
      songs.push(song)
      if (songs.length < batchSize) continue
      await refreshBatch(source, songs, deadline)
      if (Date.now() >= deadline) return
      songs.length = 0
    }
    if (songs.length) await refreshBatch(source, songs, deadline)
  }
}

export const refreshMusicQuality = async(song: Song, wanted: readonly LX.Quality[]) => refreshMusicQualityList([song], wanted)
