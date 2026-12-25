<template>
  <material-modal :show="modelValue" :title="$t('setting__dislike_list_title')" width="42rem" height="max(80%, min(94%, 25rem))" max-height="94%" teleport="#view" @close="handleClose">
    <main class="modal-body scroll" :class="$style.main">
      <p>{{ $t('setting__dislike_list_intro') }}</p>
      <dl :class="$style.rules">
        <template v-for="rule in ['both', 'song', 'singer']" :key="rule">
          <dt>{{ $t(`setting__dislike_list_example_${rule}`) }}</dt>
          <dd>{{ $t(`setting__dislike_list_rule_${rule}`) }}</dd>
        </template>
      </dl>
      <textarea v-model="rules" class="scroll" :class="$style.textarea" spellcheck="false" :aria-label="$t('setting__dislike_list_title')" ignore-tip />
      <p class="tip">{{ $t('setting__dislike_list_at') }}</p>
    </main>
    <template #footer>
      <button type="button" class="pill-btn" @click="handleClose">{{ $t('btn_cancel') }}</button>
      <button type="button" class="pill-btn primary" @click="handleSave">{{ $t('btn_save') }}</button>
    </template>
  </material-modal>
</template>

<script>
import { watch, ref } from '@common/utils/vueTools'
import { overwirteDislikeInfo } from '@renderer/core/dislikeList'
import { dislikeInfo } from '@renderer/store/dislikeList'

export default {
  props: {
    modelValue: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const rules = ref('')

    const handleClose = () => {
      emit('update:modelValue', false)
    }
    const handleSave = async() => {
      if (rules.value.trim() != dislikeInfo.rules.trim()) {
        await overwirteDislikeInfo(rules.value)
      }
      handleClose()
    }

    watch(() => props.modelValue, (visible) => {
      if (!visible) return
      rules.value = dislikeInfo.rules.length ? dislikeInfo.rules + '\n' : dislikeInfo.rules
    })

    return {
      rules,
      handleClose,
      handleSave,
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.main {
  display: flex;
  flex-flow: column nowrap;
  gap: 12px;
  font-size: 14px;

  > * {
    flex: none;
  }

  > :global(.tip) {
    font-size: 13px;
  }
}

.rules {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 6px 14px;
  align-items: center;
  font-size: 13.5px;

  dt {
    justify-self: start;
    padding: 1px 8px;
    border-radius: 6px;
    background-color: var(--color-fill);
  }
  dd {
    color: var(--color-font-label);
  }
}

.main > .textarea {
  flex: 1 0 76px;
  box-sizing: border-box;
  padding: 10px 12px;
  border: none;
  border-radius: @radius-control;
  outline: none;
  font-family: inherit;
  font-size: 14px;
  line-height: 1.7;
  resize: none;
  background-color: var(--color-fill);
  box-shadow: inset 0 0 0 1px var(--color-line);

  &:hover {
    box-shadow: inset 0 0 0 1px var(--color-line-strong);
  }
  &:focus {
    box-shadow: inset 0 0 0 1px var(--color-accent);
  }
}
</style>
