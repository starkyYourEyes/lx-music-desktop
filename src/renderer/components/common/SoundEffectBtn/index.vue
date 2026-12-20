<template>
  <button v-if="enabled" :class="[$style.btn, { [$style.active]: audible }]" :aria-label="audible ? `${$t('player__sound_effect')} · ${$t('player__sound_effect_active')}` : $t('player__sound_effect')" @click="visible = true">
    <svg version="1.1" xmlns="http://www.w3.org/2000/svg" xlink="http://www.w3.org/1999/xlink" width="90%" viewBox="0 0 24 24" space="preserve">
      <use xlink:href="#icon-tune-variant" />
    </svg>
  </button>
  <material-modal v-if="enabled" :show="visible" bg-close="bg-close" :teleport="teleport" @close="visible = false">
    <header :class="$style.top">
      <SoundEffectMode compact />
      <span :class="$style.device" :title="$t('player__sound_effect_device_memory_tip')">
        <svg-icon name="headphones" :class="$style.deviceIcon" />
        <span :class="$style.deviceName">{{ soundEffectState.deviceLabel || $t('player__sound_effect_device_default') }}</span>
      </span>
      <SceneBar />
    </header>
    <div :class="$style.tabs" role="tablist">
      <button
        v-for="tab in tabs"
        :key="tab"
        type="button"
        role="tab"
        :class="[$style.tab, { [$style.tabActive]: tab == panelTab }]"
        :aria-selected="tab == panelTab"
        @click="handleTab(tab)"
      >
        {{ $t(`player__sound_effect_tab_${tab}`) }}
      </button>
    </div>
    <div v-if="isEffectsMode" :class="['scroll', $style.page]" role="tabpanel">
      <template v-if="panelTab == 'advanced'">
        <AdvancedEq v-if="visible" />
      </template>
      <button v-else-if="panelTab == 'eq' && advanced" type="button" :class="$style.tab" @click="handleTab('advanced')">
        {{ $t('advanced_eq_active') }}
      </button>
      <EqualizerTab v-else-if="panelTab == 'eq'" />
      <SpaceTab v-else-if="panelTab == 'space'" />
      <PitchShifter v-else />
    </div>
    <p v-else :class="$style.disabledTip">{{ $t('player__sound_effect_mode_original_edit_tip') }}</p>
  </material-modal>
</template>

<script setup>
import { computed, defineAsyncComponent, ref, watch } from '@common/utils/vueTools'
// import useNextTogglePlay from '@renderer/utils/compositions/useNextTogglePlay'
// import useToggleDesktopLyric from '@renderer/utils/compositions/useToggleDesktopLyric'
// import { musicInfo, playMusicInfo } from '@renderer/store/player/state'
// import { saveVolumeIsMute } from '@renderer/store/setting'
// import { volume, isMute } from '@renderer/store/player/volume'
// import fs from 'node:fs'
import EqualizerTab from './EqualizerTab.vue'
import SpaceTab from './SpaceTab.vue'
import PitchShifter from './PitchShifter.vue'
import SoundEffectMode from './SoundEffectMode.vue'
import SceneBar from './SceneBar.vue'
import { appSetting, updateSetting } from '@renderer/store/setting'
import { soundEffectState } from '@renderer/core/soundEffect/state'
import { isSoundEffectAudible } from '@renderer/utils/soundEffect'
import { isFeatureEnabled } from '@common/performance/featurePolicy'
import { effectiveBands } from '@common/soundEffect/eqMath'

defineProps({
  teleport: {
    type: String,
    default: '#root',
  },
})

const AdvancedEq = defineAsyncComponent(async() => import(/* webpackChunkName: 'advanced-eq-panel' */ '@renderer/views/SoundEffect/AdvancedEq.vue'))
const advanced = computed(() => appSetting['player.soundEffect.advancedEQ'])
const visible = ref(false)
const enabled = computed(() => isFeatureEnabled(appSetting, 'soundEffects'))
watch(enabled, enabled => { if (!enabled) visible.value = false })
const audible = computed(() => (advanced.value && isEffectsMode.value) || isSoundEffectAudible({
  mode: appSetting['player.soundEffect.mode'],
  bands: effectiveBands(soundEffectState),
  space: soundEffectState.params.space,
  pitchFactor: appSetting['player.soundEffect.pitchShifter.playbackRate'] ?? 1,
}))
const tabs = ['eq', 'advanced', 'space', 'pitch']
const panelTab = computed(() => tabs.includes(appSetting['player.soundEffect.panelTab']) ? appSetting['player.soundEffect.panelTab'] : 'eq')
const handleTab = tab => {
  if (tab == panelTab.value) return
  updateSetting({ 'player.soundEffect.panelTab': tab })
}
const isEffectsMode = computed(() => appSetting['player.soundEffect.mode'] == 'effects')

</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';
.btn {
  position: relative;
  // color: var(--color-button-font);
  justify-content: center;
  align-items: center;
  transition: color @transition-normal;
  cursor: pointer;
  background-color: transparent;
  border: none;
  width: 24px;
  display: flex;
  flex-flow: column nowrap;
  padding: 0;

  svg {
    transition: opacity @transition-fast;
    opacity: .6;
    filter: drop-shadow(0 0 1px rgba(0, 0, 0, 0.2));
  }
  &.active:after {
    .mixin-after();
    position: absolute;
    top: 0;
    right: 0;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background-color: var(--color-primary);
  }
  &:hover {
    svg {
      opacity: .9;
    }
  }
  &:active {
    svg {
      opacity: 1;
    }
  }
}

.top {
  display: flex;
  flex-flow: row nowrap;
  align-items: center;
  gap: 10px;
  padding: 10px 15px 6px;
  min-width: 0;
}
.device {
  flex: none;
  display: flex;
  align-items: center;
  gap: 4px;
  max-width: 130px;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 12px;
  color: var(--color-font-label);
}
.deviceName {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.deviceIcon {
  flex: none;
  width: 14px;
  height: 14px;
}
.tabs {
  display: flex;
  gap: 4px;
  padding: 0 15px;
  border-bottom: 1px solid var(--color-primary-light-100-alpha-700);
}
.tab {
  border: none;
  background: transparent;
  color: var(--color-font-label);
  padding: 6px 14px;
  font-size: 13px;
  cursor: pointer;
  border-bottom: 2px solid transparent;
  &.tabActive {
    color: var(--color-primary-font);
    border-bottom-color: var(--color-primary);
  }
}
.page {
  display: flex;
  flex-flow: column nowrap;
  gap: 15px;
  padding: 15px;
  min-height: 0;
}

.disabledTip {
  padding: 25px 20px;
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--color-font-label);
  text-align: center;
}

</style>
