import { WIN_MAIN_RENDERER_EVENT_NAME } from '@common/ipcNames'
import { mainHandle } from '@common/mainIpc'
import {
  parseAuthorizedMusicUrlDeleteInput,
  parseAuthorizedMusicUrlGetInput,
  parseAuthorizedMusicUrlPutInput,
  parseMusicUrlAuthorizationRequest,
  parseOtherSourcesGetInput,
  parseOtherSourcesPutInput,
} from '@common/storage/cacheValidation'
import {
  AUDIO_CACHE_DEFAULT_MAX_BYTES,
  type AudioCacheKeyV1,
  type AudioCacheStatsV1,
  type CacheReadResultV1,
  type CacheWriteResultV1,
  type MusicUrlAuthorizationV1,
  type MusicUrlCacheValueV1,
} from '@common/storage/cache'
import type { AudioHeader } from '@common/utils/audioHeader'
import type { StreamSessionRegistrationInput } from '@main/services/audioStreamCacheServer'


export default () => {
  // =========================歌词=========================
  mainHandle<LX.Music.LyricInfoQuery, LX.Player.LyricInfo>(WIN_MAIN_RENDERER_EVENT_NAME.get_palyer_lyric, async({ params }) => {
    // return (getStore(LRC_EDITED, true, false).get(id) as LX.Music.LyricInfo | undefined) ??
    // getStore(LRC_RAW, true, false).get(id, {}) as LX.Music.LyricInfo
    return global.lx.worker.dbService.getPlayerLyric(params)
  })

  // 原始歌词
  mainHandle<LX.Music.LyricInfoQuery, LX.Music.LyricInfo>(WIN_MAIN_RENDERER_EVENT_NAME.get_lyric_raw, async({ params }) => {
    const result = await global.lx.worker.dbService.getRawLyric(params)
    return result.status == 'hit' ? result.value : { lyric: '' }
  })
  mainHandle<LX.Music.LyricInfoSave>(WIN_MAIN_RENDERER_EVENT_NAME.save_lyric_raw, async({ params: { id, provider, lyrics } }) => {
    await global.lx.worker.dbService.rawLyricAdd({ provider, sourceTrackId: id, lyrics, nowMs: Date.now() })
  })
  mainHandle(WIN_MAIN_RENDERER_EVENT_NAME.clear_lyric_raw, async() => {
    await global.lx.worker.dbService.rawLyricClear()
  })
  mainHandle(WIN_MAIN_RENDERER_EVENT_NAME.get_lyric_raw_count, async() => {
    const result = await global.lx.worker.dbService.rawLyricCount()
    return result.status == 'hit' ? result.value.ownerGroups : 0
  })

  // 已编辑的歌词
  mainHandle<string, LX.Music.LyricInfo>(WIN_MAIN_RENDERER_EVENT_NAME.get_lyric_edited, async({ params: id }) => {
    return global.lx.worker.dbService.getEditedLyric(id)
  })
  mainHandle<LX.Music.LyricInfoSave>(WIN_MAIN_RENDERER_EVENT_NAME.save_lyric_edited, async({ params: { id, lyrics } }) => {
    await global.lx.worker.dbService.editedLyricUpdateAddAndUpdate(id, lyrics)
  })
  mainHandle<string>(WIN_MAIN_RENDERER_EVENT_NAME.remove_lyric_edited, async({ params: id }) => {
    await global.lx.worker.dbService.editedLyricRemove([id])
  })
  mainHandle<string>(WIN_MAIN_RENDERER_EVENT_NAME.clear_lyric_edited, async() => {
    await global.lx.worker.dbService.editedLyricClear()
  })
  mainHandle(WIN_MAIN_RENDERER_EVENT_NAME.get_lyric_edited_count, async() => {
    return global.lx.worker.dbService.editedLyricCount()
  })


  // =========================歌曲URL=========================
  mainHandle<unknown, MusicUrlAuthorizationV1 | null>(WIN_MAIN_RENDERER_EVENT_NAME.music_url_authorize, async({ params }) => {
    const { provider } = parseMusicUrlAuthorizationRequest(params)
    const authorization = global.lx.musicUrlAuthorization
    if (authorization == null) throw new Error('Music URL authorization has not been initialized')
    return authorization.authorize(provider)
  })
  mainHandle<unknown, CacheReadResultV1<MusicUrlCacheValueV1>>(WIN_MAIN_RENDERER_EVENT_NAME.music_url_get, async({ params }) => {
    const authorization = global.lx.musicUrlAuthorization
    if (authorization == null) throw new Error('Music URL authorization has not been initialized')
    return authorization.read(parseAuthorizedMusicUrlGetInput(params))
  })
  mainHandle<unknown, CacheWriteResultV1>(WIN_MAIN_RENDERER_EVENT_NAME.music_url_put, async({ params }) => {
    const authorization = global.lx.musicUrlAuthorization
    if (authorization == null) throw new Error('Music URL authorization has not been initialized')
    return authorization.write(parseAuthorizedMusicUrlPutInput(params))
  })
  mainHandle<unknown, CacheWriteResultV1>(WIN_MAIN_RENDERER_EVENT_NAME.music_url_delete, async({ params }) => {
    const authorization = global.lx.musicUrlAuthorization
    if (authorization == null) throw new Error('Music URL authorization has not been initialized')
    return authorization.delete(parseAuthorizedMusicUrlDeleteInput(params))
  })
  mainHandle(WIN_MAIN_RENDERER_EVENT_NAME.music_url_clear, async() => {
    const authorization = global.lx.musicUrlAuthorization
    const clear = async() => global.lx.worker.dbService.musicUrlClear()
    // Clearing inside the authorization queues keeps already-queued writes from landing afterwards.
    const result = authorization == null ? await clear() : await authorization.clearAll(clear)
    if (result.status == 'stored') {
      const generation = global.lx.cacheManager?.bumpGeneration()
      return generation == null ? result : { ...result, generation }
    }
    return result
  })
  mainHandle(WIN_MAIN_RENDERER_EVENT_NAME.music_url_count, async() => {
    const result = await global.lx.worker.dbService.musicUrlCount()
    return result.status == 'hit' ? result.value : 0
  })

  // =========================换源歌曲=========================
  mainHandle<unknown, CacheReadResultV1<LX.Music.MusicInfoOnline[]>>(WIN_MAIN_RENDERER_EVENT_NAME.other_sources_get, async({ params }) => {
    return global.lx.worker.dbService.otherSourcesGet(parseOtherSourcesGetInput(params))
  })
  mainHandle<unknown, CacheWriteResultV1>(WIN_MAIN_RENDERER_EVENT_NAME.other_sources_put, async({ params }) => {
    return global.lx.worker.dbService.otherSourcesPut(parseOtherSourcesPutInput(params))
  })
  mainHandle(WIN_MAIN_RENDERER_EVENT_NAME.other_sources_clear, async() => {
    const result = await global.lx.worker.dbService.otherSourcesClear()
    if (result.status == 'stored') {
      const generation = global.lx.cacheManager?.bumpGeneration()
      return generation == null ? result : { ...result, generation }
    }
    return result
  })
  mainHandle(WIN_MAIN_RENDERER_EVENT_NAME.other_sources_count, async() => {
    const result = await global.lx.worker.dbService.otherSourcesCount()
    return result.status == 'hit' ? result.value : 0
  })

  // =========================歌曲音频缓存=========================
  mainHandle<AudioCacheKeyV1, { filePath: string, quality: LX.Quality, qualityConfirmed?: boolean, ext: string } | null>(
    WIN_MAIN_RENDERER_EVENT_NAME.audio_cache_lookup_complete,
    async({ params }) => {
      const server = global.lx.audioStreamCache
      if (server == null || !params?.provider || !params?.sourceTrackId || !params?.quality) return null
      const found = await server.lookupCompleteFile(params)
      if (found == null) return null
      return { filePath: found.filePath, quality: found.entry.quality, qualityConfirmed: found.entry.qualityConfirmed === true, ext: found.entry.ext }
    },
  )
  mainHandle<{ provider: LX.OnlineSource, sourceTrackId: string, maxQuality?: LX.Quality }, { filePath: string, quality: LX.Quality, qualityConfirmed?: boolean, ext: string } | null>(
    WIN_MAIN_RENDERER_EVENT_NAME.audio_cache_find_best_complete,
    async({ params }) => {
      const server = global.lx.audioStreamCache
      if (server == null || !params?.provider || !params?.sourceTrackId) return null
      const found = await server.findBestCompleteFile(params)
      if (found == null) return null
      return { filePath: found.filePath, quality: found.entry.quality, qualityConfirmed: found.entry.qualityConfirmed === true, ext: found.entry.ext }
    },
  )
  mainHandle<StreamSessionRegistrationInput, { token: string, proxyUrl: string } | null>(
    WIN_MAIN_RENDERER_EVENT_NAME.audio_cache_register_stream,
    async({ params }) => {
      const server = global.lx.audioStreamCache
      if (server == null || !params?.upstreamUrl || !/^https?:\/\//i.test(params.upstreamUrl)) return null
      return server.registerStreamSession(params)
    },
  )
  mainHandle<{ token: string }, AudioHeader | null>(
    WIN_MAIN_RENDERER_EVENT_NAME.audio_cache_stream_header,
    async({ params }) => global.lx.audioStreamCache?.getStreamAudioHeader(params?.token) ?? null,
  )
  mainHandle<{ token: string }>(
    WIN_MAIN_RENDERER_EVENT_NAME.audio_cache_confirm_stream,
    async({ params }) => {
      if (!params?.token) return
      await global.lx.audioStreamCache?.confirmSessionValidated(params.token)
    },
  )
  mainHandle<{ token: string, discardPartial?: boolean }>(
    WIN_MAIN_RENDERER_EVENT_NAME.audio_cache_abort_stream,
    async({ params }) => {
      if (!params?.token) return
      await global.lx.audioStreamCache?.abortStreamSession(params.token, {
        discardPartial: Boolean(params.discardPartial),
      })
    },
  )
  mainHandle<AudioCacheStatsV1>(
    WIN_MAIN_RENDERER_EVENT_NAME.audio_cache_get_stats,
    async() => {
      const server = global.lx.audioStreamCache
      if (server == null) {
        const mb = global.lx.appSetting?.['player.audioCache.maxSizeMb']
        const maxBytes = typeof mb == 'number' && mb > 0 ? Math.floor(mb) * 1024 * 1024 : AUDIO_CACHE_DEFAULT_MAX_BYTES
        return { completeCount: 0, partialCount: 0, storedBytes: 0, maxBytes }
      }
      return server.getStats()
    },
  )
  mainHandle(
    WIN_MAIN_RENDERER_EVENT_NAME.audio_cache_clear,
    async() => {
      await global.lx.audioStreamCache?.clearAll()
    },
  )
  mainHandle<{ maxBytes?: number } | undefined>(
    WIN_MAIN_RENDERER_EVENT_NAME.audio_cache_prune,
    async({ params }) => {
      await global.lx.audioStreamCache?.pruneNow(params?.maxBytes)
    },
  )
  mainHandle<AudioCacheKeyV1>(
    WIN_MAIN_RENDERER_EVENT_NAME.audio_cache_delete_entry,
    async({ params }) => {
      if (!params?.provider || !params?.sourceTrackId || !params?.quality) return
      await global.lx.audioStreamCache?.deleteEntry(params)
    },
  )
  mainHandle<AudioCacheKeyV1 & { targetPath: string }, boolean>(
    WIN_MAIN_RENDERER_EVENT_NAME.audio_cache_archive_copy,
    async({ params }) => {
      const server = global.lx.audioStreamCache
      const allowedRootDir = global.lx.appSetting?.['download.savePath']
      if (server == null || !allowedRootDir || !params?.targetPath) return false
      return server.copyCompleteToDownload({
        provider: params.provider,
        sourceTrackId: params.sourceTrackId,
        quality: params.quality,
        qualityConfirmed: params.qualityConfirmed,
        targetPath: params.targetPath,
        allowedRootDir,
      })
    },
  )

  // mainHandle<string[]>(WIN_MAIN_RENDERER_EVENT_NAME.remove_dislike_music_infos, async({ params: ids }) => {
  //   await global.lx.worker.dbService.dislikeInfoRemove(ids)
  // })
  // mainHandle(WIN_MAIN_RENDERER_EVENT_NAME.clear_dislike_music_infos, async() => {
  //   await global.lx.worker.dbService.dislikeInfoClear()
  // })


  // =========================我的列表=========================
  // mainHandle<boolean>(WIN_MAIN_RENDERER_EVENT_NAME.get_playlist, async({ params: isIgnoredError = false }) => {
  //   const electronStore_list = getStore('playList', isIgnoredError, false)

  //   return {
  //     defaultList: electronStore_list.get('defaultList'),
  //     loveList: electronStore_list.get('loveList'),
  //     tempList: electronStore_list.get('tempList'),
  //     userList: electronStore_list.get('userList'),
  //     downloadList: getStore('downloadList').get('list'),
  //   }
  // })

  // const handleSaveList = ({ defaultList, loveList, userList, tempList }: Partial<LX.List.MyAllList>) => {
  //   let data: Partial<LX.List.MyAllList> = {}
  //   if (defaultList != null) data.defaultList = defaultList
  //   if (loveList != null) data.loveList = loveList
  //   if (userList != null) data.userList = userList
  //   if (tempList != null) data.tempList = tempList
  //   getStore('playList').set(data)
  // }
  // mainOn<LX.List.ListSaveInfo>(WIN_MAIN_RENDERER_EVENT_NAME.save_playlist, ({ params }) => {
  //   switch (params.type) {
  //     case 'myList':
  //       handleSaveList(params.data)
  //       global.lx.event_app.save_my_list(params.data)
  //       break
  //     case 'downloadList':
  //       getStore('downloadList').set('list', params.data)
  //       break
  //   }
  // })
}
