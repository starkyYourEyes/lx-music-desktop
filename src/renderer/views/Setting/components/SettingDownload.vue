<template lang="pug">
dt#download {{ $t('setting__download') }}
SettingGroup
  FeatureStatusRow(:features="[{ id: 'download' }]")
  SettingRow(:label="$t('setting__download_skip_exist_file')" label-for="setting_download_skip_exist_file")
    template(#control)
      SettingSwitch(id="setting_download_skip_exist_file" :model-value="appSetting['download.skipExistFile']" @update:model-value="updateSetting({'download.skipExistFile': $event})")
  SettingRow(:label="$t('setting_download_save_group_list_name')" label-for="setting_download_save_group_list_name")
    template(#control)
      SettingSwitch(id="setting_download_save_group_list_name" :model-value="appSetting['download.isSavePathGroupByListName']" @update:model-value="updateSetting({'download.isSavePathGroupByListName': $event})")
SettingGroup(:title="$t('setting__download_path')" title-id="download_path")
  SettingRow(:label="$t('setting__download_path_label')")
    template(#control)
      base-btn.btn(min @click="handleChangeSavePath") {{ $t('setting__download_path_change_btn') }}
    span.setting-path.hover(:title="appSetting['download.savePath']" :aria-label="$t('setting__download_path_open_label')" @click="openDirInExplorer(appSetting['download.savePath'])") {{ appSetting['download.savePath'] }}
SettingGroup
  SettingRow(:label="$t('setting__download_max_num')" :description="$t('setting__download_max_num_tooltip')" label-id="download_max_num")
    template(#control)
      SettingSelect(id="setting_download_max_num" aria-labelledby="download_max_num" :options="maxNumOptions" :model-value="appSetting['download.maxDownloadNum']" @update:model-value="handleUpdateMaxNum")
  SettingRow(:label="$t('setting__download_use_other_source')" :description="$t('setting__download_use_other_source_tip')" label-for="setting_download_isUseOtherSource")
    template(#control)
      SettingSwitch(id="setting_download_isUseOtherSource" :model-value="appSetting['download.isUseOtherSource']" @update:model-value="updateSetting({'download.isUseOtherSource': $event})")
SettingGroup
  SettingRow(:label="$t('setting__download_name')" label-id="download_name")
    template(#control)
      SettingSegmented(
        name="setting_download_musicName" aria-labelledby="download_name" :options="musicNameOptions"
        :model-value="appSetting['download.fileName']" @update:model-value="updateSetting({'download.fileName': $event})")
SettingGroup(:title="$t('setting__download_data_embed')" title-id="download_data_embed")
  SettingRow(:label="$t('setting__download_embed_pic')" label-for="setting_download_isEmbedPic")
    template(#control)
      SettingSwitch(id="setting_download_isEmbedPic" :model-value="appSetting['download.isEmbedPic']" @update:model-value="updateSetting({'download.isEmbedPic': $event})")
  SettingRow(:label="$t('setting__download_embed_lyric')" label-for="setting_download_isEmbedLyric")
    template(#control)
      SettingSwitch(id="setting_download_isEmbedLyric" :model-value="appSetting['download.isEmbedLyric']" @update:model-value="updateSetting({'download.isEmbedLyric': $event})")
  SettingRow(indent :disabled="!appSetting['download.isEmbedLyric']" :label="$t('setting__download_embed_tlyric')" label-for="setting_download_isEmbedLyricT")
    template(#control)
      SettingSwitch(id="setting_download_isEmbedLyricT" :disabled="!appSetting['download.isEmbedLyric']" :model-value="appSetting['download.isEmbedLyricT']" @update:model-value="updateSetting({'download.isEmbedLyricT': $event})")
  SettingRow(indent :disabled="!appSetting['download.isEmbedLyric']" :label="$t('setting__download_embed_rlyric')" label-for="setting_download_isEmbedLyricR")
    template(#control)
      SettingSwitch(id="setting_download_isEmbedLyricR" :disabled="!appSetting['download.isEmbedLyric']" :model-value="appSetting['download.isEmbedLyricR']" @update:model-value="updateSetting({'download.isEmbedLyricR': $event})")
  SettingRow(indent :disabled="!appSetting['download.isEmbedLyric']" :label="$t('setting__download_embed_lxlyric')" label-for="setting_download_isEmbedLyricLx")
    template(#control)
      SettingSwitch(id="setting_download_isEmbedLyricLx" :disabled="!appSetting['download.isEmbedLyric']" :model-value="appSetting['download.isEmbedLyricLx']" @update:model-value="updateSetting({'download.isEmbedLyricLx': $event})")
SettingGroup(:title="$t('setting__download_lyric')" title-id="download_lyric")
  SettingRow(:label="$t('setting__is_enable')" label-for="setting_download_isDownloadLrc")
    template(#control)
      SettingSwitch(id="setting_download_isDownloadLrc" :model-value="appSetting['download.isDownloadLrc']" @update:model-value="updateSetting({'download.isDownloadLrc': $event})")
  SettingRow(indent :disabled="!appSetting['download.isDownloadLrc']" :label="$t('setting__download_tlyric')" label-for="setting_download_isDownloadTLrc")
    template(#control)
      SettingSwitch(id="setting_download_isDownloadTLrc" :disabled="!appSetting['download.isDownloadLrc']" :model-value="appSetting['download.isDownloadTLrc']" @update:model-value="updateSetting({'download.isDownloadTLrc': $event})")
  SettingRow(indent :disabled="!appSetting['download.isDownloadLrc']" :label="$t('setting__download_rlyric')" label-for="setting_download_isDownloadRLrc")
    template(#control)
      SettingSwitch(id="setting_download_isDownloadRLrc" :disabled="!appSetting['download.isDownloadLrc']" :model-value="appSetting['download.isDownloadRLrc']" @update:model-value="updateSetting({'download.isDownloadRLrc': $event})")
  SettingRow(indent :disabled="!appSetting['download.isDownloadLrc']" :label="$t('setting__download_lxlyric')" label-for="setting_download_isDownloadLxLrc")
    template(#control)
      SettingSwitch(id="setting_download_isDownloadLxLrc" :disabled="!appSetting['download.isDownloadLrc']" :model-value="appSetting['download.isDownloadLxLrc']" @update:model-value="updateSetting({'download.isDownloadLxLrc': $event})")
SettingGroup
  SettingRow(:label="$t('setting__download_lyric_format')" :description="$t('setting__download_lyric_format_tip')" label-id="download_lyric_format")
    template(#control)
      SettingSegmented(
        name="setting_download_lrcFormat" aria-labelledby="download_lyric_format" :options="lrcFormatOptions"
        :model-value="appSetting['download.lrcFormat']" @update:model-value="updateSetting({'download.lrcFormat': $event})")
</template>

<script>
import { computed } from '@common/utils/vueTools'
// import { getSystemFonts } from '@renderer/utils/tools'
import { showSelectDialog, openDirInExplorer } from '@renderer/utils/ipc'
import { useI18n } from '@renderer/plugins/i18n'
import { appSetting, updateSetting } from '@renderer/store/setting'
import { dialog } from '@renderer/plugins/Dialog'
import FeatureStatusRow from './common/FeatureStatusRow.vue'
import SettingGroup from './common/SettingGroup.vue'
import SettingRow from './common/SettingRow.vue'
import SettingSwitch from './common/SettingSwitch.vue'
import SettingSegmented from './common/SettingSegmented.vue'
import SettingSelect from './common/SettingSelect.vue'

export default {
  name: 'SettingDownload',
  components: {
    FeatureStatusRow,
    SettingGroup,
    SettingRow,
    SettingSwitch,
    SettingSegmented,
    SettingSelect,
  },
  setup() {
    const t = useI18n()

    const handleChangeSavePath = () => {
      void showSelectDialog({
        title: t('setting__download_select_save_path'),
        defaultPath: appSetting['download.savePath'],
        properties: ['openDirectory'],
      }).then(result => {
        if (result.canceled) return
        updateSetting({ 'download.savePath': result.filePaths[0] })
      })
    }

    const maxNumOptions = new Array(6).fill(null).map((_, i) => ({ value: i + 1, label: String(i + 1) }))
    const handleUpdateMaxNum = async id => {
      if (id > 3) {
        if (!await dialog.confirm(window.i18n.t('setting__download_max_num_tip'))) return
      }
      updateSetting({ 'download.maxDownloadNum': id })
    }

    const musicNameOptions = computed(() => {
      return [
        { value: '歌名 - 歌手', label: t('setting__download_name1') },
        { value: '歌手 - 歌名', label: t('setting__download_name2') },
        { value: '歌名', label: t('setting__download_name3') },
      ].map(item => ({ ...item, id: `setting_download_musicName_${item.value}` }))
    })

    const lrcFormatOptions = computed(() => {
      return [
        { id: 'utf8', label: t('setting__download_lyric_format_utf8') },
        { id: 'gbk', label: t('setting__download_lyric_format_gbk') },
      ].map(item => ({ value: item.id, label: item.label, id: `setting_download_lrcFormat_${item.id}` }))
    })

    return {
      appSetting,
      updateSetting,
      openDirInExplorer,
      handleChangeSavePath,
      musicNameOptions,
      lrcFormatOptions,
      maxNumOptions,
      handleUpdateMaxNum,
    }
  },
}
</script>
