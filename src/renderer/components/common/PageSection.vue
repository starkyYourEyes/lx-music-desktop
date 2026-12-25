<template>
  <section v-if="count || loading || error || emptyText" :class="$style.section">
    <common-section-head :title="title" :desc="desc">
      <slot name="actions" />
      <button v-if="refreshLabel" type="button" class="icon-btn" :aria-label="refreshLabel" :disabled="loading" @click="emit('refresh')">
        <svg-icon name="ui-sync" :class="{ turning: loading }" />
      </button>
    </common-section-head>
    <common-empty-state v-if="error && !loading" compact icon="ui-warning" :message="error">
      <button type="button" class="tool-btn" @click="emit('refresh')"><span>{{ $t('retry') }}</span></button>
    </common-empty-state>
    <slot v-if="count" />
    <slot v-else-if="loading" name="placeholder" />
    <common-empty-state v-else-if="!error" compact :message="emptyText" />
  </section>
</template>

<script setup lang="ts">
/** A part of a page that loads on its own. What it had stays while it loads again, and when that fails, with the error above it. */
withDefaults(defineProps<{
  title: string
  desc?: string
  /** How many things the default slot shows. */
  count: number
  loading?: boolean
  error?: string
  /** Without this text a section with nothing in it does not show at all. */
  emptyText?: string
  /** Adds a button that loads the section again. */
  refreshLabel?: string
}>(), {
  desc: '',
  error: '',
  emptyText: '',
  refreshLabel: '',
})

const emit = defineEmits<(event: 'refresh') => void>()
</script>

<style lang="less" module>
.section {
  min-width: 0;
}
</style>
