<template>
  <common-empty-state icon="ui-ban" :message="message" :detail="$t('performance_disabled_description')">
    <router-link class="pill-btn" to="/setting?name=SettingPerformance">
      <svg-icon name="ui-settings" />
      <span>{{ $t('performance_open_settings') }}</span>
    </router-link>
  </common-empty-state>
</template>

<script setup lang="ts">
import { computed } from '@common/utils/vueTools'
import { useRoute } from '@common/utils/vueRouter'
import { useI18n } from '@renderer/plugins/i18n'
import type { FeatureId } from '@common/performance/featurePolicy'

const route = useRoute()
const t = useI18n()

const message = computed(() => {
  const feature = route.query.feature as FeatureId | undefined
  return feature
    ? t('performance_disabled_name', { name: t(`performance_feature_${feature}`) })
    : t('performance_disabled_title')
})
</script>
