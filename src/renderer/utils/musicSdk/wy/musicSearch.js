import { sizeFormate, formatPlayTime } from '../../index'
import { eapiRequest } from './utils/index'

// Song search caps each response at 20 even when the caller requests a larger page.
const maxRequestSize = 20

export default {
  limit: 30,
  total: 0,
  page: 0,
  allPage: 1,
  async musicSearch(str, page, limit) {
    const offset = limit * (page - 1)
    const songs = []
    for (let start = 0; start < limit; start += maxRequestSize) {
      const size = Math.min(maxRequestSize, limit - start)
      const response = await eapiRequest('/api/search/song/get', {
        keyword: str, scene: 'normal', offset: offset + start, limit: size,
      }).promise.catch(() => null)
      const body = response?.body
      if (body?.code !== 200 || !body.data) break
      const { resources, totalCount, hasMore } = body.data
      if (!Array.isArray(resources)) {
        if (totalCount === 0) return { songs, total: 0 }
        break
      }
      for (const item of resources) {
        if (item.resourceType === 'song' && item.baseInfo) songs.push(item.baseInfo)
      }
      if (!hasMore || start + size >= limit) return { songs, total: totalCount }
    }

    // Fetch the whole page from one catalog if any chunk failed.
    const { body } = await eapiRequest('/api/cloudsearch/pc', {
      s: str, type: 1, limit, total: true, offset,
    }).promise
    if (body?.code !== 200 || !body.result) return null
    return { songs: body.result.songs || [], total: body.result.songCount }
  },
  getSinger(singers) {
    let arr = []
    singers.forEach(singer => {
      arr.push(singer.name)
    })
    return arr.join('、')
  },
  handleResult(rawList) {
    return rawList.map(item => {
      const types = []
      const _types = {}
      let size

      if (item.privilege?.maxBrLevel == 'hires') {
        size = item.hr ? sizeFormate(item.hr.size) : null
        types.push({ type: 'flac24bit', size })
        _types.flac24bit = {
          size,
        }
      }
      switch (item.privilege?.maxbr) {
        case 999000:
          size = item.sq ? sizeFormate(item.sq.size) : null
          types.push({ type: 'flac', size })
          _types.flac = {
            size,
          }
        case 320000:
          size = item.h ? sizeFormate(item.h.size) : null
          types.push({ type: '320k', size })
          _types['320k'] = {
            size,
          }
        case 192000:
        case 128000:
          size = item.l ? sizeFormate(item.l.size) : null
          types.push({ type: '128k', size })
          _types['128k'] = {
            size,
          }
      }

      types.reverse()

      return {
        singer: this.getSinger(item.ar),
        name: item.name,
        albumName: item.al.name,
        albumId: item.al.id,
        source: 'wy',
        interval: formatPlayTime(item.dt / 1000),
        songmid: item.id,
        img: item.al.picUrl,
        lrc: null,
        types,
        _types,
        typeUrl: {},
      }
    })
  },
  search(str, page = 1, limit, retryNum = 0) {
    if (++retryNum > 3) return Promise.reject(new Error('try max num'))
    if (limit == null) limit = this.limit
    return this.musicSearch(str, page, limit).then(result => {
      if (!result) return this.search(str, page, limit, retryNum)
      const list = this.handleResult(result.songs)

      this.total = result.total || 0
      this.page = page
      this.allPage = Math.ceil(this.total / this.limit)

      return {
        list,
        allPage: this.allPage,
        limit: this.limit,
        total: this.total,
        source: 'wy',
      }
    })
  },
}
