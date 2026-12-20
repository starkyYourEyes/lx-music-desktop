import { musicFree } from '@renderer/utils/ipc'
import { appSetting } from '@renderer/store/setting'
import { buildLyricInfo } from './utils'

export const getMedia = async({ meta }: LX.Music.MusicInfoMF, quality = appSetting['player.playQuality']) =>
  musicFree('media', { id: meta.pluginId, track: meta.track, quality, strict: appSetting['player.strictQuality'] })

export const getLyric = async({ meta }: LX.Music.MusicInfoMF) => {
  const lyrics = await musicFree('lyric', { id: meta.pluginId, track: meta.track })
  return buildLyricInfo({ ...lyrics, rlyric: '', lxlyric: '' })
}
