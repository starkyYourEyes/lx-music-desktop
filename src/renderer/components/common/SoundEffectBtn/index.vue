<template>
  <button v-if="enabled" type="button" class="icon-btn" :class="{ [$style.audible]: audible }" :aria-label="audible ? `${$t('player__sound_effect')} · ${$t('player__sound_effect_active')}` : $t('player__sound_effect')" @click="visible = true">
    <svg-icon name="ui-sliders" />
  </button>
  <material-modal
    v-if="enabled" :show="visible" :title="$t('player__sound_effect')" bg-close :teleport="teleport"
    width="46rem" max-width="92%" height="min(37rem, 92%)" max-height="92%" @close="visible = false"
  >
    <header :class="$style.top">
      <SoundEffectMode compact />
      <span :class="$style.device" :aria-label="`${soundEffectState.deviceLabel || $t('player__sound_effect_device_default')}\n${$t('player__sound_effect_device_memory_tip')}`">
        <svg-icon name="ui-headphones" :class="$style.deviceIcon" />
        <span :class="$style.deviceName">{{ soundEffectState.deviceLabel || $t('player__sound_effect_device_default') }}</span>
      </span>
      <SceneBar />
    </header>
    <base-tab
      :class="$style.tabs" :list="tabs.map(id => ({ id, label: $t(`player__sound_effect_tab_${id}`) }))"
      :model-value="panelTab" @update:model-value="handleTab"
    />
    <div v-if="isEffectsMode" :class="['scroll', $style.page]" role="tabpanel">
      <template v-if="panelTab == 'advanced'">
        <AdvancedEq v-if="visible" />
      </template>
      <common-empty-state v-else-if="panelTab == 'eq' && advanced" :class="$style.notice" icon="ui-sliders" :message="$t('advanced_eq_active')">
        <button type="button" class="pill-btn" @click="handleTab('advanced')">{{ $t('advanced_eq_open') }}</button>
      </common-empty-state>
      <EqualizerTab v-else-if="panelTab == 'eq'" />
      <SpaceTab v-else-if="panelTab == 'space'" />
      <PitchShifter v-else />
    </div>
    <common-empty-state v-else :class="$style.notice" icon="ui-sliders" :message="$t('player__sound_effect_mode_original_edit_tip')">
      <button type="button" class="pill-btn primary" @click="turnOn">{{ $t('player__sound_effect_mode_turn_on') }}</button>
    </common-empty-state>
  </material-modal>
</template>

<script setup>
import { computed, defineAsyncComponent, ref, watch } from '@common/utils/vueTools'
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
const turnOn = () => {
  updateSetting({ 'player.soundEffect.mode': 'effects' })
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';
// A dot on the button while an effect can be heard.
.audible {
  position: relative;

  &::after {
    content: '';
    position: absolute;
    top: 6px;
    right: 6px;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background-color: var(--color-accent-font);
  }
}

.top {
  flex: none;
  display: flex;
  flex-flow: row nowrap;
  align-items: center;
  gap: 14px;
  padding: 0 @modal-padding 8px;
}

// Which output the settings below are kept for
.device {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: 150px;
  font-size: 13px;
  color: var(--color-font-label);
}
.deviceName {
  min-width: 0;
  .mixin-ellipsis-1();
}
.deviceIcon {
  flex: none;
  width: 16px;
  height: 16px;
}

.tabs {
  flex: none;
  padding: 0 @modal-padding;
  border-bottom: 1px solid var(--color-line);
}

.page {
  flex: auto;
  display: flex;
  flex-flow: column nowrap;
  min-height: 0;
  padding: 16px (@modal-padding - 6px) 20px @modal-padding;
  scrollbar-gutter: stable; // 6 px wide, the page keeps its width when one of its tabs is longer
}

.notice {
  flex: auto;
}

@media (max-height: 640px) {
  .page {
    padding-top: 12px;
    padding-bottom: 14px;
  }
}
</style>
