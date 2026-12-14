// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import type { MusicInfoWy } from '../types'
import type { NeteaseFormat } from './format'
import { normalizeNeteaseSongs } from './song'
import { asObject, asObjectArray } from './value'

export const parseNeteasePrivateFm = (body: unknown, format: NeteaseFormat): MusicInfoWy[] => {
  const result = asObject(body)
  return normalizeNeteaseSongs(asObjectArray(result.data ?? result.songs), asObjectArray(result.privileges), format)
}

export const NETEASE_PRIVATE_FM_SCENE_MODES: readonly string[] = ['EXERCISE', 'FOCUS', 'NIGHT_EMO']

export const toNeteasePrivateFmSubModeRequest = (mode: string): { mode: string, subMode?: string } => {
  return NETEASE_PRIVATE_FM_SCENE_MODES.includes(mode) ? { mode: 'SCENE_RCMD', subMode: mode } : { mode }
}
