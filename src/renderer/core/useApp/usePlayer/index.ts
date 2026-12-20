import { onBeforeUnmount, watch } from '@common/utils/vueTools'
import {
  configureTransitions,
  createAudio,
  playerResourceController,
} from '@renderer/plugins/player'
import { createTransitions } from '@renderer/plugins/player/transitions'
import { appSetting } from '@renderer/store/setting'
import { currentPlaybackQuality } from '@renderer/store/player/state'
import { createPlaybackQualitySetter } from '@renderer/core/music/playback/inspectHeader'
import {
  disposePlaybackActionController,
  initializePlaybackActionController,
} from '@renderer/core/player'
import useMediaDevice from './useMediaDevice'
import usePlayerEvent from './usePlayerEvent'
import usePlayer from './usePlayer'
import usePlayStatus from './usePlayStatus'

export default () => {
  createAudio()
  const setPlaybackQuality = createPlaybackQualitySetter(playerResourceController, value => { currentPlaybackQuality.value = value })
  initializePlaybackActionController(setPlaybackQuality)
  watch(() => [appSetting['player.fadeEnabled'], appSetting['player.fadeDuration'], appSetting['player.skipSilentTail']], () => {
    configureTransitions(createTransitions, appSetting['player.fadeEnabled'] ? appSetting['player.fadeDuration'] : 0, appSetting['player.skipSilentTail'])
  }, { immediate: true })

  usePlayerEvent(setPlaybackQuality)
  useMediaDevice() // 初始化音频驱动输出设置
  usePlayer()
  const initPlayStatus = usePlayStatus()

  onBeforeUnmount(() => {
    disposePlaybackActionController()
    configureTransitions(createTransitions, 0, false)
  })

  return () => {
    void initPlayStatus()
  }
}

