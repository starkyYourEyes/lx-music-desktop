<template lang="pug">
dt#lyric {{ $t('setting__lyric') }}
SettingGroup(:title="$t('setting__lyric_content')" title-id="lyric_content")
  SettingRow(:label="$t('setting__play_lyric_transition')" label-for="setting_player_lyric_transition")
    template(#control)
      SettingSwitch(id="setting_player_lyric_transition" :model-value="appSetting['player.isShowLyricTranslation']" @update:model-value="updateSetting({'player.isShowLyricTranslation': $event})")
  SettingRow(:label="$t('setting__play_lyric_roma')" label-for="setting_player_lyric_roma")
    template(#control)
      SettingSwitch(id="setting_player_lyric_roma" :model-value="appSetting['player.isShowLyricRoma']" @update:model-value="updateSetting({'player.isShowLyricRoma': $event})")
  SettingRow(:label="$t('setting__player_swap_lyric_trans_roma')" label-for="setting_player_awap_lyric_trans_roma")
    template(#control)
      SettingSwitch(id="setting_player_awap_lyric_trans_roma" :model-value="appSetting['player.isSwapLyricTranslationAndRoma']" @update:model-value="updateSetting({'player.isSwapLyricTranslationAndRoma': $event})")
  SettingRow(:label="$t('setting__play_lyric_s2t')" label-for="setting_player_lyric_s2t")
    template(#control)
      SettingSwitch(id="setting_player_lyric_s2t" :model-value="appSetting['player.isS2t']" @update:model-value="updateSetting({'player.isS2t': $event})")
  SettingRow(:label="$t('setting__play_lyric_lxlrc')" :description="$t('setting__play_lyric_lxlrc_tip')" label-for="setting_player_lyric_play_lxlrc")
    template(#control)
      SettingSwitch(id="setting_player_lyric_play_lxlrc" :model-value="appSetting['player.isPlayLxlrc']" @update:model-value="updateSetting({'player.isPlayLxlrc': $event})")

SettingGroup(:title="$t('setting__other_lyric_edited_cache')" title-id="other_lyric_edited")
  SettingRow(:label="$t('setting__other_lyric_edited_label')")
    template(#control)
      span.auto-hidden {{ lyricEditedCount }}
      base-btn(min :disabled="isDisabledLyricEditedCacheClear" @click="handleClearLyricEditedCache") {{ $t('setting__other_lyric_edited_clear_btn') }}

SettingPlayDetail
SettingDesktopLyric
</template>

<script>
import { ref } from '@common/utils/vueTools'
import { getLyricEditedCount, clearLyricEdited } from '@renderer/utils/ipc'
import { dialog } from '@renderer/plugins/Dialog'
import { useI18n } from '@renderer/plugins/i18n'
import { appSetting, updateSetting } from '@renderer/store/setting'
import SettingGroup from './common/SettingGroup.vue'
import SettingRow from './common/SettingRow.vue'
import SettingSwitch from './common/SettingSwitch.vue'
import SettingPlayDetail from './SettingPlayDetail.vue'
import SettingDesktopLyric from './SettingDesktopLyric.vue'

export default {
  name: 'SettingLyric',
  components: {
    SettingGroup,
    SettingRow,
    SettingSwitch,
    SettingPlayDetail,
    SettingDesktopLyric,
  },
  setup() {
    const t = useI18n()

    const lyricEditedCount = ref(0)
    const isDisabledLyricEditedCacheClear = ref(false)
    const refreshLyricEditedCount = () => {
      void getLyricEditedCount().then(count => {
        lyricEditedCount.value = count
      })
    }
    const handleClearLyricEditedCache = async() => {
      if (!await dialog.confirm({
        message: t('setting__other_lyric_edited_clear_tip_confirm'),
        cancelButtonText: t('cancel_button_text'),
        confirmButtonText: t('setting__other_resource_cache_confirm'),
      })) return
      isDisabledLyricEditedCacheClear.value = true
      void clearLyricEdited().then(() => {
        refreshLyricEditedCount()
        isDisabledLyricEditedCacheClear.value = false
      })
    }
    refreshLyricEditedCount()

    return {
      appSetting,
      updateSetting,
      lyricEditedCount,
      isDisabledLyricEditedCacheClear,
      handleClearLyricEditedCache,
    }
  },
}
</script>
