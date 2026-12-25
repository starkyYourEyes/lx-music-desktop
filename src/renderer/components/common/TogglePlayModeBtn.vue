<template>
  <common-mode-popup-btn :modes="modes" :value="appSetting['player.togglePlayMethod']" @change="setTogglePlayMode" />
</template>

<script setup>
import { computed } from '@common/utils/vueTools'
import { useI18n } from '@renderer/plugins/i18n'
import { appSetting, setTogglePlayMode } from '@renderer/store/setting'

const t = useI18n()

const modes = computed(() => [
  { id: 'listLoop', name: t('player__play_toggle_mode_list_loop'), icon: 'ui-repeat' },
  { id: 'random', name: t('player__play_toggle_mode_random'), icon: 'ui-shuffle' },
  { id: 'list', name: t('player__play_toggle_mode_list'), icon: 'ui-order' },
  { id: 'singleLoop', name: t('player__play_toggle_mode_single_loop'), icon: 'ui-repeat-one' },
  { id: 'none', name: t('player__play_toggle_mode_off'), icon: 'ui-once' },
])
</script>
