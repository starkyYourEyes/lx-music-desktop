// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- Ambient declarations cannot be imported as a module.
/// <reference path="../../common/types/playback_source.d.ts" />

import type { AudioHeader } from '@common/utils/audioHeader'
import type { Command, MusicFreeCommands } from '@common/musicFree'
import { rendererSend, rendererInvoke, rendererOn, rendererOff } from '@common/rendererIpc'
import { HOTKEY_RENDERER_EVENT_NAME, WIN_MAIN_RENDERER_EVENT_NAME, CMMON_EVENT_NAME } from '@common/ipcNames'
import { markRaw, toRaw } from '@common/utils/vueTools'
import { log } from '@common/utils'
import * as hotKeys from '@common/hotKey'
import { APP_EVENT_NAMES, DATA_KEYS } from '@common/constants'
import type { SoundEffectStateV1 } from '@common/soundEffect/types'
import type { ListeningTimeStats } from '@common/utils/listeningTime'
import type { StorageCapabilitiesV1, StorageRequestV1 } from '@common/storage/contracts'
import {
  AUDIO_CACHE_COMPLETED_EVENT,
  STORAGE_CACHE_GENERATION_EVENT,
  type AudioCacheCompletedEventV1,
  type AudioCacheKeyV1,
  type AudioCacheStatsV1,
  type AuthorizedMusicUrlDeleteInputV1,
  type AuthorizedMusicUrlKeyV1,
  type CacheDiagnosticCodeV1,
  type CacheReadResultV1,
  type CacheWriteResultV1,
  type MusicUrlAuthorizationV1,
  type MusicUrlCacheValueV1,
  type MusicUrlCacheWriteValueV1,
  type PersistentMusicUrlProviderV1,
  type StorageCacheGenerationV1,
  type TrackIdentityV1,
} from '@common/storage/cache'
import type { LocalStateSnapshotV1 } from '@common/storage/stateContracts'
import { getLocalState, setLocalState } from './storageState'

export { registerShutdownFlusher } from './shutdown'

export const musicFree = async<K extends Command>(action: K, data: MusicFreeCommands[K][0]) =>
  rendererInvoke<{ action: K, data: MusicFreeCommands[K][0] }, MusicFreeCommands[K][1]>(
    WIN_MAIN_RENDERER_EVENT_NAME.music_free, { action, data },
  )

type RemoveListener = () => void

const storageCacheGenerationListeners = new Set<LX.IpcRendererEventListenerParams<StorageCacheGenerationV1>>()

const notifyLocalCacheGeneration = (result: unknown) => {
  const generation = (result as { generation?: unknown } | null)?.generation
  if (typeof generation != 'number' || !Number.isSafeInteger(generation) || generation <= 0) return
  for (const listener of [...storageCacheGenerationListeners]) {
    try {
      listener({ event: undefined as unknown as Electron.IpcRendererEvent, params: generation })
    } catch {}
  }
}

export const onStorageCacheGeneration = (
  listener: LX.IpcRendererEventListenerParams<StorageCacheGenerationV1>,
): RemoveListener => {
  storageCacheGenerationListeners.add(listener)
  rendererOn(STORAGE_CACHE_GENERATION_EVENT, listener)
  return () => {
    storageCacheGenerationListeners.delete(listener)
    rendererOff(STORAGE_CACHE_GENERATION_EVENT, listener)
  }
}

const toCloneable = <T>(value: T): T => JSON.parse(JSON.stringify(toRaw(value)))

const reportPersistenceFailure = () => {
  log.error(new Error('Renderer persistence update failed'))
}

// Preserve the direct IPC Promise rather than adding an async adoption wrapper.
// eslint-disable-next-line @typescript-eslint/promise-function-async
export const getStorageCapabilities = (): Promise<StorageCapabilitiesV1> => rendererInvoke<StorageRequestV1, StorageCapabilitiesV1>(
  WIN_MAIN_RENDERER_EVENT_NAME.storage_capabilities_get,
  { version: 1, type: 'capabilities.get' },
)

export const getSetting = async() => {
  return rendererInvoke<LX.AppSetting>(CMMON_EVENT_NAME.get_app_setting)
}
export const updateSetting = async(setting: Partial<LX.AppSetting>) => {
  await rendererInvoke(CMMON_EVENT_NAME.set_app_setting, setting)
}
export const onSettingChanged = (listener: LX.IpcRendererEventListenerParams<Partial<LX.AppSetting>>): RemoveListener => {
  rendererOn(WIN_MAIN_RENDERER_EVENT_NAME.on_config_change, listener)
  return () => {
    rendererOff(WIN_MAIN_RENDERER_EVENT_NAME.on_config_change, listener)
  }
}

export const sendInited = () => {
  rendererSend(WIN_MAIN_RENDERER_EVENT_NAME.inited)
}

export const getOtherSourcesFromCache = async(identity: TrackIdentityV1): Promise<LX.Music.MusicInfoOnline[]> => {
  const result = await rendererInvoke<LX.Music.OtherSourcesGetInputV1, CacheReadResultV1<LX.Music.MusicInfoOnline[]>>(
    WIN_MAIN_RENDERER_EVENT_NAME.other_sources_get,
    { ...identity, nowMs: Date.now() },
  )
  return result.status == 'hit' ? result.value : []
}
export const putOtherSourcesInCache = async(identity: TrackIdentityV1, candidates: LX.Music.MusicInfoOnline[]) => {
  await rendererInvoke<LX.Music.OtherSourcesPutInputV1>(WIN_MAIN_RENDERER_EVENT_NAME.other_sources_put, {
    ...identity,
    candidates: toCloneable(candidates),
    nowMs: Date.now(),
  })
}
export const clearOtherSource = async() => {
  const result = await rendererInvoke(WIN_MAIN_RENDERER_EVENT_NAME.other_sources_clear)
  notifyLocalCacheGeneration(result)
}
export const getOtherSourceCount = async() => {
  return rendererInvoke<number>(WIN_MAIN_RENDERER_EVENT_NAME.other_sources_count)
}

// export const updateDislikeInfo = async(dislikeInfo: LX.Dislike.ListItem[]) => {
//   await rendererInvoke<LX.Dislike.ListItem[]>(WIN_MAIN_RENDERER_EVENT_NAME.update_dislike_music_infos, dislikeInfo)
// }
// export const removeDislikeInfo = async(ids: string[]) => {
//   await rendererInvoke<string[]>(WIN_MAIN_RENDERER_EVENT_NAME.remove_dislike_music_infos, ids)
// }
// export const clearDislikeInfo = async() => {
//   await rendererInvoke(WIN_MAIN_RENDERER_EVENT_NAME.clear_dislike_music_infos)
// }

export const getHotKeyConfig = async() => {
  return rendererInvoke<LX.HotKeyConfigAll>(WIN_MAIN_RENDERER_EVENT_NAME.get_hot_key)
}

export const setIgnoreMouseEvents = (ignore: boolean) => {
  rendererSend(WIN_MAIN_RENDERER_EVENT_NAME.set_ignore_mouse_events, ignore)
}

export const getEnvParams = async() => {
  return rendererInvoke<LX.EnvParams>(CMMON_EVENT_NAME.get_env_params)
}

export const clearEnvParamsDeeplink = () => {
  rendererSend(CMMON_EVENT_NAME.clear_env_params_deeplink)
}

export const onDeeplink = (listener: LX.IpcRendererEventListenerParams<string>): RemoveListener => {
  rendererOn(CMMON_EVENT_NAME.deeplink, listener)
  return () => {
    rendererOff(CMMON_EVENT_NAME.deeplink, listener)
  }
}

export const importUserApi = async(fileText: string) => {
  return rendererInvoke<string, LX.UserApi.ImportUserApi>(WIN_MAIN_RENDERER_EVENT_NAME.import_user_api, fileText)
}
export const replaceUserApisFromGitHub = async(
  repository: LX.UserApi.GitHubRepository,
  items: LX.UserApi.GitHubImportItem[],
) => {
  const result = await rendererInvoke<LX.UserApi.GitHubReplaceParams, LX.UserApi.GitHubReplaceResult>(
    WIN_MAIN_RENDERER_EVENT_NAME.replace_user_api_from_github,
    { repository, items },
  )
  if (result.success) {
    return { apiList: result.apiList, skipped: result.skipped }
  }

  const error = new Error(result.error.message) as Error & {
    code?: string
    detail?: string
    apiList?: LX.UserApi.UserApiInfo[]
  }
  if (result.error.code != null) error.code = result.error.code
  if (result.error.detail != null) error.detail = result.error.detail
  if (result.apiList != null) error.apiList = result.apiList
  throw error
}

export const setUserApi = async(source: LX.UserApi.UserApiSetApiParams): Promise<void> => {
  return rendererInvoke<LX.UserApi.UserApiSetApiParams>(WIN_MAIN_RENDERER_EVENT_NAME.set_user_api, source)
}
export const removeUserApi = async(
  ids: string[],
  onCommittedList?: (apiList: LX.UserApi.UserApiInfo[]) => void,
) => {
  const result = await rendererInvoke<string[], LX.UserApi.UserApiRemoveResult>(
    WIN_MAIN_RENDERER_EVENT_NAME.remove_user_api,
    ids,
  )
  onCommittedList?.(result.apiList)
  if (result.success) return result.apiList

  const error = new Error(result.error.message) as Error & {
    code?: string
    detail?: string
    apiList: LX.UserApi.UserApiInfo[]
  }
  if (result.error.code != null) error.code = result.error.code
  if (result.error.detail != null) error.detail = result.error.detail
  error.apiList = result.apiList
  throw error
}
export const onShowUserApiUpdateAlert = (listener: LX.IpcRendererEventListenerParams<LX.UserApi.UserApiUpdateInfo>): RemoveListener => {
  rendererOn(WIN_MAIN_RENDERER_EVENT_NAME.user_api_show_update_alert, listener)
  return () => {
    rendererOff(WIN_MAIN_RENDERER_EVENT_NAME.user_api_show_update_alert, listener)
  }
}
export const setAllowShowUserApiUpdateAlert = async(id: string, enable: boolean): Promise<void> => {
  return rendererInvoke(WIN_MAIN_RENDERER_EVENT_NAME.user_api_set_allow_update_alert, { id, enable })
}
export const onUserApiStatus = (listener: LX.IpcRendererEventListenerParams<LX.UserApi.UserApiStatus>): RemoveListener => {
  rendererOn(WIN_MAIN_RENDERER_EVENT_NAME.user_api_status, listener)
  return () => {
    rendererOff(WIN_MAIN_RENDERER_EVENT_NAME.user_api_status, listener)
  }
}
export const onPlatformLikedSyncFailed = (listener: LX.IpcRendererEventListenerParams<LX.PlatformLiked.Report[]>): RemoveListener => {
  rendererOn(WIN_MAIN_RENDERER_EVENT_NAME.platform_liked_sync_failed, listener)
  return () => {
    rendererOff(WIN_MAIN_RENDERER_EVENT_NAME.platform_liked_sync_failed, listener)
  }
}
export const onPlatformLikedChanged = (listener: LX.IpcRendererEventListenerParams<LX.PlatformPlaylistProvider>): RemoveListener => {
  rendererOn(WIN_MAIN_RENDERER_EVENT_NAME.platform_liked_changed, listener)
  return () => {
    rendererOff(WIN_MAIN_RENDERER_EVENT_NAME.platform_liked_changed, listener)
  }
}
// 从平台"我喜欢"删歌，成功的歌主进程会一起从本地"我喜欢"删掉；失败由主进程弹框
export const removePlatformLikedSongs = async({ provider, accountKey, songs }: LX.PlatformLiked.RemoveRequest) => {
  return rendererInvoke<LX.PlatformLiked.RemoveRequest, LX.PlatformLiked.Result>(WIN_MAIN_RENDERER_EVENT_NAME.platform_liked_remove, {
    provider,
    accountKey,
    songs: toCloneable(songs),
  })
}
export const getUserApiList = async() => {
  return rendererInvoke<LX.UserApi.UserApiInfo[]>(WIN_MAIN_RENDERER_EVENT_NAME.get_user_api_list)
}
export function sendUserApiRequest(
  params: LX.UserApi.SourceUserApiRequestParams,
): Promise<LX.UserApi.UserApiRequestResult>
export async function sendUserApiRequest(
  params: LX.UserApi.SourceUserApiRequestParams,
): Promise<LX.UserApi.UserApiRequestResult> {
  return rendererInvoke<LX.UserApi.SourceUserApiRequestParams, LX.UserApi.UserApiRequestResult>(
    WIN_MAIN_RENDERER_EVENT_NAME.request_user_api,
    params,
  )
}
export const userApiRequestCancel = (params: LX.UserApi.SourceUserApiRequestCancelParams) => {
  rendererSend(WIN_MAIN_RENDERER_EVENT_NAME.request_user_api_cancel, params)
}
export const ensureUserApi = async(apiId: string): Promise<LX.UserApi.UserApiEnsureResult> => {
  return rendererInvoke<LX.UserApi.UserApiEnsureParams, LX.UserApi.UserApiEnsureResult>(
    WIN_MAIN_RENDERER_EVENT_NAME.ensure_user_api,
    apiId,
  )
}
export const acquireUserApiRuntime = (params: LX.UserApi.UserApiRuntimeLeaseParams) => {
  rendererSend(WIN_MAIN_RENDERER_EVENT_NAME.acquire_user_api_runtime, params)
}
export const releaseUserApiRuntime = (params: LX.UserApi.UserApiRuntimeLeaseParams) => {
  rendererSend(WIN_MAIN_RENDERER_EVENT_NAME.release_user_api_runtime, params)
}

// export const setDesktopLyricInfo = (type, data, info) => {
//   rendererSend(WIN_MAIN_RENDERER_EVENT_NAME.set_lyric_info, {
//     type,
//     data,
//     info,
//   })
// }
// export const onGetDesktopLyricInfo = callback => {
//   rendererOn(WIN_MAIN_RENDERER_EVENT_NAME.get_lyric_info, callback)
//   return () => {
//     rendererOff(callback)
//   }
// }

export const sendPlayerStatus = (status: Partial<LX.Player.Status>) => {
  rendererSend<Partial<LX.Player.Status>>(WIN_MAIN_RENDERER_EVENT_NAME.player_status, status)
}


export const sendOpenAPIAction = async(action: LX.OpenAPI.Actions) => {
  return rendererInvoke<LX.OpenAPI.Actions, LX.OpenAPI.Status>(WIN_MAIN_RENDERER_EVENT_NAME.open_api_action, action)
}

export const savePlayInfo = (playInfo: LX.Player.SavedPlayInfo) => {
  rendererSend(WIN_MAIN_RENDERER_EVENT_NAME.save_data, {
    path: DATA_KEYS.playInfo,
    data: playInfo,
  })
}
// 获取上次关闭时的当前歌曲播放信息
export const getPlayInfo = async() => {
  return rendererInvoke<string, LX.Player.SavedPlayInfo | null>(WIN_MAIN_RENDERER_EVENT_NAME.get_data, DATA_KEYS.playInfo)
}

export const saveRecentPlayList = (list: LX.Music.MusicInfo[]) => {
  rendererSend(WIN_MAIN_RENDERER_EVENT_NAME.save_data, {
    path: DATA_KEYS.recentPlayList,
    data: toCloneable(list),
  })
}
export const getRecentPlayList = async() => {
  return rendererInvoke<string, LX.Music.MusicInfo[] | null>(WIN_MAIN_RENDERER_EVENT_NAME.get_data, DATA_KEYS.recentPlayList)
}

export const saveListeningTimeStats = (stats: ListeningTimeStats) => {
  rendererSend(WIN_MAIN_RENDERER_EVENT_NAME.save_data, {
    path: DATA_KEYS.listeningTimeStats,
    data: toCloneable(stats),
  })
}
export const getListeningTimeStats = async() => {
  return rendererInvoke<string, ListeningTimeStats | null>(WIN_MAIN_RENDERER_EVENT_NAME.get_data, DATA_KEYS.listeningTimeStats)
}

export const saveViewPrevState = (state: LocalStateSnapshotV1['viewPrevState']) => {
  void setLocalState({ version: 1, key: 'view_prev_state', value: state, updatedAtMs: Date.now() })
    .catch(reportPersistenceFailure)
}
export const getViewPrevState = async() => {
  return (await getLocalState()).viewPrevState
}
export const getSystemFonts = async() => {
  return rendererInvoke<string[]>(CMMON_EVENT_NAME.get_system_fonts).catch(() => {
    return []
  })
}

export const getSoundEffectState = async() => {
  return rendererInvoke<SoundEffectStateV1>(WIN_MAIN_RENDERER_EVENT_NAME.get_sound_effect_state)
}

export const saveSoundEffectState = (state: SoundEffectStateV1) => {
  rendererSend<SoundEffectStateV1>(WIN_MAIN_RENDERER_EVENT_NAME.save_sound_effect_state, state)
}

// export const getUserSoundEffectPitchShifterPresetList = async() => {
//   return rendererInvoke<LX.SoundEffect.PitchShifterPreset[]>(WIN_MAIN_RENDERER_EVENT_NAME.get_sound_effect_pitch_shifter_preset)
// }

// export const saveUserSoundEffectPitchShifterPresetList = (list: LX.SoundEffect.PitchShifterPreset[]) => {
//   rendererSend<LX.SoundEffect.PitchShifterPreset[]>(WIN_MAIN_RENDERER_EVENT_NAME.save_sound_effect_pitch_shifter_preset, list)
// }

export const allHotKeys = markRaw({
  local: [
    {
      name: hotKeys.HOTKEY_PLAYER.toggle_play.name,
      action: hotKeys.HOTKEY_PLAYER.toggle_play.action,
      type: APP_EVENT_NAMES.winMainName,
    },
    {
      name: hotKeys.HOTKEY_PLAYER.prev.name,
      action: hotKeys.HOTKEY_PLAYER.prev.action,
      type: APP_EVENT_NAMES.winMainName,
    },
    {
      name: hotKeys.HOTKEY_PLAYER.next.name,
      action: hotKeys.HOTKEY_PLAYER.next.action,
      type: APP_EVENT_NAMES.winMainName,
    },
    {
      name: hotKeys.HOTKEY_PLAYER.seekbackward.name,
      action: hotKeys.HOTKEY_PLAYER.seekbackward.action,
      type: APP_EVENT_NAMES.winMainName,
    },
    {
      name: hotKeys.HOTKEY_PLAYER.seekforward.name,
      action: hotKeys.HOTKEY_PLAYER.seekforward.action,
      type: APP_EVENT_NAMES.winMainName,
    },
    {
      name: hotKeys.HOTKEY_PLAYER.music_dislike.name,
      action: hotKeys.HOTKEY_PLAYER.music_dislike.action,
      type: APP_EVENT_NAMES.winMainName,
    },
    {
      name: hotKeys.HOTKEY_COMMON.focusSearchInput.name,
      action: hotKeys.HOTKEY_COMMON.focusSearchInput.action,
      type: APP_EVENT_NAMES.winMainName,
    },
    {
      name: hotKeys.HOTKEY_COMMON.min.name,
      action: hotKeys.HOTKEY_COMMON.min.action,
      type: APP_EVENT_NAMES.winMainName,
    },
    {
      name: hotKeys.HOTKEY_COMMON.close.name,
      action: hotKeys.HOTKEY_COMMON.close.action,
      type: APP_EVENT_NAMES.winMainName,
    },
  ],
  global: [
    {
      name: hotKeys.HOTKEY_COMMON.min_toggle.name,
      action: hotKeys.HOTKEY_COMMON.min_toggle.action,
      type: APP_EVENT_NAMES.winMainName,
    },
    {
      name: hotKeys.HOTKEY_COMMON.hide_toggle.name,
      action: hotKeys.HOTKEY_COMMON.hide_toggle.action,
      type: APP_EVENT_NAMES.winMainName,
    },
    {
      name: hotKeys.HOTKEY_COMMON.close.name,
      action: hotKeys.HOTKEY_COMMON.close.action,
      type: APP_EVENT_NAMES.winMainName,
    },
    {
      name: hotKeys.HOTKEY_PLAYER.toggle_play.name,
      action: hotKeys.HOTKEY_PLAYER.toggle_play.action,
      type: APP_EVENT_NAMES.winMainName,
    },
    {
      name: hotKeys.HOTKEY_PLAYER.prev.name,
      action: hotKeys.HOTKEY_PLAYER.prev.action,
      type: APP_EVENT_NAMES.winMainName,
    },
    {
      name: hotKeys.HOTKEY_PLAYER.next.name,
      action: hotKeys.HOTKEY_PLAYER.next.action,
      type: APP_EVENT_NAMES.winMainName,
    },
    {
      name: hotKeys.HOTKEY_PLAYER.seekbackward.name,
      action: hotKeys.HOTKEY_PLAYER.seekbackward.action,
      type: APP_EVENT_NAMES.winMainName,
    },
    {
      name: hotKeys.HOTKEY_PLAYER.seekforward.name,
      action: hotKeys.HOTKEY_PLAYER.seekforward.action,
      type: APP_EVENT_NAMES.winMainName,
    },
    {
      name: hotKeys.HOTKEY_PLAYER.volume_up.name,
      action: hotKeys.HOTKEY_PLAYER.volume_up.action,
      type: APP_EVENT_NAMES.winMainName,
    },
    {
      name: hotKeys.HOTKEY_PLAYER.volume_down.name,
      action: hotKeys.HOTKEY_PLAYER.volume_down.action,
      type: APP_EVENT_NAMES.winMainName,
    },
    {
      name: hotKeys.HOTKEY_PLAYER.volume_mute.name,
      action: hotKeys.HOTKEY_PLAYER.volume_mute.action,
      type: APP_EVENT_NAMES.winMainName,
    },
    {
      name: hotKeys.HOTKEY_PLAYER.music_love.name,
      action: hotKeys.HOTKEY_PLAYER.music_love.action,
      type: APP_EVENT_NAMES.winMainName,
    },
    {
      name: hotKeys.HOTKEY_PLAYER.music_unlove.name,
      action: hotKeys.HOTKEY_PLAYER.music_unlove.action,
      type: APP_EVENT_NAMES.winMainName,
    },
    {
      name: hotKeys.HOTKEY_PLAYER.music_dislike.name,
      action: hotKeys.HOTKEY_PLAYER.music_dislike.action,
      type: APP_EVENT_NAMES.winMainName,
    },
    {
      name: hotKeys.HOTKEY_DESKTOP_LYRIC.toggle_visible.name,
      action: hotKeys.HOTKEY_DESKTOP_LYRIC.toggle_visible.action,
      type: APP_EVENT_NAMES.winLyricName,
    },
    {
      name: hotKeys.HOTKEY_DESKTOP_LYRIC.toggle_lock.name,
      action: hotKeys.HOTKEY_DESKTOP_LYRIC.toggle_lock.action,
      type: APP_EVENT_NAMES.winLyricName,
    },
    {
      name: hotKeys.HOTKEY_DESKTOP_LYRIC.toggle_always_top.name,
      action: hotKeys.HOTKEY_DESKTOP_LYRIC.toggle_always_top.action,
      type: APP_EVENT_NAMES.winLyricName,
    },
  ],
})

export const hotKeySetEnable = async(enable: boolean) => {
  return rendererInvoke(HOTKEY_RENDERER_EVENT_NAME.enable, enable)
}

export const hotKeySetConfig = async(config: LX.HotKeyActions) => {
  return rendererInvoke(HOTKEY_RENDERER_EVENT_NAME.set_config, config)
}

export const hotKeyGetStatus = async() => {
  return rendererInvoke<LX.HotKeyState>(HOTKEY_RENDERER_EVENT_NAME.status)
}

// 主进程操作播放器状态
export const onPlayerAction = (listener: LX.IpcRendererEventListenerParams<{
  action: LX.Player.StatusButtonActions
  data?: unknown
}>): RemoveListener => {
  rendererOn(WIN_MAIN_RENDERER_EVENT_NAME.player_action_on_button_click, listener)
  return () => {
    rendererOff(WIN_MAIN_RENDERER_EVENT_NAME.player_action_on_button_click, listener)
  }
}
export const onTrayMenuNavigate = (listener: LX.IpcRendererEventListenerParams<{
  path: string
}>): RemoveListener => {
  rendererOn(WIN_MAIN_RENDERER_EVENT_NAME.tray_menu_navigate, listener)
  return () => {
    rendererOff(WIN_MAIN_RENDERER_EVENT_NAME.tray_menu_navigate, listener)
  }
}
// export const setTaskbarThumbnailClip = async(clip: Electron.Rectangle) => {
//   await rendererInvoke(WIN_MAIN_RENDERER_EVENT_NAME.taskbar_set_thumbnail_clip, clip)
// }
// 播放器状态更新 通知主进程
export const setPlayerAction = (buttons: LX.TaskBarButtonFlags) => {
  rendererSend(WIN_MAIN_RENDERER_EVENT_NAME.player_action_set_buttons, buttons)
}

/**
 * On Theme Change
 * @param listener LX.IpcRendererEventListenerParams<shouldUseDarkColors: boolean>
 * @returns RemoveListener Fn
 */
export const onThemeChange = (listener: LX.IpcRendererEventListenerParams<LX.ThemeSetting>): RemoveListener => {
  rendererOn(CMMON_EVENT_NAME.theme_change, listener)
  return () => {
    rendererOff(CMMON_EVENT_NAME.theme_change, listener)
  }
}

/**
 * 选择路径
 */
export const showSelectDialog = async(options: Electron.OpenDialogOptions) => {
  return rendererInvoke<Electron.OpenDialogOptions, Electron.OpenDialogReturnValue>(WIN_MAIN_RENDERER_EVENT_NAME.show_select_dialog, options)
}

/**
 * 打开保存对话框
 */
export const openSaveDir = async(options: Electron.SaveDialogOptions) => {
  return rendererInvoke<Electron.SaveDialogOptions, Electron.SaveDialogReturnValue>(WIN_MAIN_RENDERER_EVENT_NAME.show_save_dialog, options)
}

/**
 * 在资源管理器中定位文件
 */
export const openDirInExplorer = async(path: string) => {
  return rendererSend<string>(WIN_MAIN_RENDERER_EVENT_NAME.open_dir_in_explorer, path)
}

/**
 * 获取缓存大小
 */
export const getCacheSize = async() => {
  return rendererInvoke<number>(WIN_MAIN_RENDERER_EVENT_NAME.get_cache_size)
}

/**
 * 清除缓存
 */
export const clearCache = async() => {
  await rendererInvoke(WIN_MAIN_RENDERER_EVENT_NAME.clear_cache)
}

/**
 * 设置窗口大小
 * @param {*} width
 * @param {*} height
 */
export const setWindowSize = (width: number, height: number) => {
  const params: Partial<Electron.Rectangle> = {
    width,
    height,
  }
  rendererSend(WIN_MAIN_RENDERER_EVENT_NAME.set_window_size, params)
}


export const getPlayerLyric = async(musicInfo: LX.Music.MusicInfo) => {
  return rendererInvoke<LX.Music.LyricInfoQuery, LX.Player.LyricInfo>(WIN_MAIN_RENDERER_EVENT_NAME.get_palyer_lyric, {
    provider: musicInfo.source, sourceTrackId: musicInfo.id, nowMs: Date.now(),
  })
}

export const getLyricRaw = async(musicInfo: LX.Music.MusicInfo): Promise<LX.Music.LyricInfo> => {
  return rendererInvoke<LX.Music.LyricInfoQuery, LX.Music.LyricInfo>(WIN_MAIN_RENDERER_EVENT_NAME.get_lyric_raw, {
    provider: musicInfo.source, sourceTrackId: musicInfo.id, nowMs: Date.now(),
  })
}

export const clearLyricRaw = async() => {
  await rendererInvoke(WIN_MAIN_RENDERER_EVENT_NAME.clear_lyric_raw)
}

export const getLyricRawCount = async() => {
  return rendererInvoke<number>(WIN_MAIN_RENDERER_EVENT_NAME.get_lyric_raw_count)
}


export const getLyricEdited = async(musicInfo: LX.Music.MusicInfo): Promise<LX.Music.LyricInfo> => {
  return rendererInvoke<string, LX.Music.LyricInfo>(WIN_MAIN_RENDERER_EVENT_NAME.get_lyric_edited, musicInfo.id)
}

export const saveLyric = async(musicInfo: LX.Music.MusicInfo, lyricInfo: LX.Music.LyricInfo | LX.Player.LyricInfo) => {
  // console.log(musicInfo)
  if ('rawlrcInfo' in lyricInfo) {
    const { rawlrcInfo, ...info } = lyricInfo
    const tasks = [
      rendererInvoke<LX.Music.LyricInfoSave>(WIN_MAIN_RENDERER_EVENT_NAME.save_lyric_raw, {
        id: musicInfo.id,
        provider: musicInfo.source,
        lyrics: rawlrcInfo,
      }),
    ]
    if (info.lyric != rawlrcInfo.lyric) {
      tasks.push(rendererInvoke<LX.Music.LyricInfoSave>(WIN_MAIN_RENDERER_EVENT_NAME.save_lyric_edited, {
        id: musicInfo.id,
        provider: musicInfo.source,
        lyrics: info,
      }))
    }
    console.log(tasks)
    await Promise.all(tasks)
  } else {
    await rendererInvoke<LX.Music.LyricInfoSave>(WIN_MAIN_RENDERER_EVENT_NAME.save_lyric_raw, {
      id: musicInfo.id,
      provider: musicInfo.source,
      lyrics: lyricInfo,
    })
  }
}
export const saveLyricEdited = async(musicInfo: LX.Music.MusicInfo, lyricInfo: LX.Music.LyricInfo) => {
  await rendererInvoke<LX.Music.LyricInfoSave>(WIN_MAIN_RENDERER_EVENT_NAME.save_lyric_edited, {
    id: musicInfo.id,
    provider: musicInfo.source,
    lyrics: lyricInfo,
  })
}
export const removeLyricEdited = async(musicInfo: LX.Music.MusicInfo) => {
  await rendererInvoke(WIN_MAIN_RENDERER_EVENT_NAME.remove_lyric_edited, musicInfo.id)
}

export const clearLyric = async() => {
  await rendererInvoke(WIN_MAIN_RENDERER_EVENT_NAME.clear_lyric_raw)
}

export const clearLyricEdited = async() => {
  await rendererInvoke(WIN_MAIN_RENDERER_EVENT_NAME.clear_lyric_edited)
}

export const getLyricEditedCount = async() => {
  return rendererInvoke<number>(WIN_MAIN_RENDERER_EVENT_NAME.get_lyric_edited_count)
}


export const saveTheme = async(theme: LX.Theme, stagingId?: string) => {
  return rendererInvoke<LX.ThemeSaveRequest, LX.ThemeSaveResult>(WIN_MAIN_RENDERER_EVENT_NAME.save_theme, { theme, stagingId })
}
export const stageThemeImage = async(sourcePath: string) => {
  return rendererInvoke<{ sourcePath: string }, LX.StagedThemeImage>(WIN_MAIN_RENDERER_EVENT_NAME.stage_theme_image, { sourcePath })
}
export const discardThemeImage = async(stagingId: string) => {
  return rendererInvoke<{ stagingId: string }>(WIN_MAIN_RENDERER_EVENT_NAME.discard_theme_image, { stagingId })
}
export const getRunTempRoot = async() => rendererInvoke<LX.RunTempChildOwnership>(WIN_MAIN_RENDERER_EVENT_NAME.get_run_temp_root)
export const removeTheme = async(id: string) => {
  return rendererInvoke<string, LX.Theme[]>(WIN_MAIN_RENDERER_EVENT_NAME.remove_theme, id)
}
export const getThemes = async() => {
  return rendererInvoke<{ themes: LX.Theme[], userThemes: LX.Theme[], dataPath: string }>(WIN_MAIN_RENDERER_EVENT_NAME.get_themes)
}

export const requestMusicUrlAuthorization = async(
  provider: PersistentMusicUrlProviderV1,
): Promise<MusicUrlAuthorizationV1 | null> => {
  return rendererInvoke<LX.Music.MusicUrlAuthorizationRequestV1, MusicUrlAuthorizationV1 | null>(
    WIN_MAIN_RENDERER_EVENT_NAME.music_url_authorize,
    { provider },
  )
}

const isStaleMusicUrlAuthorization = (error: unknown): boolean => {
  const value = error as { code?: unknown, message?: unknown }
  return value?.code == 'music_url_authorization_stale' ||
    (typeof value?.message == 'string' && value.message.endsWith('music_url_authorization_stale'))
}

export const getMusicUrl = async(key: AuthorizedMusicUrlKeyV1): Promise<MusicUrlCacheValueV1 | null> => {
  try {
    const result = await rendererInvoke<LX.Music.AuthorizedMusicUrlGetInputV1, CacheReadResultV1<MusicUrlCacheValueV1>>(
      WIN_MAIN_RENDERER_EVENT_NAME.music_url_get,
      { ...key, nowMs: Date.now() },
    )
    if (result.status != 'hit' || result.value == null || typeof result.value.url != 'string' ||
      !Number.isSafeInteger(result.value.expiresAtMs) || result.value.expiresAtMs < 0) return null
    return result.value
  } catch (error) {
    if (isStaleMusicUrlAuthorization(error)) return null
    throw error
  }
}

const cachePersistenceUnavailable = (code: CacheDiagnosticCodeV1): Error & { code: CacheDiagnosticCodeV1 } =>
  Object.assign(new Error(code), { code })

const requireCacheStored = (result: CacheWriteResultV1): void => {
  if (result.status == 'unavailable') throw cachePersistenceUnavailable(result.code)
}

interface LegacyMusicUrlOwner {
  provider: PersistentMusicUrlProviderV1
  sourceTrackId: string
  quality: LX.Quality
}

const legacyMusicUrlOwners = new Map<string, LegacyMusicUrlOwner>()
const legacyMusicUrlQualityPattern = /_(128k|192k|320k|master|atmos_plus|atmos|flac24bit|flac|ape|wav)$/

const getLegacyMusicUrlKey = (sourceTrackId: string, quality: LX.Quality): string =>
  [sourceTrackId, quality].join('_')

const parseLegacyMusicUrlOwner = (key: string): LegacyMusicUrlOwner | null => {
  const match = legacyMusicUrlQualityPattern.exec(key)
  if (match == null) return null
  const sourceTrackId = key.slice(0, -match[0].length)
  const provider = sourceTrackId.startsWith('wy_')
    ? 'wy'
    : sourceTrackId.startsWith('tx_')
      ? 'tx'
      : null
  if (provider == null || sourceTrackId.length <= provider.length + 1) return null
  return { provider, sourceTrackId, quality: match[1] as LX.Quality }
}

const authorizeMusicUrlOwner = async(owner: LegacyMusicUrlOwner): Promise<AuthorizedMusicUrlKeyV1 | null> => {
  const authorization = await requestMusicUrlAuthorization(owner.provider)
  return authorization == null ? null : {
    authorization,
    sourceTrackId: owner.sourceTrackId,
    quality: owner.quality,
  }
}

const getAuthorizedMusicUrlKeyByLegacyKey = async(key: string): Promise<AuthorizedMusicUrlKeyV1 | null> => {
  const owner = legacyMusicUrlOwners.get(key) ?? parseLegacyMusicUrlOwner(key)
  return owner == null ? null : authorizeMusicUrlOwner(owner)
}

const getAuthorizedMusicUrlKey = async(
  musicInfo: LX.Music.MusicInfo,
  quality: LX.Quality,
): Promise<AuthorizedMusicUrlKeyV1 | null> => {
  if (musicInfo.source != 'wy' && musicInfo.source != 'tx') return null
  const owner: LegacyMusicUrlOwner = {
    provider: musicInfo.source,
    sourceTrackId: musicInfo.id,
    quality,
  }
  legacyMusicUrlOwners.set(getLegacyMusicUrlKey(musicInfo.id, quality), owner)
  return authorizeMusicUrlOwner(owner)
}

export const getMusicUrlByKey = async(key: string): Promise<string> => {
  const authorizedKey = await getAuthorizedMusicUrlKeyByLegacyKey(key)
  return authorizedKey == null ? '' : (await getMusicUrl(authorizedKey))?.url ?? ''
}

const putMusicUrl = async(
  key: AuthorizedMusicUrlKeyV1,
  value: MusicUrlCacheWriteValueV1,
  providerExpiresAtMs?: number,
) => {
  const effectiveExpiresAtMs = providerExpiresAtMs ?? value.expiresAtMs
  try {
    const result = await rendererInvoke<LX.Music.AuthorizedMusicUrlPutInputV1, CacheWriteResultV1>(WIN_MAIN_RENDERER_EVENT_NAME.music_url_put, {
      ...key,
      url: value.url,
      nowMs: Date.now(),
      ...(value.reportedQuality == null ? {} : { reportedQuality: value.reportedQuality }),
      ...(effectiveExpiresAtMs == null ? {} : { providerExpiresAtMs: effectiveExpiresAtMs }),
    })
    requireCacheStored(result)
  } catch (error) {
    if (!isStaleMusicUrlAuthorization(error)) throw error
  }
}

const deleteMusicUrl = async(key: AuthorizedMusicUrlKeyV1): Promise<void> => {
  try {
    const result = await rendererInvoke<AuthorizedMusicUrlDeleteInputV1, CacheWriteResultV1>(
      WIN_MAIN_RENDERER_EVENT_NAME.music_url_delete,
      key,
    )
    requireCacheStored(result)
  } catch (error) {
    if (!isStaleMusicUrlAuthorization(error)) throw error
  }
}

export function saveMusicUrl(
  key: AuthorizedMusicUrlKeyV1,
  value: MusicUrlCacheWriteValueV1,
  providerExpiresAtMs?: number,
): Promise<void>
export function saveMusicUrl(musicInfo: LX.Music.MusicInfo, quality: LX.Quality, url: string): Promise<void>
export async function saveMusicUrl(
  keyOrMusicInfo: AuthorizedMusicUrlKeyV1 | LX.Music.MusicInfo,
  valueOrQuality: MusicUrlCacheWriteValueV1 | LX.Quality,
  providerExpiresAtMsOrUrl?: number | string,
): Promise<void> {
  if ('authorization' in keyOrMusicInfo) {
    await putMusicUrl(
      keyOrMusicInfo,
      valueOrQuality as MusicUrlCacheWriteValueV1,
      typeof providerExpiresAtMsOrUrl == 'number' ? providerExpiresAtMsOrUrl : undefined,
    )
    return
  }
  if (typeof providerExpiresAtMsOrUrl != 'string') throw new TypeError('Music URL is required')
  const key = await getAuthorizedMusicUrlKey(keyOrMusicInfo, valueOrQuality as LX.Quality)
  if (key != null) await putMusicUrl(key, { url: providerExpiresAtMsOrUrl, reportedQuality: null })
}

export const removeMusicUrlByKey = async(key: string) => {
  const authorizedKey = await getAuthorizedMusicUrlKeyByLegacyKey(key)
  if (authorizedKey == null) return
  await deleteMusicUrl(authorizedKey)
}

export const removeMusicUrl = async(key: AuthorizedMusicUrlKeyV1) => {
  await deleteMusicUrl(key)
}

/**
 * 清理所有缓存的歌曲URL
 */
export const clearMusicUrl = async() => {
  const result = await rendererInvoke(WIN_MAIN_RENDERER_EVENT_NAME.music_url_clear)
  notifyLocalCacheGeneration(result)
}

export const getMusicUrlCount = async() => {
  return rendererInvoke<number>(WIN_MAIN_RENDERER_EVENT_NAME.music_url_count)
}

export interface AudioCacheFileMatch {
  filePath: string
  quality: LX.Quality
  qualityConfirmed?: boolean
  ext: string
}

export interface AudioCacheStreamRegistrationInput {
  provider: LX.OnlineSource
  sourceTrackId: string
  quality: LX.Quality
  qualityConfirmed?: boolean
  upstreamUrl: string
  musicInfo: LX.Music.MusicInfoOnline
}

export const lookupAudioCacheComplete = async(
  input: AudioCacheKeyV1,
): Promise<AudioCacheFileMatch | null> => {
  return rendererInvoke<AudioCacheKeyV1, AudioCacheFileMatch | null>(
    WIN_MAIN_RENDERER_EVENT_NAME.audio_cache_lookup_complete,
    input,
  )
}

export const findBestAudioCacheComplete = async(
  input: { provider: LX.OnlineSource, sourceTrackId: string, maxQuality?: LX.Quality },
): Promise<AudioCacheFileMatch | null> => {
  return rendererInvoke<{ provider: LX.OnlineSource, sourceTrackId: string, maxQuality?: LX.Quality }, AudioCacheFileMatch | null>(
    WIN_MAIN_RENDERER_EVENT_NAME.audio_cache_find_best_complete,
    input,
  )
}

export const registerAudioCacheStream = async(
  input: AudioCacheStreamRegistrationInput,
): Promise<{ token: string, proxyUrl: string } | null> => {
  return rendererInvoke<AudioCacheStreamRegistrationInput, { token: string, proxyUrl: string } | null>(
    WIN_MAIN_RENDERER_EVENT_NAME.audio_cache_register_stream,
    toCloneable(input),
  )
}

export const getStreamAudioHeader = async(token: string) =>
  rendererInvoke<{ token: string }, AudioHeader | null>(WIN_MAIN_RENDERER_EVENT_NAME.audio_cache_stream_header, { token })

export const confirmAudioCacheStream = async(token: string): Promise<void> => {
  await rendererInvoke<{ token: string }>(
    WIN_MAIN_RENDERER_EVENT_NAME.audio_cache_confirm_stream,
    { token },
  )
}

export const abortAudioCacheStream = async(
  token: string,
  options?: { discardPartial?: boolean },
): Promise<void> => {
  await rendererInvoke<{ token: string, discardPartial?: boolean }>(
    WIN_MAIN_RENDERER_EVENT_NAME.audio_cache_abort_stream,
    { token, discardPartial: Boolean(options?.discardPartial) },
  )
}

export const getAudioCacheStats = async(): Promise<AudioCacheStatsV1> => {
  return rendererInvoke<AudioCacheStatsV1>(WIN_MAIN_RENDERER_EVENT_NAME.audio_cache_get_stats)
}

export const clearAudioCache = async(): Promise<void> => {
  await rendererInvoke(WIN_MAIN_RENDERER_EVENT_NAME.audio_cache_clear)
}

export const pruneAudioCache = async(maxBytes?: number): Promise<void> => {
  await rendererInvoke<{ maxBytes?: number } | undefined>(
    WIN_MAIN_RENDERER_EVENT_NAME.audio_cache_prune,
    maxBytes == null ? undefined : { maxBytes },
  )
}

export const deleteAudioCacheEntry = async(input: AudioCacheKeyV1): Promise<void> => {
  await rendererInvoke<AudioCacheKeyV1>(
    WIN_MAIN_RENDERER_EVENT_NAME.audio_cache_delete_entry,
    input,
  )
}

export const copyAudioCacheToDownload = async(
  input: AudioCacheKeyV1 & { targetPath: string },
): Promise<boolean> => {
  return rendererInvoke<AudioCacheKeyV1 & { targetPath: string }, boolean>(
    WIN_MAIN_RENDERER_EVENT_NAME.audio_cache_archive_copy,
    input,
  )
}

export const onAudioCacheEntryCompleted = (
  listener: LX.IpcRendererEventListenerParams<AudioCacheCompletedEventV1>,
): RemoveListener => {
  rendererOn(AUDIO_CACHE_COMPLETED_EVENT, listener)
  return () => {
    rendererOff(AUDIO_CACHE_COMPLETED_EVENT, listener)
  }
}

export const testWebDAV = async(config: LX.Music.WebDAVConfig) => {
  return rendererInvoke<LX.Music.WebDAVConfig, boolean>(WIN_MAIN_RENDERER_EVENT_NAME.webdav_test, config)
}

export const getWebDAVCredentialStatus = async() => {
  return rendererInvoke<LX.Music.WebDAVCredentialStatus>(WIN_MAIN_RENDERER_EVENT_NAME.webdav_get_credential_status)
}

export const setWebDAVCredentials = async(credentials: LX.Music.WebDAVCredentialInput) => {
  return rendererInvoke<LX.Music.WebDAVCredentialInput, LX.Music.WebDAVCredentialSaveResult>(
    WIN_MAIN_RENDERER_EVENT_NAME.webdav_set_credentials,
    credentials,
  )
}

export const removeWebDAVCredentials = async() => {
  await rendererInvoke(WIN_MAIN_RENDERER_EVENT_NAME.webdav_remove_credentials)
}

export const listWebDAVMusics = async(params?: LX.Music.WebDAVListMusicParams) => {
  return rendererInvoke<LX.Music.WebDAVListMusicParams | undefined, LX.Music.MusicInfoWebDAV[]>(WIN_MAIN_RENDERER_EVENT_NAME.webdav_list_musics, params)
}

export const getWebDAVMusicUrl = async(musicInfo: LX.Music.MusicInfoWebDAV) => {
  return rendererInvoke<LX.Music.MusicInfoWebDAV, string>(WIN_MAIN_RENDERER_EVENT_NAME.webdav_get_music_url, musicInfo)
}

export const getWebDAVStreamHeader = async(token: string) =>
  rendererInvoke<{ token: string }, AudioHeader | null>(WIN_MAIN_RENDERER_EVENT_NAME.webdav_stream_header, { token })

export const getWebDAVMusicPic = async(musicInfo: LX.Music.MusicInfoWebDAV) => {
  return rendererInvoke<LX.Music.MusicInfoWebDAV, string>(WIN_MAIN_RENDERER_EVENT_NAME.webdav_get_music_pic, musicInfo)
}

export const getWebDAVMusicLyric = async(musicInfo: LX.Music.MusicInfoWebDAV) => {
  return rendererInvoke<LX.Music.MusicInfoWebDAV, LX.Music.LyricInfo | null>(WIN_MAIN_RENDERER_EVENT_NAME.webdav_get_music_lyric, musicInfo)
}

export const scanLocalMusicFolders = async(params?: LX.Music.LocalMusicScanParams) => {
  return rendererInvoke<LX.Music.LocalMusicScanParams | undefined, LX.Music.MusicInfoLocal[]>(
    WIN_MAIN_RENDERER_EVENT_NAME.local_music_scan,
    params,
  )
}

export const uploadLocalMusicToWebDAV = async(musicInfo: LX.Music.MusicInfoLocal, webdavDir?: string) => {
  return rendererInvoke<LX.Music.LocalMusicUploadParams, LX.Music.MusicInfoWebDAV>(
    WIN_MAIN_RENDERER_EVENT_NAME.local_music_upload_to_webdav,
    {
      musicInfo,
      webdavDir,
    },
  )
}

export const getQQMusicAccountStatus = async() => {
  return rendererInvoke<LX.QQMusic.AccountStatus>(WIN_MAIN_RENDERER_EVENT_NAME.qq_music_get_account_status)
}

export const createQQMusicLoginQr = async(requestId: string) => {
  return rendererInvoke<string, LX.QQMusic.LoginQr>(
    WIN_MAIN_RENDERER_EVENT_NAME.qq_music_login_qr_create,
    requestId,
  )
}

export const checkQQMusicLoginQr = async(key: string) => {
  return rendererInvoke<string, LX.QQMusic.LoginQrCheck>(WIN_MAIN_RENDERER_EVENT_NAME.qq_music_login_qr_check, key)
}

export const cancelQQMusicLoginQr = async(requestId: string): Promise<void> => {
  // eslint-disable-next-line @typescript-eslint/no-invalid-void-type
  await rendererInvoke<string, void>(
    WIN_MAIN_RENDERER_EVENT_NAME.qq_music_login_qr_cancel,
    requestId,
  )
}

export const logoutQQMusic = async() => {
  await rendererInvoke(WIN_MAIN_RENDERER_EVENT_NAME.qq_music_logout)
}

export const getQQMusicGuessLikeSongs = async(
  continuation = false,
  apiVersion: LX.QQMusic.GuessLikeApiVersion = 'new',
) => {
  return rendererInvoke<LX.QQMusic.GuessLikeRequest, LX.Music.MusicInfo_tx[]>(
    WIN_MAIN_RENDERER_EVENT_NAME.qq_music_get_guess_like_songs,
    { continuation, apiVersion },
  )
}

export const getQQMusicBrushSongs = async(continuation = false) => {
  return rendererInvoke<LX.QQMusic.GuessLikeRequest, LX.Music.MusicInfo_tx[]>(
    WIN_MAIN_RENDERER_EVENT_NAME.qq_music_get_guess_like_songs,
    { continuation, apiVersion: 'new', radioMode: 'brush' },
  )
}

export const getQQMusicDailyRecommendSongs = async() => {
  return rendererInvoke<LX.Music.MusicInfo_tx[]>(WIN_MAIN_RENDERER_EVENT_NAME.qq_music_get_daily_recommend_songs)
}

export const getQQMusicHomeRecommendation = async() => {
  return rendererInvoke<LX.QQMusic.HomeRecommendation>(WIN_MAIN_RENDERER_EVENT_NAME.qq_music_get_home_recommendation)
}

export const getQQMusicPlaylistDetail = async(id: string, page = 1) => {
  return rendererInvoke<LX.QQMusic.PlaylistDetailParams, LX.QQMusic.PlaylistDetailInfo>(
    WIN_MAIN_RENDERER_EVENT_NAME.qq_music_get_playlist_detail,
    { id, page },
  )
}

export const dislikeQQMusic = async(musicInfo: LX.Music.MusicInfo_tx): Promise<void> => {
  // eslint-disable-next-line @typescript-eslint/no-invalid-void-type
  await rendererInvoke<LX.Music.MusicInfo_tx, void>(
    WIN_MAIN_RENDERER_EVENT_NAME.qq_music_dislike_music,
    toCloneable(musicInfo),
  )
}

export const getKugouMusicAccountStatus = async() => {
  return rendererInvoke<LX.KuGouMusic.AccountStatus>(WIN_MAIN_RENDERER_EVENT_NAME.kugou_music_get_account_status)
}

export const createKugouMusicLoginQr = async(requestId: string) => {
  return rendererInvoke<string, LX.KuGouMusic.LoginQr>(WIN_MAIN_RENDERER_EVENT_NAME.kugou_music_login_qr_create, requestId)
}

export const checkKugouMusicLoginQr = async(requestId: string) => {
  return rendererInvoke<string, LX.KuGouMusic.LoginQrCheck>(WIN_MAIN_RENDERER_EVENT_NAME.kugou_music_login_qr_check, requestId)
}

export const cancelKugouMusicLoginQr = async(requestId: string): Promise<void> => {
  // eslint-disable-next-line @typescript-eslint/no-invalid-void-type
  await rendererInvoke<string, void>(WIN_MAIN_RENDERER_EVENT_NAME.kugou_music_login_qr_cancel, requestId)
}

export const logoutKugouMusic = async() => {
  await rendererInvoke(WIN_MAIN_RENDERER_EVENT_NAME.kugou_music_logout)
}

export const getKugouPublicRecommendation = async() => {
  return rendererInvoke<LX.KuGouMusic.PublicRecommendation>(WIN_MAIN_RENDERER_EVENT_NAME.kugou_music_get_public_recommendation)
}

export const getKugouDailyRecommendSongs = async() => {
  return rendererInvoke<LX.Music.MusicInfo_kg[]>(WIN_MAIN_RENDERER_EVENT_NAME.kugou_music_get_daily_recommend_songs)
}

export const getKugouStyleRecommendation = async() => {
  return rendererInvoke<LX.Music.MusicInfo_kg[]>(WIN_MAIN_RENDERER_EVENT_NAME.kugou_music_get_style_recommendation)
}

export const getKugouPrivateFmSongs = async() => {
  return rendererInvoke<LX.Music.MusicInfo_kg[]>(WIN_MAIN_RENDERER_EVENT_NAME.kugou_music_get_private_fm)
}

export const getKugouRankRecommendation = async() => {
  return rendererInvoke<LX.KuGouMusic.RankRecommendation>(WIN_MAIN_RENDERER_EVENT_NAME.kugou_music_get_rank_recommendation)
}

export const getKugouMusicPlaylistDetail = async(id: string, page = 1) => {
  return rendererInvoke<LX.KuGouMusic.PlaylistDetailParams, LX.KuGouMusic.PlaylistDetailInfo>(
    WIN_MAIN_RENDERER_EVENT_NAME.kugou_music_get_playlist_detail,
    { id, page },
  )
}

export const getKugouUserPlaylists = async(kinds?: readonly LX.PlatformPlaylistKind[]) => {
  return rendererInvoke<readonly LX.PlatformPlaylistKind[] | undefined, LX.PlatformPlaylistSummary[]>(WIN_MAIN_RENDERER_EVENT_NAME.kugou_music_get_user_playlist_summaries, kinds)
}

export const getNeteaseAccountStatus = async() => {
  return rendererInvoke<LX.Netease.AccountStatus>(WIN_MAIN_RENDERER_EVENT_NAME.netease_get_account_status)
}

export const createNeteaseLoginQr = async() => {
  return rendererInvoke<LX.Netease.LoginQr>(WIN_MAIN_RENDERER_EVENT_NAME.netease_login_qr_create)
}

export const checkNeteaseLoginQr = async(key: string) => {
  return rendererInvoke<string, LX.Netease.LoginQrCheck>(WIN_MAIN_RENDERER_EVENT_NAME.netease_login_qr_check, key)
}

export const logoutNetease = async() => {
  await rendererInvoke(WIN_MAIN_RENDERER_EVENT_NAME.netease_logout)
}

export const getNeteaseRecommendSongs = async() => {
  return rendererInvoke<LX.Netease.PlaylistDetailInfo['list']>(WIN_MAIN_RENDERER_EVENT_NAME.netease_get_recommend_songs)
}

export const getNeteasePrivateFm = async(params: LX.Netease.PrivateFmParams = {}) => {
  return rendererInvoke<LX.Netease.PrivateFmParams, LX.Music.MusicInfoOnline[]>(
    WIN_MAIN_RENDERER_EVENT_NAME.netease_get_private_fm,
    params,
  )
}

export const getNeteaseRecommendPlaylists = async(limit: number, removePrivateRecommend = false) => {
  return rendererInvoke<{ limit: number, removePrivateRecommend: boolean }, LX.Netease.Playlist[]>(
    WIN_MAIN_RENDERER_EVENT_NAME.netease_get_recommend_playlists,
    { limit, removePrivateRecommend },
  )
}

export const getNeteaseHomeRecommendation = async(params: LX.Netease.HomeRecommendationParams = {}) => {
  return rendererInvoke<LX.Netease.HomeRecommendationParams, LX.Netease.HomeRecommendation>(
    WIN_MAIN_RENDERER_EVENT_NAME.netease_get_home_recommendation,
    params,
  )
}

export const getNeteaseDailySongCategories = async() => {
  return rendererInvoke<undefined, LX.Netease.DailySongCategory[]>(
    WIN_MAIN_RENDERER_EVENT_NAME.netease_get_daily_song_categories,
    undefined,
  )
}

export const getQQMusicUserPlaylists = async(kinds?: readonly LX.PlatformPlaylistKind[]) => {
  return rendererInvoke<readonly LX.PlatformPlaylistKind[] | undefined, LX.PlatformPlaylistSummary[]>(WIN_MAIN_RENDERER_EVENT_NAME.qq_music_get_user_playlist_summaries, kinds)
}

export const getNeteaseUserPlaylists = async(kinds?: readonly LX.PlatformPlaylistKind[]) => {
  return rendererInvoke<readonly LX.PlatformPlaylistKind[] | undefined, LX.PlatformPlaylistSummary[]>(WIN_MAIN_RENDERER_EVENT_NAME.netease_get_user_playlist_summaries, kinds)
}

export const getNeteasePlaylistDetail = async(id: string, page = 1) => {
  return rendererInvoke<LX.Netease.PlaylistDetailParams, LX.Netease.PlaylistDetailInfo>(
    WIN_MAIN_RENDERER_EVENT_NAME.netease_get_playlist_detail,
    { id, page },
  )
}

export const trashNeteasePrivateFmMusic = async(musicInfo: LX.Music.MusicInfo, time = 25) => {
  await rendererInvoke<LX.Netease.PrivateFmTrashParams>(WIN_MAIN_RENDERER_EVENT_NAME.netease_trash_private_fm_music, {
    musicInfo: toCloneable(musicInfo),
    time,
  })
}

/**
 * 退出应用
 */
export const quitApp = () => {
  rendererSend(WIN_MAIN_RENDERER_EVENT_NAME.quit)
}

/**
 * 关闭窗口
 */
export const closeWindow = () => {
  rendererSend(WIN_MAIN_RENDERER_EVENT_NAME.close)
}

/**
 * 最小化窗口
 */
export const minWindow = () => {
  rendererSend(WIN_MAIN_RENDERER_EVENT_NAME.min)
}

/**
 * 最大化窗口
 */
export const maxWindow = () => {
  rendererSend(WIN_MAIN_RENDERER_EVENT_NAME.max)
}

/**
 * 最小化、最大化窗口切换
 */
export const minMaxWindowToggle = () => {
  rendererSend(WIN_MAIN_RENDERER_EVENT_NAME.min_toggle)
}
/**
 * 显示、隐藏窗口切换
 */
export const showHideWindowToggle = () => {
  rendererSend(WIN_MAIN_RENDERER_EVENT_NAME.hide_toggle)
}
/**
 * 聚焦窗口
 */
export const focusWindow = () => {
  rendererSend(WIN_MAIN_RENDERER_EVENT_NAME.focus)
}
/**
 * 是否启用电源锁
 */
export const setPowerSaveBlocker = (enabled: boolean) => {
  rendererSend<boolean>(WIN_MAIN_RENDERER_EVENT_NAME.set_power_save_blocker, enabled)
}

/**
 * 窗口获取焦点事件
 * @param listener
 * @returns
 */
export const onFocus = (listener: LX.IpcRendererEventListener): RemoveListener => {
  rendererOn(WIN_MAIN_RENDERER_EVENT_NAME.focus, listener)
  return () => {
    rendererOff(WIN_MAIN_RENDERER_EVENT_NAME.focus, listener)
  }
}

/**
 * 快捷键触发事件
 * @param listener
 * @returns
 */
export const onKeyDown = (listener: LX.IpcRendererEventListenerParams<LX.HotKeyEvent>): RemoveListener => {
  rendererOn(WIN_MAIN_RENDERER_EVENT_NAME.key_down, listener)
  return () => {
    rendererOff(WIN_MAIN_RENDERER_EVENT_NAME.key_down, listener)
  }
}

/**
 * 快捷键设置更新事件
 * @param listener
 * @returns
 */
export const onUpdateHotkey = (listener: LX.IpcRendererEventListenerParams<LX.HotKeyConfigAll>): RemoveListener => {
  rendererOn(WIN_MAIN_RENDERER_EVENT_NAME.set_hot_key_config, listener)
  return () => {
    rendererOff(WIN_MAIN_RENDERER_EVENT_NAME.set_hot_key_config, listener)
  }
}

/**
 * 设置全屏
 * @param isFullscreen 是否全屏
 * @returns
 */
export const setFullScreen = async(isFullscreen: boolean): Promise<boolean> => {
  return rendererInvoke<boolean, boolean>(WIN_MAIN_RENDERER_EVENT_NAME.fullscreen, isFullscreen)
}

/**
 * 打开开发者工具
 * @returns
 */
export const openDevTools = () => {
  rendererSend(WIN_MAIN_RENDERER_EVENT_NAME.open_dev_tools)
}

/**
 * 接收同步事件
 * @param listener
 * @returns
 */
export const onSyncAction = (listener: LX.IpcRendererEventListenerParams<LX.Sync.SyncMainWindowActions>): RemoveListener => {
  rendererOn(WIN_MAIN_RENDERER_EVENT_NAME.sync_action, listener)
  return () => {
    rendererOff(WIN_MAIN_RENDERER_EVENT_NAME.sync_action, listener)
  }
}

export const onPartyAction = (listener: LX.IpcRendererEventListenerParams<LX.Party.MainWindowActions>): RemoveListener => {
  rendererOn(WIN_MAIN_RENDERER_EVENT_NAME.party_action, listener)
  return () => {
    rendererOff(WIN_MAIN_RENDERER_EVENT_NAME.party_action, listener)
  }
}

/**
 * 发送同步事件
 * @param action
 * @returns
 */
export const sendSyncAction = async(action: LX.Sync.SyncServiceActions) => {
  return rendererInvoke<LX.Sync.SyncServiceActions>(WIN_MAIN_RENDERER_EVENT_NAME.sync_action, action)
}

export const sendPartyAction = async<T = LX.Party.StatePayload>(action: LX.Party.ServiceActions) => {
  return rendererInvoke<LX.Party.ServiceActions, T>(WIN_MAIN_RENDERER_EVENT_NAME.party_action, action)
}

/**
 * 获取同步服务端连接设备历史列表
 * @returns
 */
export const getSyncServerDevices = () => {
  return rendererInvoke<LX.Sync.ServerDevices>(WIN_MAIN_RENDERER_EVENT_NAME.sync_get_server_devices)
}

/**
 * 移除同步服务端连接设备
 * @returns
 */
export const removeSyncServerDevice = (clientId: string) => {
  return rendererInvoke<string>(WIN_MAIN_RENDERER_EVENT_NAME.sync_remove_server_device, clientId)
}


// export const refreshSyncCode = async(): Promise<string> => {
//   return rendererInvoke(WIN_MAIN_RENDERER_EVENT_NAME.sync_generate_code)
// }

// export const onSyncStatus = (listener: LX.IpcRendererEventListenerParams<LX.Sync.Status>): RemoveListener => {
//   rendererOn(WIN_MAIN_RENDERER_EVENT_NAME.sync_status, listener)

//   return () => {
//     rendererOff(WIN_MAIN_RENDERER_EVENT_NAME.sync_status, listener)
//   }
// }

/**
 * 桌面歌词进程创建事件
 * @param listener
 * @returns
 */
export const onNewDesktopLyricProcess = (listener: LX.IpcRendererEventListener): RemoveListener => {
  rendererOn(WIN_MAIN_RENDERER_EVENT_NAME.process_new_desktop_lyric_client, listener)
  return () => {
    rendererOff(WIN_MAIN_RENDERER_EVENT_NAME.process_new_desktop_lyric_client, listener)
  }
}


export const downloadTasksGet = async(mfId?: string) => {
  return rendererInvoke<string | undefined, LX.Download.ListItem[]>(WIN_MAIN_RENDERER_EVENT_NAME.download_list_get, mfId)
}
export const downloadTasksCreate = async(list: LX.Download.ListItem[], addMusicLocationType: LX.AddMusicLocationType) => {
  return rendererInvoke<LX.Download.saveDownloadMusicInfo>(WIN_MAIN_RENDERER_EVENT_NAME.download_list_add, {
    list,
    addMusicLocationType,
  })
}
export const downloadTasksUpdate = async(list: LX.Download.ListItem[]) => {
  return rendererInvoke<LX.Download.ListItem[]>(WIN_MAIN_RENDERER_EVENT_NAME.download_list_update, list)
}
export const downloadTasksRemove = async(ids: string[]) => {
  return rendererInvoke<string[]>(WIN_MAIN_RENDERER_EVENT_NAME.download_list_remove, ids)
}
export const downloadListClear = async() => {
  return rendererInvoke(WIN_MAIN_RENDERER_EVENT_NAME.download_list_clear)
}
