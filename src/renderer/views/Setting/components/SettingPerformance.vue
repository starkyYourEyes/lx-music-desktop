<template>
  <dt>{{ $t('setting__performance') }}</dt>
  <p class="tip" :class="$style.intro">{{ $t('performance_intro') }}</p>
  <dd v-if="restartFeatures.length" :class="$style.notice" role="status">
    <p>{{ $t('performance_restart_pending') }}: {{ restartFeatures.map(id => $t(`performance_feature_${id}`)).join('、') }}</p>
    <base-btn min @click="showRestartNotice = true">{{ $t('performance_restart_review') }}</base-btn>
  </dd>
  <SettingGroup :title="$t('performance_loading')" title-id="performance_loading">
    <template v-for="feature in FEATURE_IDS" :key="feature">
      <SettingRow :label="$t(`performance_feature_${feature}`)" :description="$t(`performance_description_${feature}`)" :label-for="`policy-${feature}`">
        <template #control>
          <span :class="$style.status" role="status">{{ statusLabel(feature) }}</span>
          <base-btn v-if="performanceStates[feature].error" min @click="retryFeature(feature)">{{ $t('performance_retry') }}</base-btn>
          <select :id="`policy-${feature}`" class="select-box" :disabled="performanceSaving" :value="performanceDraft[featureSettingKey(feature)]" @change="editMode(feature, $event)">
            <option v-for="mode in FEATURE_MODES" :key="mode" :value="mode">{{ $t(`performance_mode_${mode}`) }}</option>
          </select>
        </template>
      </SettingRow>
      <div v-if="feature == 'download' && performanceStates.download.draining" :class="$style.draining" role="status">
        <p>{{ $t('performance_download_draining', { count: performanceStates.download.activeCount }) }}</p>
        <base-btn min @click="pauseDownloads">{{ $t('performance_pause_downloads') }}</base-btn>
      </div>
    </template>
  </SettingGroup>
  <SettingGroup :title="$t('performance_cache')" title-id="performance_cache">
    <SettingRow :label="$t('performance_cache_profile')" :description="$t('performance_cache_description')" label-for="performance_cache_profile">
      <template #control>
        <select id="performance_cache_profile" class="select-box" :disabled="performanceSaving" :value="performanceDraft['performance.cacheProfile']" @change="editProfile">
          <option v-for="profile in ['compact', 'balanced', 'generous']" :key="profile" :value="profile">{{ $t(`performance_profile_${profile}`) }}</option>
        </select>
      </template>
    </SettingRow>
    <SettingRow :label="$t('performance_source_idle')" :description="$t('performance_source_description')" label-for="performance_source_idle">
      <template #control>
        <select id="performance_source_idle" class="select-box" :disabled="performanceSaving" :value="performanceDraft['performance.sourceIdleMinutes']" @change="editIdle">
          <option v-for="minutes in [1, 5, 15, 0]" :key="minutes" :value="minutes">{{ minutes ? $t('performance_minutes', { count: minutes }) : $t('performance_never') }}</option>
        </select>
      </template>
    </SettingRow>
  </SettingGroup>
  <SettingGroup :title="$t('performance_visuals')" title-id="performance_visuals">
    <SettingRow :label="$t('performance_simplify')" :description="$t('performance_simplify_description')" label-for="performance_simple_visuals">
      <template #control>
        <SettingSwitch id="performance_simple_visuals" :disabled="performanceSaving" :model-value="performanceDraft['performance.simplifyVisuals']" @update:model-value="editPerformanceSetting('performance.simplifyVisuals', $event)" />
      </template>
    </SettingRow>
  </SettingGroup>
  <!-- Floats at the bottom of the page as long as something waits to be applied. -->
  <dd v-if="performanceDirty || performanceSaving || performanceConflicts.length || performanceError" :class="$style.actions">
    <div :class="$style.message">
      <p v-if="performanceConflicts.length" role="alert">{{ $t('performance_conflict') }} <base-btn min @click="confirmPerformanceConflicts">{{ $t('performance_confirm_draft') }}</base-btn></p>
      <p v-else-if="performanceError" role="alert">{{ $t(performanceError) }}</p>
      <p v-else>{{ $t('performance_unsaved') }}</p>
    </div>
    <button type="button" class="pill-btn" :disabled="!performanceDirty || performanceSaving" @click="revertPerformanceDraft">{{ $t('performance_revert') }}</button>
    <button type="button" class="pill-btn primary" :disabled="!performanceDirty || performanceSaving || performanceConflicts.length > 0" @click="applyPerformanceDraft">{{ $t(performanceSaving ? 'performance_saving' : 'performance_apply') }}</button>
  </dd>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount } from 'vue'
import { useI18n } from '@renderer/plugins/i18n'
import SettingGroup from './common/SettingGroup.vue'
import SettingRow from './common/SettingRow.vue'
import SettingSwitch from './common/SettingSwitch.vue'
import { FEATURE_IDS, FEATURE_MODES, featureSettingKey, getFeatureMode, type FeatureId, type FeatureLoadMode, type CacheProfile } from '@common/performance/featurePolicy'
import { appSetting } from '@renderer/store/setting'
import { prepareFeature } from '@renderer/core/features/runtime'
import {
  performanceStates, performanceDraft, performanceDirty, performanceSaving, performanceError, performanceConflicts,
  editPerformanceSetting, applyPerformanceDraft, revertPerformanceDraft, confirmPerformanceConflicts,
  restartFeatures, showRestartNotice, refreshPerformanceStatus,
  prepareMainPerformanceFeature,
} from '@renderer/store/performance'
const t = useI18n()
const valueOf = (event: Event) => (event.target as HTMLSelectElement).value
const editMode = (feature: FeatureId, event: Event) => { editPerformanceSetting(featureSettingKey(feature), valueOf(event) as FeatureLoadMode) }
const editProfile = (event: Event) => { editPerformanceSetting('performance.cacheProfile', valueOf(event) as CacheProfile) }
const editIdle = (event: Event) => { editPerformanceSetting('performance.sourceIdleMinutes', Number(valueOf(event)) as 0 | 1 | 5 | 15) }
const statusLabel = (feature: FeatureId) => {
  const state = performanceStates.value[feature]
  return t(state.error ? 'performance_state_error' : state.draining ? 'performance_state_draining' : state.restartRequired ? 'performance_state_restart' : state.active ? 'performance_state_active' : getFeatureMode(appSetting, feature) == 'off' ? 'performance_state_off' : state.loaded ? 'performance_state_ready' : 'performance_state_idle')
}
const retryFeature = async(feature: FeatureId) => {
  try { await prepareFeature(feature); await prepareMainPerformanceFeature(feature) } catch { performanceError.value = 'performance_runtime_error' }
}
const pauseDownloads = async() => {
  try { await (await import('@renderer/core/features/downloadRuntime')).pauseCurrentDownloads() } catch { performanceError.value = 'performance_runtime_error' }
}
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  void refreshPerformanceStatus().catch(() => {})
  timer = setInterval(() => { void refreshPerformanceStatus().catch(() => {}) }, 2000)
})
onBeforeUnmount(() => { clearInterval(timer) })
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.intro {
  margin: -6px 0 14px;
  line-height: 1.6;
}

.status {
  font-size: 12.5px;
  color: var(--color-font-label);
}

.notice,
.draining {
  display: flex;
  flex-flow: row wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  line-height: 1.6;
}
.draining {
  margin: 0 20px 12px;
  padding: 8px 12px;
  border-radius: @radius-control;
  background-color: var(--color-fill);

  + div {
    border-top: 1px solid var(--color-line);
  }
}

.actions.actions {
  position: sticky;
  bottom: 14px;
  z-index: 1;
  display: flex;
  flex-flow: row wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 14px 12px 20px;
  background-color: var(--color-raised-background);
  box-shadow: var(--shadow-pop);
}
.message {
  flex: 1 1 200px;
  min-width: 0;
  line-height: 1.6;
}
</style>
