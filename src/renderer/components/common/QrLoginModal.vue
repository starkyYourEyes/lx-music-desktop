<template>
  <material-modal :show="show" :title="title" teleport="#view" width="22rem" max-height="96%" bg-close @close="emit('close')">
    <main class="modal-body scroll" :class="$style.main">
      <p class="tip">{{ instruction }}</p>
      <div :class="$style.code">
        <img v-if="shownCode" :src="shownCode" alt="" draggable="false" @load="emit('qr-load', $event)">
        <svg-icon v-else :name="loading ? 'ui-disc' : 'ui-warning'" :class="{ turning: loading }" />
      </div>
      <p role="status">{{ status }}</p>
    </main>
    <template #footer>
      <button type="button" class="pill-btn" :class="$style.refresh" :disabled="loading" @click="emit('refresh')">
        <svg-icon name="ui-sync" />
        <span>{{ $t('qr_login__refresh') }}</span>
      </button>
    </template>
  </material-modal>
</template>

<script setup lang="ts">
import { ref, watch } from '@common/utils/vueTools'

const props = defineProps<{
  show: boolean
  title: string
  /** Which app to scan with. */
  instruction: string
  /** The picture of the code, empty while there is none. */
  code: string
  /** How far the login has come. */
  status: string
  loading: boolean
}>()

const emit = defineEmits<{
  close: []
  refresh: []
  /** The code can be seen. Carries the load event of its picture. */
  'qr-load': [event: Event]
}>()

// A login that ends takes the code away at once, while the dialog is still fading out.
const shownCode = ref('')
watch(() => props.code, code => {
  if (props.show) shownCode.value = code
}, { immediate: true })
watch(() => props.show, show => {
  if (show) shownCode.value = props.code
})
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.main {
  display: flex;
  flex-flow: column nowrap;
  font-size: 14px;

  > * {
    flex: none;
  }
}

.code {
  align-self: center;
  display: grid;
  place-items: center;
  width: 212px;
  height: 212px;
  margin: 16px 0 10px;
  overflow: hidden;
  border-radius: @radius-control;
  color: #6b706e;
  background-color: #fff; // a scanner needs dark on light, in every theme
  box-shadow: inset 0 0 0 1px var(--color-line);

  img {
    width: 100%;
    height: 100%;
  }

  > :global(.svg-icon) {
    width: 32px;
    height: 32px;
  }

  + p {
    min-height: 1.6em;
    text-align: center;
  }
}

// Under the code, like everything else in here
.refresh {
  margin: 0 auto;
}

// The whole code has to be in view: nobody scans a part of it.
@media (max-height: 640px) {
  .code {
    width: 172px;
    height: 172px;
    margin: 10px 0 6px;
  }
}
</style>
