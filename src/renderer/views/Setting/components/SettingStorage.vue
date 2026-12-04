<template lang="pug">
dt#storage {{ $t('setting__storage') }}
SettingGroup(:title="$t('setting__other_resource_cache')" title-id="other_resource_cache")
  SettingRow(:label="$t('setting__other_resource_cache_label')" :description="$t('setting__other_resource_cache_tip')")
    template(#control)
      span.auto-hidden {{ cacheSize }}
      base-btn.btn(min :disabled="isDisabledResourceCacheClear" @click="clearResourceCache") {{ $t('setting__other_resource_cache_clear_btn') }}
SettingGroup(:title="$t('setting__other_other_cache')" title-id="other_other_source")
  SettingRow(:label="$t('setting__other_other_source_label')")
    template(#control)
      span.auto-hidden {{ otherSourceCount }}
      base-btn.btn(min :disabled="isDisabledOtherSourceCacheClear" @click="handleClearOtherSourceCache") {{ $t('setting__other_other_source_clear_btn') }}
  SettingRow(:label="$t('setting__other_music_url_label')")
    template(#control)
      span.auto-hidden {{ musicUrlCount }}
      base-btn.btn(min :disabled="isDisabledMusicUrlCacheClear" @click="handleClearMusicUrlCache") {{ $t('setting__other_music_url_clear_btn') }}
  SettingRow(:label="$t('setting__other_lyric_raw_label')")
    template(#control)
      span.auto-hidden {{ lyricRawCount }}
      base-btn.btn(min :disabled="isDisabledLyricRawCacheClear" @click="handleClearLyricRawCache") {{ $t('setting__other_lyric_raw_clear_btn') }}
SettingGroup(:title="$t('setting__other_audio_cache')" title-id="other_audio_cache")
  SettingRow(v-if="audioCacheDir" :label="$t('setting__play_audio_cache_dir_label')")
    span.setting-path.hover(:title="audioCacheDir" :aria-label="$t('setting__play_audio_cache_dir_open_label')" @click="openDirInExplorer(audioCacheDir)") {{ audioCacheDir }}
  SettingRow(:label="$t('setting__other_audio_cache_size_label')" :description="$t('setting__other_audio_cache_tip')")
    template(#control)
      span.auto-hidden {{ audioCacheSize }}
  SettingRow(:label="$t('setting__other_audio_cache_count_label')")
    template(#control)
      span.auto-hidden {{ audioCacheCompleteCount }} / {{ audioCachePartialCount }}
      base-btn.btn(min :disabled="isDisabledAudioCacheClear" @click="handleClearAudioCache") {{ $t('setting__other_audio_cache_clear_btn') }}
</template>

<script>
import { ref } from '@common/utils/vueTools'
import {
  clearCache, getCacheSize,
  getOtherSourceCount, clearOtherSource,
  getMusicUrlCount, clearMusicUrl,
  getLyricRawCount, clearLyricRaw,
  getAudioCacheStats, clearAudioCache,
  openDirInExplorer,
} from '@renderer/utils/ipc'
import { sizeFormate } from '@common/utils/common'
import { dialog } from '@renderer/plugins/Dialog'
import { useI18n } from '@renderer/plugins/i18n'
import SettingGroup from './common/SettingGroup.vue'
import SettingRow from './common/SettingRow.vue'

export default {
  name: 'SettingStorage',
  components: {
    SettingGroup,
    SettingRow,
  },
  setup() {
    const t = useI18n()

    const cacheSize = ref('0 B')
    const isDisabledResourceCacheClear = ref(false)
    // const isDisabledListCacheClear = ref(false)
    const refreshCacheSize = () => {
      void getCacheSize().then(size => {
        cacheSize.value = sizeFormate(size)
      })
    }
    const clearResourceCache = async() => {
      if (!await dialog.confirm({
        message: t('setting__other_resource_cache_tip_confirm'),
        cancelButtonText: t('cancel_button_text'),
        confirmButtonText: t('setting__other_resource_cache_confirm'),
      })) return
      isDisabledResourceCacheClear.value = true
      void clearCache().then(() => {
        refreshCacheSize()
        isDisabledResourceCacheClear.value = false
      })
    }
    refreshCacheSize()

    const otherSourceCount = ref(0)
    const isDisabledOtherSourceCacheClear = ref(false)
    const refreshOtherSourceCount = () => {
      void getOtherSourceCount().then(count => {
        otherSourceCount.value = count
      })
    }
    const handleClearOtherSourceCache = async() => {
      isDisabledOtherSourceCacheClear.value = true
      void clearOtherSource().then(() => {
        refreshOtherSourceCount()
        isDisabledOtherSourceCacheClear.value = false
      })
    }
    refreshOtherSourceCount()


    const musicUrlCount = ref(0)
    const isDisabledMusicUrlCacheClear = ref(false)
    const refreshMusicUrlCount = () => {
      void getMusicUrlCount().then(count => {
        musicUrlCount.value = count
      })
    }
    const handleClearMusicUrlCache = async() => {
      isDisabledMusicUrlCacheClear.value = true
      void clearMusicUrl().then(() => {
        refreshMusicUrlCount()
        isDisabledMusicUrlCacheClear.value = false
      })
    }
    refreshMusicUrlCount()

    const lyricRawCount = ref(0)
    const isDisabledLyricRawCacheClear = ref(false)
    const refreshLyricRawCount = () => {
      void getLyricRawCount().then(count => {
        lyricRawCount.value = count
      })
    }
    const handleClearLyricRawCache = async() => {
      isDisabledLyricRawCacheClear.value = true
      void clearLyricRaw().then(() => {
        refreshLyricRawCount()
        isDisabledLyricRawCacheClear.value = false
      })
    }
    refreshLyricRawCount()


    const audioCacheDir = ref('')
    const audioCacheSize = ref('0 B')
    const audioCacheCompleteCount = ref(0)
    const audioCachePartialCount = ref(0)
    const isDisabledAudioCacheClear = ref(false)
    const refreshAudioCacheStats = () => {
      void getAudioCacheStats().then(stats => {
        audioCacheDir.value = stats?.cacheDir ?? ''
        audioCacheSize.value = sizeFormate(stats?.storedBytes ?? 0)
        audioCacheCompleteCount.value = stats?.completeCount ?? 0
        audioCachePartialCount.value = stats?.partialCount ?? 0
      })
    }
    const handleClearAudioCache = async() => {
      if (!await dialog.confirm({
        message: t('setting__other_audio_cache_clear_tip_confirm'),
        cancelButtonText: t('cancel_button_text'),
        confirmButtonText: t('setting__other_resource_cache_confirm'),
      })) return
      isDisabledAudioCacheClear.value = true
      void clearAudioCache().then(() => {
        refreshAudioCacheStats()
        isDisabledAudioCacheClear.value = false
      })
    }
    refreshAudioCacheStats()

    return {
      cacheSize,
      isDisabledResourceCacheClear,
      clearResourceCache,

      otherSourceCount,
      isDisabledOtherSourceCacheClear,
      handleClearOtherSourceCache,

      musicUrlCount,
      isDisabledMusicUrlCacheClear,
      handleClearMusicUrlCache,

      lyricRawCount,
      isDisabledLyricRawCacheClear,
      handleClearLyricRawCache,

      audioCacheDir,
      audioCacheSize,
      audioCacheCompleteCount,
      audioCachePartialCount,
      isDisabledAudioCacheClear,
      handleClearAudioCache,
      openDirInExplorer,
    }
  },
}
</script>
