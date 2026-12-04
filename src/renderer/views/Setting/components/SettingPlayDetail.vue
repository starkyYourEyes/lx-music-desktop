<template lang="pug">
dt.section-title#play_detail {{ $t('setting__play_detail') }}

SettingGroup
  SettingRow(:label="$t('setting__play_detail_font_zoom')" label-for="setting_play_detail_font_zoom_enable")
    template(#control)
      SettingSwitch(id="setting_play_detail_font_zoom_enable" :model-value="appSetting['playDetail.isZoomActiveLrc']" @update:model-value="updateSetting({'playDetail.isZoomActiveLrc': $event})")
  SettingRow(:label="$t('setting__play_detail_lyric_delay_scroll')" label-for="setting_play_detail_lyric_delayScroll")
    template(#control)
      SettingSwitch(id="setting_play_detail_lyric_delayScroll" :model-value="appSetting['playDetail.isDelayScroll']" @update:model-value="updateSetting({'playDetail.isDelayScroll': $event})")
  SettingRow(:label="$t('setting__play_detail_lyric_progress')" label-for="setting_play_detail_lyric_progress_enable")
    template(#control)
      SettingSwitch(id="setting_play_detail_lyric_progress_enable" :model-value="appSetting['playDetail.isShowLyricProgressSetting']" @update:model-value="updateSetting({'playDetail.isShowLyricProgressSetting': $event})")

SettingGroup
  SettingRow(:label="$t('setting__play_detail_align')" label-id="play_detail_align")
    template(#control)
      SettingSegmented(
        name="setting_play_detail_align" aria-labelledby="play_detail_align" :options="alignOptions"
        :model-value="appSetting['playDetail.style.align']" @update:model-value="updateSetting({ 'playDetail.style.align': $event })")
</template>

<script>
import { computed } from '@common/utils/vueTools'
import { useI18n } from '@renderer/plugins/i18n'
import { appSetting, updateSetting } from '@renderer/store/setting'
import SettingGroup from './common/SettingGroup.vue'
import SettingRow from './common/SettingRow.vue'
import SettingSwitch from './common/SettingSwitch.vue'
import SettingSegmented from './common/SettingSegmented.vue'

export default {
  name: 'SettingPlayDetail',
  components: { SettingGroup, SettingRow, SettingSwitch, SettingSegmented },
  setup() {
    const t = useI18n()
    const alignOptions = computed(() => [
      { value: 'left', label: t('setting__play_detail_align_left'), id: 'setting_play_detail_align_left' },
      { value: 'center', label: t('setting__play_detail_align_center'), id: 'setting_play_detail_align_center' },
      { value: 'right', label: t('setting__play_detail_align_right'), id: 'setting_play_detail_align_right' },
    ])

    return {
      alignOptions,
      appSetting,
      updateSetting,
    }
  },
}
</script>
