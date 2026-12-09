<template lang="pug">
dt#play {{ $t('setting__play') }}

SettingGroup(:title="$t('setting__play_behavior')" title-id="play_behavior")
  SettingRow(:label="$t('setting__play_startup_auto_play')" label-for="setting_player_startup_auto_play")
    template(#control)
      SettingSwitch(id="setting_player_startup_auto_play" :model-value="appSetting['player.startupAutoPlay']" @update:model-value="updateSetting({'player.startupAutoPlay': $event})")
  SettingRow(:label="$t('setting__play_save_play_time')" label-for="setting_player_save_play_time")
    template(#control)
      SettingSwitch(id="setting_player_save_play_time" :model-value="appSetting['player.isSavePlayTime']" @update:model-value="updateSetting({'player.isSavePlayTime': $event})")
  SettingRow(:label="$t('setting__play_auto_clean_played_list')" :description="$t('setting__play_auto_clean_played_list_tip')" label-for="setting_player_auto_clean_played_list")
    template(#control)
      SettingSwitch(id="setting_player_auto_clean_played_list" :model-value="appSetting['player.isAutoCleanPlayedList']" @update:model-value="updateSetting({'player.isAutoCleanPlayedList': $event})")
  SettingRow(:label="$t('setting__play_auto_skip_on_error')" label-for="setting_player_auto_skip_on_error")
    template(#control)
      SettingSwitch(id="setting_player_auto_skip_on_error" :model-value="appSetting['player.autoSkipOnError']" @update:model-value="updateSetting({'player.autoSkipOnError': $event})")
  SettingRow(:label="$t('setting__play_preload_next')" :description="$t('setting__play_preload_next_tip')" label-for="setting_player_preload_next")
    template(#control)
      SettingSwitch(id="setting_player_preload_next" :model-value="appSetting['player.preloadNext']" @update:model-value="updateSetting({'player.preloadNext': $event})")
  SettingRow(:label="$t('setting__play_timeout')" :description="timeLabel || undefined")
    template(#control)
      base-btn(min @click="isShowPlayTimeoutModal = true") {{ $t('setting__play_timeout_open') }}

SettingGroup
  SettingRow(:label="$t('setting__play_playQuality')" label-id="basic_play_quality")
    template(#control)
      SettingSegmented(
        name="setting_play_quality" aria-labelledby="basic_play_quality" :options="playQualityOptions"
        :model-value="appSetting['player.playQuality']" @update:model-value="updateSetting({'player.playQuality': $event})")

SettingGroup(:title="$t('setting__play_audio_cache')" title-id="play_audio_cache")
  SettingRow(:label="$t('setting__play_audio_cache_enable')" :description="$t('setting__play_audio_cache_enable_tip')" label-for="setting_player_audio_cache_enable")
    template(#control)
      SettingSwitch(id="setting_player_audio_cache_enable" :model-value="appSetting['player.audioCache.enable']" @update:model-value="updateSetting({'player.audioCache.enable': $event})")
  SettingRow(indent :disabled="!appSetting['player.audioCache.enable']" :label="$t('setting__play_audio_cache_only_my_lists')" :description="$t('setting__play_audio_cache_only_my_lists_tip')" label-for="setting_player_audio_cache_only_my_lists")
    template(#control)
      SettingSwitch(id="setting_player_audio_cache_only_my_lists" :disabled="!appSetting['player.audioCache.enable']" :model-value="appSetting['player.audioCache.onlyMyLists']" @update:model-value="updateSetting({'player.audioCache.onlyMyLists': $event})")
  SettingRow(:label="$t('setting__play_audio_cache_dir_label')")
    template(#control)
      base-btn(min @click="handleChangeAudioCacheDir") {{ $t('setting__play_audio_cache_dir_change_btn') }}
      base-btn(v-if="appSetting['player.audioCache.dir']" min @click="handleResetAudioCacheDir") {{ $t('setting__play_audio_cache_dir_reset_btn') }}
    span.setting-path.hover(:title="audioCacheDirDisplay" :aria-label="$t('setting__play_audio_cache_dir_open_label')" @click="handleOpenAudioCacheDir") {{ audioCacheDirDisplay }}
  SettingRow(:label="$t('setting__play_audio_cache_max_size')" label-id="play_audio_cache_max_size")
    template(#control)
      SettingSelect(
        id="setting_play_audio_cache_max_size" aria-labelledby="play_audio_cache_max_size" :options="audioCacheSizeOptions"
        :model-value="appSetting['player.audioCache.maxSizeMb']" @update:model-value="updateSetting({'player.audioCache.maxSizeMb': $event})")
  SettingRow(:label="$t('setting__play_audio_cache_auto_archive')" :description="$t('setting__play_audio_cache_auto_archive_tip')" label-for="setting_player_audio_cache_auto_archive")
    template(#control)
      SettingSwitch(id="setting_player_audio_cache_auto_archive" :model-value="appSetting['player.audioCache.autoArchiveDownload']" @update:model-value="updateSetting({'player.audioCache.autoArchiveDownload': $event})")

SettingGroup(:title="$t('setting__play_mediaDevice')" title-id="play_mediaDevice")
  SettingRow(:label="$t('setting__play_mediaDevice_title')" label-id="play_mediaDevice_select")
    template(#control)
      SettingSelect(
        id="setting_play_mediaDevice" v-model="mediaDeviceId" aria-labelledby="play_mediaDevice_select"
        :options="mediaDeviceOptions" @change="handleMediaDeviceIdChnage")
  SettingRow(:label="$t('setting__play_max_output_channel_count')" label-for="setting_player_isMaxOutputChannelCount")
    template(#control)
      SettingSwitch(id="setting_player_isMaxOutputChannelCount" :model-value="isMaxOutputChannelCount" @update:model-value="handleUpdateMaxOutputChannelCount")
  SettingRow(:label="$t('setting__play_mediaDevice_remove_stop_play')" label-for="setting_player_isMediaDeviceRemovedStopPlay")
    template(#control)
      SettingSwitch(id="setting_player_isMediaDeviceRemovedStopPlay" :model-value="appSetting['player.isMediaDeviceRemovedStopPlay']" @update:model-value="updateSetting({'player.isMediaDeviceRemovedStopPlay': $event})")

play-timeout-modal(v-model="isShowPlayTimeoutModal")
</template>

<script>
import { computed, ref, onBeforeUnmount, watch } from '@common/utils/vueTools'
import { hasInitedAdvancedAudioFeatures, setMediaDeviceId } from '@renderer/plugins/player'
import { dialog } from '@renderer/plugins/Dialog'
import { useI18n } from '@renderer/plugins/i18n'
import { appSetting, saveMediaDeviceId, updateSetting } from '@renderer/store/setting'
import { useTimeout } from '@renderer/core/player/timeoutStop'
import { TRY_QUALITYS_LIST } from '@renderer/core/music/utils'
import { getAudioCacheStats, openDirInExplorer, showSelectDialog } from '@renderer/utils/ipc'
import PlayTimeoutModal from './PlayTimeoutModal.vue'
import SettingGroup from './common/SettingGroup.vue'
import SettingRow from './common/SettingRow.vue'
import SettingSwitch from './common/SettingSwitch.vue'
import SettingSegmented from './common/SettingSegmented.vue'
import SettingSelect from './common/SettingSelect.vue'


export default {
  name: 'SettingPlay',
  components: {
    PlayTimeoutModal,
    SettingGroup,
    SettingRow,
    SettingSwitch,
    SettingSegmented,
    SettingSelect,
  },
  setup() {
    const t = useI18n()
    const playQualityList = [...TRY_QUALITYS_LIST, '128k'].reverse()
    const audioCacheSizeList = [
      { value: 1024, label: '1 GB' },
      { value: 2048, label: '2 GB' },
      { value: 5120, label: '5 GB' },
      { value: 10240, label: '10 GB' },
      { value: 20480, label: '20 GB' },
      { value: 51200, label: '50 GB' },
    ]
    const playQualityOptions = playQualityList.map(item => ({ value: item, label: item, id: `setting_play_quality_${item}` }))
    const toAudioCacheSizeOption = item => ({ value: item.value, label: item.label, id: `setting_play_audio_cache_size_${item.value}` })
    // A saved size that is no longer offered (such as the old 512 MB) keeps its own entry, so the
    // select shows the size the cache really prunes at instead of silently showing another one.
    const audioCacheSizeOptions = computed(() => {
      const current = appSetting['player.audioCache.maxSizeMb']
      const list = [...audioCacheSizeList]
      if (Number.isFinite(current) && current > 0 && !list.some(item => item.value == current)) {
        list.push({ value: current, label: current % 1024 == 0 ? `${current / 1024} GB` : `${current} MB` })
        list.sort((a, b) => a.value - b.value)
      }
      return list.map(toAudioCacheSizeOption)
    })
    const defaultAudioCacheDir = ref('')
    const refreshAudioCacheDir = () => {
      void getAudioCacheStats().then(stats => {
        defaultAudioCacheDir.value = stats?.defaultCacheDir ?? stats?.cacheDir ?? ''
      }).catch(() => {})
    }
    refreshAudioCacheDir()
    const audioCacheDirDisplay = computed(() => appSetting['player.audioCache.dir'] || defaultAudioCacheDir.value)
    const handleOpenAudioCacheDir = () => {
      if (audioCacheDirDisplay.value) void openDirInExplorer(audioCacheDirDisplay.value)
    }
    const handleChangeAudioCacheDir = () => {
      void showSelectDialog({
        title: t('setting__play_audio_cache_select_dir'),
        defaultPath: audioCacheDirDisplay.value || undefined,
        properties: ['openDirectory', 'createDirectory'],
      }).then(result => {
        if (result.canceled || !result.filePaths[0]) return
        updateSetting({ 'player.audioCache.dir': result.filePaths[0] })
      })
    }
    const handleResetAudioCacheDir = () => {
      updateSetting({ 'player.audioCache.dir': '' })
    }

    const mediaDevices = ref([])
    const getMediaDevice = async() => {
      const devices = await navigator.mediaDevices.enumerateDevices()
      let audioDevices = devices.filter(device => device.kind === 'audiooutput')
      mediaDevices.value = audioDevices
      // console.log(this.mediaDevices)
    }
    void getMediaDevice()

    navigator.mediaDevices.addEventListener('devicechange', getMediaDevice)
    onBeforeUnmount(() => {
      navigator.mediaDevices.removeEventListener('devicechange', getMediaDevice)
    })

    const mediaDeviceOptions = computed(() => mediaDevices.value.map(device => ({ value: device.deviceId, label: device.label })))

    const mediaDeviceId = ref(appSetting['player.mediaDeviceId'])
    const handleMediaDeviceIdChnage = async() => {
      if (hasInitedAdvancedAudioFeatures()) {
        await dialog({
          message: t('setting__play_media_device_error_tip'),
          confirmButtonText: t('alert_button_text'),
        })
        mediaDeviceId.value = appSetting['player.mediaDeviceId']
      } else if (appSetting['player.audioVisualization']) {
        const confirm = await dialog.confirm({
          message: t('setting__play_media_device_tip'),
          cancelButtonText: t('cancel_button_text'),
          confirmButtonText: t('confirm_button_text'),
        })
        if (confirm) {
          updateSetting({
            'player.audioVisualization': false,
            'player.mediaDeviceId': mediaDeviceId.value,
          })
        } else {
          mediaDeviceId.value = appSetting['player.mediaDeviceId']
        }
      } else {
        appSetting['player.mediaDeviceId'] = mediaDeviceId.value
      }
    }
    watch(() => appSetting['player.mediaDeviceId'], val => {
      mediaDeviceId.value = val
    })

    const isShowPlayTimeoutModal = ref(false)
    const { timeLabel } = useTimeout()

    const isMaxOutputChannelCount = ref(appSetting['player.isMaxOutputChannelCount'])
    const handleUpdateMaxOutputChannelCount = async(enabled) => {
      isMaxOutputChannelCount.value = enabled
      if (appSetting['player.mediaDeviceId'] != 'default') {
        const confirm = await dialog.confirm({
          message: t('setting__play_advanced_audio_features_tip'),
          cancelButtonText: t('cancel_button_text'),
          confirmButtonText: t('confirm_button_text'),
        })
        if (!confirm) {
          isMaxOutputChannelCount.value = false
          return
        }
        await setMediaDeviceId('default').catch(_ => _)
        saveMediaDeviceId('default')
      }
      updateSetting({ 'player.isMaxOutputChannelCount': enabled })
    }


    return {
      appSetting,
      updateSetting,
      mediaDevices,
      mediaDeviceId,
      handleMediaDeviceIdChnage,
      isShowPlayTimeoutModal,
      timeLabel,
      isMaxOutputChannelCount,
      handleUpdateMaxOutputChannelCount,
      playQualityOptions,
      audioCacheSizeOptions,
      mediaDeviceOptions,
      audioCacheDirDisplay,
      handleOpenAudioCacheDir,
      handleChangeAudioCacheDir,
      handleResetAudioCacheDir,
    }
  },
}
</script>
