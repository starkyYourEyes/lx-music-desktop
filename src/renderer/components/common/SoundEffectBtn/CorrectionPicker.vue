<template>
  <div :class="$style.picker" role="region" :aria-label="$t('player__sound_effect_correction')">
    <div :class="$style.head">
      <input
        ref="searchInput"
        :class="$style.search"
        type="search"
        data-field="search"
        :value="query"
        :placeholder="$t('player__sound_effect_correction_search')"
        @input="query = $event.target.value"
        @keydown.esc="emit('close')"
      >
      <base-btn min data-action="import-file" @click="emit('import')">{{ $t('player__sound_effect_correction_import_file') }}</base-btn>
      <button type="button" :class="$style.close" :aria-label="$t('btn_close')" @click="emit('close')">×</button>
    </div>
    <p v-if="status" :class="$style.status">{{ status }}</p>
    <p v-if="error" :class="$style.error" role="alert">{{ error }}</p>
    <ul v-if="results.length" :class="['scroll', $style.list]">
      <li v-for="item in results" :key="item.id">
        <button type="button" :class="$style.row" :data-headphone="item.id" @click="handlePick(item.id)">
          <span :class="$style.name">{{ item.name }}</span>
          <span :class="$style.source">{{ item.source }}</span>
        </button>
      </li>
    </ul>
    <template v-if="soundEffectState.corrections.length">
      <h4 :class="$style.subtitle">{{ $t('player__sound_effect_correction_saved') }}</h4>
      <ul :class="['scroll', $style.list]">
        <li v-for="item in soundEffectState.corrections" :key="item.id" :class="$style.saved">
          <button
            type="button"
            :class="[$style.row, { [$style.active]: item.id == soundEffectState.correction?.id }]"
            :aria-pressed="item.id == soundEffectState.correction?.id"
            @click="handleUse(item)"
          >
            <span :class="$style.name">{{ item.name }}</span>
          </button>
          <button
            type="button"
            :class="$style.remove"
            :data-remove-correction="item.id"
            :aria-label="`${$t('player__sound_effect_correction_remove')} ${item.name}`"
            @click="handleRemove(item)"
          >
            ×
          </button>
        </li>
      </ul>
    </template>
    <base-btn v-if="soundEffectState.correction" min :class="$style.detach" data-action="detach-correction" @click="handleDetach">{{ $t('player__sound_effect_correction_detach') }}</base-btn>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from '@common/utils/vueTools'
import { soundEffectState, setCorrection, removeCorrection, CORRECTION_LIMIT_ERROR } from '@renderer/core/soundEffect/state'
import { STATE_LIMITS } from '@common/soundEffect/types'
import { dialog } from '@renderer/plugins/Dialog'
import { loadAutoEqDatabase, searchHeadphones, getHeadphoneCorrection } from '@renderer/core/soundEffect/autoEqDatabase'
import { useI18n } from '@renderer/plugins/i18n'

const emit = defineEmits(['import', 'close'])

const t = useI18n()

const RESULT_LIMIT = 50

const searchInput = ref(null)
const query = ref('')
const loadState = ref('loading')
const error = ref('')

const results = computed(() => loadState.value == 'ready' ? searchHeadphones(query.value, RESULT_LIMIT) : [])

const status = computed(() => {
  switch (loadState.value) {
    case 'loading': return t('player__sound_effect_correction_loading')
    case 'failed': return t('player__sound_effect_correction_load_failed')
    default: return query.value.trim() && !results.value.length ? t('player__sound_effect_correction_no_results') : ''
  }
})

/** Applies a correction; stays open with a message when the saved list is full. */
const apply = correction => {
  error.value = ''
  try {
    setCorrection(correction)
  } catch (err) {
    if (err?.message != CORRECTION_LIMIT_ERROR) throw err
    error.value = t(CORRECTION_LIMIT_ERROR, { num: STATE_LIMITS.corrections })
    return
  }
  emit('close')
}

const handlePick = id => {
  apply(getHeadphoneCorrection(id))
}

// An imported file is gone once removed (database picks can simply be picked again), so ask first
const handleRemove = async item => {
  if (item.source == 'import') {
    const confirmed = await dialog.confirm({
      message: t('player__sound_effect_correction_remove_confirm', { name: item.name }),
      cancelButtonText: t('btn_cancel'),
      confirmButtonText: t('btn_confirm'),
    })
    if (!confirmed) return
  }
  removeCorrection(item.id)
}

const handleUse = correction => {
  apply(correction)
}

const handleDetach = () => {
  setCorrection(null)
  emit('close')
}

// The headphone database is only fetched once the picker opens
onMounted(() => {
  searchInput.value?.focus?.()
  loadAutoEqDatabase().then(() => {
    loadState.value = 'ready'
  }, () => {
    loadState.value = 'failed'
  })
})
</script>

<style lang="less" module>
.error {
  margin: 0;
  font-size: 12px;
  color: var(--color-button-font-danger, #d33);
}

.picker {
  display: flex;
  flex-flow: column nowrap;
  gap: 6px;
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid var(--color-primary-light-100-alpha-700);
  font-size: 12px;
}

.head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.search {
  flex: auto;
  min-width: 0;
  height: 24px;
  box-sizing: border-box;
  padding: 0 8px;
  font-size: 12px;
  color: var(--color-font);
  background-color: var(--color-content-background);
  border: 1px solid var(--color-primary-light-100-alpha-700);
  border-radius: 4px;
  outline: none;
  &:focus {
    border-color: var(--color-primary);
  }
}

.close,
.remove {
  flex: none;
  border: none;
  background: transparent;
  color: var(--color-font-label);
  font-size: 16px;
  line-height: 1;
  padding: 2px 6px;
  cursor: pointer;
  &:hover {
    color: var(--color-font);
  }
}

.status {
  margin: 0;
  color: var(--color-font-label);
}

.subtitle {
  margin: 4px 0 0;
  font-size: 12px;
  font-weight: normal;
  color: var(--color-font-label);
}

.list {
  margin: 0;
  padding: 0;
  list-style: none;
  max-height: 150px;
  overflow-y: auto;
}

.saved {
  display: flex;
  align-items: center;
}

.row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
  padding: 4px 6px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--color-font);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  &:hover {
    background-color: var(--color-primary-light-200-alpha-900);
  }
  &.active {
    color: var(--color-primary-font);
  }
}

.name {
  flex: auto;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.source {
  flex: none;
  color: var(--color-font-label);
}

.detach {
  align-self: flex-start;
}
</style>
