<template lang="pug">
dt#list {{ $t('setting__list_and_search') }}
SettingGroup
  SettingRow(:label="$t('setting__list_action_btn')" :description="$t('setting__list_action_btn_tip')" label-for="setting_list_actionButtonsVisible_enable")
    template(#control)
      SettingSwitch(id="setting_list_actionButtonsVisible_enable" :model-value="appSetting['list.actionButtonsVisible']" @update:model-value="updateSetting({'list.actionButtonsVisible': $event})")
  SettingRow(:label="$t('setting__list_source')" label-for="setting_list_showSource_enable")
    template(#control)
      SettingSwitch(id="setting_list_showSource_enable" :model-value="appSetting['list.isShowSource']" @update:model-value="updateSetting({'list.isShowSource': $event})")
  SettingRow(:label="$t('setting__list_scroll')" label-for="setting_list_scroll_enable")
    template(#control)
      SettingSwitch(id="setting_list_scroll_enable" :model-value="appSetting['list.isSaveScrollLocation']" @update:model-value="updateSetting({'list.isSaveScrollLocation': $event})")
SettingGroup
  SettingRow(:label="$t('setting__list_click_action')" label-id="list_click_action")
    template(#control)
      SettingSelect(
        id="setting_list_clickAction" aria-labelledby="list_click_action" :options="doubleClickActionOptions"
        :model-value="doubleClickAction" @update:model-value="updateDoubleClickAction")
SettingGroup
  SettingRow(:label="$t('setting__list_add_music_location_type')" label-id="list_addMusicLocationType")
    template(#control)
      SettingSegmented(
        name="setting_list_add_music_location_type" aria-labelledby="list_addMusicLocationType" :options="addMusicLocationTypeOptions"
        :model-value="appSetting['list.addMusicLocationType']" @update:model-value="updateSetting({'list.addMusicLocationType': $event})")
SettingGroup
  SettingRow(:label="$t('setting__basic_sourcename')" label-id="basic_sourcename")
    template(#control)
      SettingSegmented(
        name="setting_basic_sourcename" aria-labelledby="basic_sourcename" :options="sourceNameOptions"
        :model-value="appSetting['common.sourceNameType']" @update:model-value="updateSetting({'common.sourceNameType': $event})")
SettingGroup(:title="$t('setting__other_dislike_list')" title-id="other_dislike_list")
  SettingRow(:label="$t('setting__other_dislike_list_label')")
    template(#control)
      span.auto-hidden {{ dislikeRuleCount }}
      base-btn.btn(min @click="isShowDislikeList = true") {{ $t('setting__other_dislike_list_show_btn') }}
  DislikeListModal(v-model="isShowDislikeList")
SettingGroup(:title="$t('platform_playlist__refresh')" title-id="list_platform_playlists")
  template(v-for="provider in ['netease', 'qq_music', 'kugou']" :key="provider")
    SettingRow(:label="`${$t(`platform_playlist__provider_${provider}`)} · ${$t('platform_playlist__kind_created')}`" :label-for="`setting_list_platform_${provider}_created`")
      template(#control)
        SettingSwitch(
          :id="`setting_list_platform_${provider}_created`"
          :model-value="appSetting[`list.platformPlaylists.${provider}.created`]"
          @update:model-value="updatePlatformSetting(provider, 'created', $event)")
    SettingRow(:label="`${$t(`platform_playlist__provider_${provider}`)} · ${$t('platform_playlist__kind_collected')}`" :label-for="`setting_list_platform_${provider}_collected`")
      template(#control)
        SettingSwitch(
          :id="`setting_list_platform_${provider}_collected`"
          :model-value="appSetting[`list.platformPlaylists.${provider}.collected`]"
          @update:model-value="updatePlatformSetting(provider, 'collected', $event)")

SettingSearch
SettingOdc
</template>

<script>
import { computed, ref } from '@common/utils/vueTools'
import { useI18n } from '@renderer/plugins/i18n'
import { appSetting, updateSetting } from '@renderer/store/setting'
import { dislikeRuleCount } from '@renderer/store/dislikeList'
import SettingSearch from './SettingSearch.vue'
import SettingOdc from './SettingOdc.vue'
import DislikeListModal from './DislikeListModal.vue'
import SettingGroup from './common/SettingGroup.vue'
import SettingRow from './common/SettingRow.vue'
import SettingSwitch from './common/SettingSwitch.vue'
import SettingSegmented from './common/SettingSegmented.vue'
import SettingSelect from './common/SettingSelect.vue'

export default {
  name: 'SettingList',
  components: {
    SettingSearch,
    SettingOdc,
    DislikeListModal,
    SettingGroup,
    SettingRow,
    SettingSwitch,
    SettingSegmented,
    SettingSelect,
  },
  setup() {
    const t = useI18n()
    const doubleClickAction = computed(() => appSetting['list.isShowPlayListConfirm']
      ? 'ask'
      : appSetting['list.isClickPlayList'] ? 'switch' : 'single')
    const updateDoubleClickAction = action => {
      updateSetting({
        'list.isShowPlayListConfirm': action == 'ask',
        'list.isClickPlayList': action == 'ask' ? appSetting['list.isClickPlayList'] : action == 'switch',
      })
    }
    const updatePlatformSetting = (provider, kind, value) => {
      updateSetting({ [`list.platformPlaylists.${provider}.${kind}`]: value })
    }
    const isShowDislikeList = ref(false)
    const sourceNameOptions = computed(() => {
      return [
        { value: 'real', label: t('setting__basic_sourcename_real'), id: 'setting_abasic_sourcename_real' },
        { value: 'alias', label: t('setting__basic_sourcename_alias'), id: 'setting_abasic_sourcename_alias' },
      ]
    })
    const doubleClickActionOptions = computed(() => {
      return ['ask', 'switch', 'single'].map(action => ({
        value: action,
        label: t(`setting__list_click_action_${action}`),
        id: `setting_list_clickAction_${action}`,
      }))
    })
    const addMusicLocationTypeOptions = computed(() => {
      return [
        { value: 'top', label: t('setting__list_add_music_location_type_top'), id: 'setting_list_add_music_location_type_top' },
        { value: 'bottom', label: t('setting__list_add_music_location_type_bottom'), id: 'setting_list_add_music_location_type_bottom' },
      ]
    })

    return {
      appSetting,
      doubleClickAction,
      updateDoubleClickAction,
      updateSetting,
      updatePlatformSetting,
      sourceNameOptions,
      doubleClickActionOptions,
      addMusicLocationTypeOptions,
      dislikeRuleCount,
      isShowDislikeList,
    }
  },
}
</script>
