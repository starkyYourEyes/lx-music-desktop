<template>
  <common-empty-state :loading="status == 'loading'" :icon="status == 'failed' ? 'ui-warning' : icon" :message="label">
    <button v-if="status == 'failed'" type="button" class="pill-btn" @click="emit('retry')">
      <svg-icon name="ui-sync" />
      <span>{{ $t('retry') }}</span>
    </button>
  </common-empty-state>
</template>

<script setup lang="ts">
import { computed } from '@common/utils/vueTools'
import { useI18n } from '@renderer/plugins/i18n'

const props = withDefaults(defineProps<{
  /** What stands in place of the list. The stores of the online lists only keep this text, and no state. */
  label: string
  icon?: string
}>(), {
  icon: 'ui-disc',
})

const emit = defineEmits<(event: 'retry') => void>()

const t = useI18n()
const status = computed(() => {
  switch (props.label) {
    case t('list__loading'): return 'loading'
    case t('list__load_failed'): return 'failed'
    default: return 'empty'
  }
})
</script>
