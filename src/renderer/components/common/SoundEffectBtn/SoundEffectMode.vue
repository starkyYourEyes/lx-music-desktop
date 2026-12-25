<template>
  <section :class="[$style.mode, { [$style.compact]: compact }]">
    <base-tab
      segmented :aria-label="$t('player__sound_effect_mode')" :list="MODES.map(id => ({ id, label: $t(`player__sound_effect_mode_${id}`) }))"
      :model-value="mode" @update:model-value="handleChange"
    />
    <p v-if="!compact" :class="$style.description">
      {{ $t(mode == 'original' ? 'player__sound_effect_mode_original_desc' : 'player__sound_effect_mode_effects_desc') }}
    </p>
  </section>
</template>

<script setup>
import { computed } from '@common/utils/vueTools'
import { appSetting, updateSetting } from '@renderer/store/setting'

defineProps({
  compact: {
    type: Boolean,
    default: false,
  },
})

const MODES = ['original', 'effects']
const mode = computed(() => appSetting['player.soundEffect.mode'])

const handleChange = (nextMode) => {
  if (nextMode == mode.value) return
  updateSetting({ 'player.soundEffect.mode': nextMode })
}
</script>

<style lang="less" module>
.mode {
  display: flex;
  flex-flow: column nowrap;
  align-items: center;
  gap: 10px;
}

.compact {
  flex: none;
}

.description {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--color-font-label);
  text-align: center;
}
</style>
