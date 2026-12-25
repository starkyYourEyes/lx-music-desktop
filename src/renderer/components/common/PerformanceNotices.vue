<template>
  <material-modal :show="showRestartNotice" :title="$t('performance_restart_title')" width="30rem" @close="showRestartNotice = false" @after-enter="later?.focus()">
    <main class="modal-body" :class="$style.main">
      <p>{{ $t('performance_restart_description') }}</p>
      <ul><li v-for="feature in restartFeatures" :key="feature">{{ $t(`performance_feature_${feature}`) }}</li></ul>
      <p v-if="isPlay || performanceStates.download.active">{{ $t('performance_restart_activity') }}</p>
      <p v-if="performanceError" :class="$style.error" role="alert"><svg-icon name="ui-warning" />{{ $t(performanceError) }}</p>
    </main>
    <template #footer>
      <div :class="$style.buttons" @keydown.tab="trapFocus">
        <button ref="later" type="button" class="pill-btn" :disabled="performanceSaving" @click="showRestartNotice = false">{{ $t('performance_restart_later') }}</button>
        <button type="button" class="pill-btn primary" :disabled="performanceSaving" @click="restartAppForPerformance">{{ $t('performance_restart_now') }}</button>
      </div>
    </template>
  </material-modal>
  <material-modal :show="showPerformanceLeaveNotice" :title="$t('performance_unsaved')" width="30rem" @close="finishPerformanceLeave('stay')" @after-enter="stay?.focus()">
    <main class="modal-body" :class="$style.main">
      <p>{{ $t('performance_unsaved_description') }}</p>
      <p v-if="performanceError" :class="$style.error" role="alert"><svg-icon name="ui-warning" />{{ $t(performanceError) }}</p>
    </main>
    <template #footer>
      <div :class="$style.buttons" @keydown.tab="trapFocus">
        <button ref="stay" type="button" class="pill-btn" :disabled="performanceSaving" @click="finishPerformanceLeave('stay')">{{ $t('performance_stay') }}</button>
        <button type="button" class="pill-btn" :disabled="performanceSaving" @click="finishPerformanceLeave('discard')">{{ $t('performance_discard') }}</button>
        <button type="button" class="pill-btn primary" :disabled="performanceSaving || performanceConflicts.length > 0" @click="finishPerformanceLeave('save')">{{ $t('performance_save_leave') }}</button>
      </div>
    </template>
  </material-modal>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { isPlay } from '@renderer/store/player/state'
import {
  showRestartNotice, restartFeatures, performanceError, performanceSaving, restartAppForPerformance,
  showPerformanceLeaveNotice, finishPerformanceLeave, performanceConflicts,
  performanceStates,
} from '@renderer/store/performance'
const later = ref<HTMLButtonElement>()
const stay = ref<HTMLButtonElement>()
const trapFocus = (event: KeyboardEvent) => {
  const buttons = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
  const target = event.shiftKey ? buttons.at(-1) : buttons[0]
  if (document.activeElement == (event.shiftKey ? buttons[0] : buttons.at(-1))) {
    event.preventDefault()
    target?.focus()
  }
}
</script>

<style module lang="less">
.main {
  font-size: 15px;

  > * + * {
    margin-top: 10px;
  }

  ul {
    padding-left: 20px;
    list-style: disc;
  }
}

.error {
  display: flex;
  align-items: center;
  gap: 6px;

  :global(.svg-icon) {
    flex: none;
    width: 18px;
    height: 18px;
  }
}

// Only there to keep the Tab key among the buttons
.buttons {
  display: contents;
}
</style>
