<template>
  <div :class="$style.picker" role="region" :aria-label="$t('player__sound_effect_correction')" ignore-tip>
    <div :class="$style.head">
      <div :class="$style.search">
        <svg-icon name="ui-search" />
        <input
          ref="searchInput"
          type="search"
          data-field="search"
          :value="query"
          :placeholder="$t('player__sound_effect_correction_search')"
          @input="query = $event.target.value"
          @keydown.esc="handleEscape"
        >
      </div>
      <button type="button" class="tool-btn" data-action="import-file" @click="emit('import')">
        <svg-icon name="ui-import" />{{ $t('player__sound_effect_correction_import_file') }}
      </button>
      <button type="button" class="icon-btn" :aria-label="$t('btn_close')" @click="emit('close')">
        <svg-icon name="ui-close" />
      </button>
    </div>
    <p v-if="error" :class="$style.error" role="alert"><svg-icon name="ui-warning" />{{ error }}</p>
    <common-empty-state
      v-if="status" :class="$style.status" compact :loading="isLoading"
      :icon="loadState == 'failed' ? 'ui-warning' : isLoading ? 'ui-disc' : 'ui-headphones'" :message="status"
    />
    <ul v-if="results.length" :class="['scroll', $style.list]">
      <li v-for="item in results" :key="item.id">
        <button type="button" :class="$style.row" :data-headphone="item.id" @click="handlePick(item.id)">
          <span :class="$style.name">{{ item.name }}</span>
          <span :class="$style.source">{{ item.source }}</span>
        </button>
      </li>
    </ul>
    <template v-else-if="!query.trim() && soundEffectState.corrections.length">
      <h4 :class="$style.subtitle">{{ $t('player__sound_effect_correction_saved') }}</h4>
      <ul :class="['scroll', $style.list]">
        <li>
          <button type="button" :class="$style.row" :aria-pressed="!soundEffectState.correction" data-action="detach-correction" @click="handleDetach">
            <span :class="$style.mark"><svg-icon v-if="!soundEffectState.correction" name="ui-check" /></span>
            <span :class="$style.name">{{ $t('player__sound_effect_correction_detach') }}</span>
          </button>
        </li>
        <li v-for="item in soundEffectState.corrections" :key="item.id">
          <button type="button" :class="$style.row" :aria-pressed="item.id == soundEffectState.correction?.id" @click="handleUse(item)">
            <span :class="$style.mark"><svg-icon v-if="item.id == soundEffectState.correction?.id" name="ui-check" /></span>
            <span :class="$style.name">{{ item.name }}</span>
          </button>
          <button
            type="button"
            class="icon-btn"
            :data-remove-correction="item.id"
            :aria-label="`${$t('player__sound_effect_correction_remove')} ${item.name}`"
            @click="handleRemove(item)"
          >
            <svg-icon name="ui-trash" />
          </button>
        </li>
      </ul>
    </template>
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

const results = computed(() => loadState.value == 'ready' && query.value.trim() ? searchHeadphones(query.value, RESULT_LIMIT) : [])

const status = computed(() => {
  if (loadState.value == 'failed') return t('player__sound_effect_correction_load_failed')
  if (!query.value.trim()) return soundEffectState.corrections.length ? '' : t('player__sound_effect_correction_hint')
  if (loadState.value == 'loading') return t('player__sound_effect_correction_loading')
  return results.value.length ? '' : t('player__sound_effect_correction_no_results')
})

const isLoading = computed(() => loadState.value == 'loading' && !!query.value.trim())

// Escape closes the list, not the whole panel.
const handleEscape = event => {
  event.lx_handled = true
  emit('close')
}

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
@import './controls.less';

.picker {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  flex-flow: column nowrap;
  gap: 8px;
}

.head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
}

.search {
  position: relative;
  flex: auto;
  min-width: 0;

  > :global(.svg-icon) {
    position: absolute;
    left: 11px;
    top: 50%;
    width: 16px;
    height: 16px;
    margin-top: -8px;
    color: var(--color-font-label);
    pointer-events: none;
  }

  > input {
    .mixin-field();
    width: 100%;
    height: 34px;
    padding-left: 34px;

    // The cross that empties the field, in the colour of the text
    &::-webkit-search-cancel-button {
      appearance: none;
      width: 10px;
      height: 10px;
      background:
        linear-gradient(45deg, transparent calc(50% - 1px), currentColor calc(50% - .5px) calc(50% + .5px), transparent calc(50% + 1px)),
        linear-gradient(-45deg, transparent calc(50% - 1px), currentColor calc(50% - .5px) calc(50% + .5px), transparent calc(50% + 1px));
      cursor: pointer;
    }
  }
}

.error {
  .mixin-error();
  flex: none;
}

.status {
  flex: none;
}

.subtitle {
  flex: none;
  margin: 4px 0 -4px;
  padding: 0 12px;
  font-size: 13px;
  font-weight: normal;
  color: var(--color-font-label);
}

.list {
  flex: 1 1 0;
  min-height: 0;
  margin-right: -10px; // the scrollbar stands beside the rows
  padding-right: 10px;

  > li {
    display: flex;
    align-items: center;
    border-radius: @radius-control;

    &:hover {
      background-color: var(--color-fill);
    }
  }
}

.row {
  flex: auto;
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  height: 44px;
  padding: 0 12px;
  border: none;
  border-radius: @radius-control;
  font-size: 14px;
  text-align: left;
  color: var(--color-font);
  background-color: transparent;
  cursor: pointer;

  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: -2px;
  }

  &[aria-pressed="true"] {
    color: var(--color-accent-font);
  }
}

// Room for the tick of the one in use
.mark {
  flex: none;
  width: 18px;
  height: 18px;

  > :global(.svg-icon) {
    display: block;
    width: 100%;
    height: 100%;
  }
}

.name {
  flex: auto;
  min-width: 0;
  .mixin-ellipsis-1();
}

.source {
  flex: none;
  font-size: 13px;
  color: var(--color-font-label);
}
</style>
