<template>
  <material-modal
    :show="visible" :title="$t('list_profile__edit_title')" teleport="#view"
    width="44rem" max-width="90%" max-height="90%" @close="handleCancel"
  >
    <main class="modal-body scroll" :class="$style.main">
      <button type="button" :class="$style.cover" @click="handleSelectCover">
        <span :class="$style.picture"><common-cover-image :src="coverPreview" /></span>
        <span :class="$style.coverText"><svg-icon name="ui-pencil" />{{ $t('list_profile__select_cover') }}</span>
      </button>
      <div :class="$style.fields">
        <div :class="$style.label">
          <label for="list_profile_name">{{ $t('list_profile__name') }}</label>
          <span>{{ name.length }}/40</span>
        </div>
        <base-input
          id="list_profile_name" v-model="name" :class="$style.input" :trim="false" maxlength="40"
          :placeholder="$t('list_profile__name_placeholder')" @update:model-value="handleNameInput"
        />
        <div :class="$style.label">
          <label for="list_profile_description">{{ $t('list_profile__description') }}</label>
          <span>{{ description.length }}/1000</span>
        </div>
        <textarea
          id="list_profile_description" v-model="description" class="scroll" :class="$style.textarea"
          :maxlength="1000" :placeholder="$t('list_profile__description_placeholder')"
        />
      </div>
    </main>
    <template #footer>
      <p v-if="errorText" :class="$style.error" role="alert">{{ errorText }}</p>
      <button type="button" class="pill-btn" @click="handleCancel">{{ $t('btn_cancel') }}</button>
      <button type="button" class="pill-btn primary" :disabled="!canSubmit" @click="handleSubmit">{{ $t('btn_save') }}</button>
    </template>
  </material-modal>
</template>

<script>
import { computed, ref, watch } from '@common/utils/vueTools'
import { showSelectDialog } from '@renderer/utils/ipc'
import { getErrorMessage } from '@renderer/utils/errorMessage'
import { buildCoverUrl } from '../utils'

const imageFilters = [
  {
    name: 'Image File',
    extensions: ['jpg', 'jpeg', 'jfif', 'pjpeg', 'pjp', 'png', 'apng', 'avif', 'gif', 'svg', 'webp', 'bmp'],
  },
]

export default {
  name: 'ListProfileEditModal',
  props: {
    visible: {
      type: Boolean,
      default: false,
    },
    listInfo: {
      type: Object,
      default: null,
    },
    profile: {
      type: Object,
      default: () => ({}),
    },
    /** What the list shows as long as no picture has been chosen for it. */
    cover: {
      type: String,
      default: '',
    },
  },
  emits: ['update:visible', 'submit'],
  setup(props, { emit }) {
    const name = ref('')
    const description = ref('')
    const coverUrl = ref('')
    const coverPreview = computed(() => buildCoverUrl(coverUrl.value) || props.cover)
    const isSaving = ref(false)
    const errorText = ref('')
    const canSubmit = computed(() => name.value.trim().length > 0 && !isSaving.value)

    const initForm = () => {
      name.value = (props.listInfo?.name ?? '').substring(0, 40)
      description.value = (props.profile?.description ?? '').substring(0, 1000)
      coverUrl.value = props.profile?.coverUrl ?? ''
      isSaving.value = false
      errorText.value = ''
    }

    watch(() => props.visible, visible => {
      if (visible) initForm()
    })

    const handleSelectCover = async() => {
      const result = await showSelectDialog({
        title: window.i18n.t('list_profile__select_cover'),
        properties: ['openFile'],
        filters: imageFilters,
      })
      if (result.canceled || !result.filePaths.length) return
      coverUrl.value = result.filePaths[0]
    }

    const handleCancel = () => {
      if (isSaving.value) return
      emit('update:visible', false)
    }

    const handleNameInput = value => {
      if (value.length <= 40) return
      name.value = value.substring(0, 40)
    }

    const handleSubmit = async() => {
      const nextName = name.value.trim()
      if (!nextName || isSaving.value) return
      isSaving.value = true
      errorText.value = ''
      try {
        await new Promise((resolve, reject) => {
          emit('submit', {
            name: nextName.substring(0, 40),
            profile: {
              description: description.value.substring(0, 1000).trim(),
              coverUrl: coverUrl.value,
            },
            resolve,
            reject,
          })
        })
        emit('update:visible', false)
      } catch (error) {
        errorText.value = window.i18n.t('list_profile__save_failed', { message: getErrorMessage(error) })
      } finally {
        isSaving.value = false
      }
    }

    return {
      name,
      description,
      coverPreview,
      canSubmit,
      errorText,
      handleCancel,
      handleNameInput,
      handleSelectCover,
      handleSubmit,
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.main {
  display: grid;
  grid-template-columns: 12rem minmax(0, 1fr);
  gap: 24px;
}

.cover {
  align-self: start;
  padding: 0;
  border: none;
  border-radius: @radius-cover;
  color: var(--color-font-label);
  background-color: transparent;
  cursor: pointer;

  &:hover {
    color: var(--color-font);
  }

  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 4px;
  }
}

.picture {
  display: grid;
  place-items: center;
  aspect-ratio: 1;
  overflow: hidden;
  border-radius: @radius-cover;
  background-color: var(--color-fill-strong);
  box-shadow: var(--shadow-soft);

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  > :global(.svg-icon) {
    width: 34%;
    height: 34%;
  }
}

.coverText {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  font-size: 13px;

  :global(.svg-icon) {
    width: 16px;
    height: 16px;
  }
}

.fields {
  min-width: 0;
  display: flex;
  flex-flow: column nowrap;
}

.label {
  flex: none;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 4px;
  font-size: 13px;

  span {
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: var(--color-font-label);
  }
}

.input {
  flex: none;
  box-sizing: border-box;
  width: 100%;
  height: 36px;
  margin-bottom: 14px;
  padding: 0 12px;
  font-size: 14px;
}

// In the look of the text field above it
.textarea {
  flex: auto;
  box-sizing: border-box;
  width: 100%;
  min-height: 130px;
  padding: 8px 12px;
  resize: none;
  border: none;
  outline: none;
  border-radius: @form-radius;
  font-family: inherit;
  font-size: 14px;
  line-height: 1.6;
  color: var(--color-button-font);
  background-color: var(--color-primary-background);
  box-shadow: inset 0 0 0 1px var(--color-line);

  &:hover {
    box-shadow: inset 0 0 0 1px var(--color-line-strong);
  }
  &:focus {
    box-shadow: inset 0 0 0 1px var(--color-accent);
  }
}

.error {
  flex: 1 1 200px;
  min-width: 0;
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

@media (max-height: 640px) {
  .main {
    grid-template-columns: 9rem minmax(0, 1fr);
  }
  .textarea {
    min-height: 88px;
  }
}
</style>
