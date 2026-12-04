<template>
  <SettingRow :label="$t('setting__feature_load_mode')">
    <template #control>
      <span :class="$style.status">{{ statusText }}</span>
      <router-link :class="$style.link" to="/setting?name=SettingPerformance">{{ $t('setting__feature_change') }}</router-link>
    </template>
  </SettingRow>
</template>

<script>
import { computed } from 'vue'
import { appSetting } from '@renderer/store/setting'
import { useI18n } from '@root/lang'
import SettingRow from './SettingRow.vue'

export default {
  components: { SettingRow },
  props: {
    features: {
      type: Array,
      required: true,
    },
  },
  setup(props) {
    const t = useI18n()
    const statusText = computed(() => props.features
      .map(feature => {
        const mode = t('performance_mode_' + appSetting['performance.features.' + feature.id])
        return feature.label ? `${feature.label} · ${mode}` : mode
      })
      .join('　'))
    return { statusText }
  },
}
</script>

<style lang="less" module>
.status {
  color: var(--color-font-label);
  font-size: 13px;
}

.link {
  color: var(--color-primary-font);
  font-size: 13px;

  &:hover {
    color: var(--color-primary-font-hover);
  }
}
</style>
