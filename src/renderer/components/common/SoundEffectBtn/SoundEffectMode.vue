<template>
  <section :class="[$style.mode, { [$style.compact]: compact }]">
    <div :class="$style.options" role="group" :aria-label="$t('player__sound_effect_mode')">
      <base-btn
        min
        :outline="mode != 'original'"
        :aria-pressed="mode == 'original'"
        @click="handleChange('original')"
      >
        {{ $t('player__sound_effect_mode_original') }}
      </base-btn>
      <base-btn
        min
        :outline="mode != 'effects'"
        :aria-pressed="mode == 'effects'"
        @click="handleChange('effects')"
      >
        {{ $t('player__sound_effect_mode_effects') }}
      </base-btn>
    </div>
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

const mode = computed(() => appSetting['player.soundEffect.mode'])

const handleChange = (nextMode) => {
  if (nextMode == mode.value) return
  updateSetting({ 'player.soundEffect.mode': nextMode })
}
</script>

<style lang="less" module>
.mode {
  padding: 15px 15px 0;
}

.options {
  display: flex;
  justify-content: center;
  gap: 10px;
}

.compact {
  flex: none;
  padding: 0;
}

.description {
  margin: 10px 0 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--color-font-label);
  text-align: center;
}
</style>
