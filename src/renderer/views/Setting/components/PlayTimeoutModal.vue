<template>
  <material-modal :show="modelValue" :title="$t('play_timeout')" width="29rem" teleport="#view" @close="handleCloseModal" @after-enter="$refs.dom_input.focus()">
    <main class="modal-body" :class="$style.main">
      <p v-if="timeLabel" :class="$style.running">
        <svg-icon name="ui-clock" />
        <span>{{ $t('play_timeout_tip', { time: timeLabel }) }}</span>
      </p>
      <div>
        <p id="play_timeout_after">{{ $t('play_timeout_after') }}</p>
        <div :class="$style.time">
          <SettingSegmented v-model="time" name="play_timeout_time" aria-labelledby="play_timeout_after" :options="timeOptions" />
          <label :class="$style.minutes">
            <base-input
              ref="dom_input" v-model="time" type="number" min="1" :max="MAX_MIN" step="1" aria-labelledby="play_timeout_after"
              :aria-invalid="isInvalid || undefined" @submit="handleConfirm"
            />
            {{ $t('play_timeout_unit') }}
          </label>
        </div>
        <p v-if="isInvalid" :class="$style.invalid" role="alert">
          <svg-icon name="ui-warning" />
          <span>{{ $t('play_timeout_range', { max: MAX_MIN }) }}</span>
        </p>
      </div>
      <base-checkbox
        id="play_timeout_end" :model-value="appSetting['player.waitPlayEndStop']" :label="$t('play_timeout_end')"
        @update:model-value="updateSetting({ 'player.waitPlayEndStop': $event })"
      />
    </main>
    <template #footer>
      <button type="button" class="pill-btn" @click="handleCancel">{{ $t(timeLabel ? 'play_timeout_stop' : 'btn_cancel') }}</button>
      <button type="button" class="pill-btn primary" @click="handleConfirm">{{ $t(timeLabel ? 'play_timeout_update' : 'play_timeout_confirm') }}</button>
    </template>
  </material-modal>
</template>

<script>
import { useTimeout, startTimeoutStop, stopTimeoutStop } from '@renderer/core/player/timeoutStop'
import { ref, watch } from '@common/utils/vueTools'
import { appSetting, updateSetting } from '@renderer/store/setting'
import SettingSegmented from './common/SettingSegmented.vue'

const MAX_MIN = 1440

const timeOptions = [15, 30, 45, 60, 90].map(minutes => ({ value: minutes, label: String(minutes), id: `play_timeout_time_${minutes}` }))

export default {
  components: {
    SettingSegmented,
  },
  props: {
    modelValue: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const { timeLabel } = useTimeout()
    const time = ref(appSetting['player.waitPlayEndStopTime'] || 30)
    const isInvalid = ref(false)
    watch(time, () => { isInvalid.value = false })

    const handleCloseModal = () => {
      emit('update:modelValue', false)
    }
    const handleCancel = () => {
      if (timeLabel.value) {
        stopTimeoutStop()
      }
      handleCloseModal()
    }
    const handleConfirm = () => {
      const minutes = Number(time.value)
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_MIN) {
        isInvalid.value = true
        return
      }
      if (appSetting['player.waitPlayEndStopTime'] != minutes) updateSetting({ 'player.waitPlayEndStopTime': minutes })
      startTimeoutStop(minutes * 60)
      handleCloseModal()
    }
    return {
      MAX_MIN,
      timeOptions,
      appSetting,
      updateSetting,
      timeLabel,
      time,
      isInvalid,
      handleCloseModal,
      handleCancel,
      handleConfirm,
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.main {
  display: flex;
  flex-flow: column nowrap;
  align-items: flex-start;
  gap: 18px;
  font-size: 14px;
}

.running {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px 14px;
  border-radius: @radius-control;
  font-variant-numeric: tabular-nums;
  background-color: var(--color-fill);

  :global(.svg-icon) {
    flex: none;
    width: 20px;
    height: 20px;
    color: var(--color-accent-font);
  }
}

.time {
  display: flex;
  flex-flow: row wrap;
  align-items: center;
  gap: 10px 16px;
  margin-top: 8px;
}
.minutes {
  display: flex;
  align-items: center;
  gap: 8px;

  input {
    box-sizing: border-box;
    width: 72px;
    height: 32px;
    text-align: center;
  }
}

.invalid {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
  font-size: 13px;
}
</style>
