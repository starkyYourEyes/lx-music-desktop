<template>
  <material-modal
    :show="props.modelValue" :title="$t('songlist__import_input_title')" teleport="#view" width="38rem" max-width="90%" max-height="90%"
    @close="emit('update:model-value', $event)" @after-enter="$refs.input.focus()"
  >
    <main class="modal-body scroll">
      <div :class="$style.form">
        <base-selection v-model="source" :list="sourceList" item-key="id" item-name="name" />
        <base-input
          ref="input"
          v-model.trim="text"
          class="ignore-esc" :class="$style.input"
          :placeholder="$t('songlist__import_input_tip')"
          @submit="handleSubmit" @keydown.esc="$event.isComposing || emit('update:model-value', false)"
        />
      </div>
      <ul :class="$style.tips">
        <li>{{ $t('songlist__import_input_tip_1') }}</li>
        <li>{{ $t('songlist__import_input_tip_2') }}</li>
        <li>{{ $t('songlist__import_input_tip_3') }}</li>
        <li>
          {{ $t('songlist__import_input_tip_4') }}
          <span
            class="hover underline"
            :aria-label="projectIdentity.repositoryUrl + '#readme'"
            @click="openUrl(projectIdentity.repositoryUrl + '#readme')"
          >项目说明</span>
        </li>
      </ul>
    </main>
    <template #footer>
      <button type="button" class="pill-btn" @click="emit('update:model-value', false)">{{ $t('btn_cancel') }}</button>
      <button type="button" class="pill-btn primary" :disabled="!text" @click="handleSubmit">{{ $t('songlist__import_input_btn_confirm') }}</button>
    </template>
  </material-modal>
</template>

<script setup>
import { sourceNames } from '@renderer/store'
import { openSongListInputInfo, sources } from '@renderer/store/songList/state'
import { setOpenSongListInputInfo } from '@renderer/store/songList/action'
import { computed, ref, watch } from '@common/utils/vueTools'
import { useRoute, useRouter } from '@common/utils/vueRouter'
import { openUrl } from '@common/utils/electron'
import { PROJECT_IDENTITY } from '@common/projectIdentity'

// A shared link says which platform it is from, an ID does not.
const LINK_HOSTS = { '163.com': 'wy', '163cn.tv': 'wy', 'y.qq.com': 'tx', 'kugou.com': 'kg', 'kuwo.cn': 'kw', 'migu.cn': 'mg' }
const getLinkSource = text => LINK_HOSTS[/\b(?:163\.com|163cn\.tv|y\.qq\.com|kugou\.com|kuwo\.cn|migu\.cn)\b/i.exec(text)?.[0].toLowerCase()]

const props = defineProps({
  modelValue: Boolean,
})

const emit = defineEmits(['update:model-value'])

const router = useRouter()
const route = useRoute()
const text = ref('')
const source = ref('')
const sourceList = computed(() => sources.map(id => ({ id, name: sourceNames.value[id] })))
const projectIdentity = PROJECT_IDENTITY

watch(() => props.modelValue, (visible) => {
  if (!visible || text.value) return // what was typed last time is still there, and so is its platform
  // Many pages beside the sidebar are not about a single platform.
  source.value = [openSongListInputInfo.source, route.query.source].find(id => sources.includes(id)) ?? sources[0]
})
watch(text, text => {
  const linkSource = getLinkSource(text)
  if (linkSource) source.value = linkSource
})

const handleSubmit = () => {
  if (!text.value.length) return
  setOpenSongListInputInfo(text.value, source.value)
  void router[route.path == '/songList/detail' ? 'replace' : 'push']({
    path: '/songList/detail',
    query: {
      source: source.value,
      id: text.value,
      refresh: 'true',
    },
  })
  text.value = ''
  // The keyboard goes on in the playlist and not on the button that opened the dialog, where space would open it again.
  document.activeElement?.blur()
  emit('update:model-value', false)
}

</script>

<style lang="less" module>
.form {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 2px 0 14px;
}

.input {
  flex: auto;
  min-width: 0;
  height: 34px;
  padding: 0 12px;
  font-size: 14px;
}

.tips {
  list-style: disc;
  padding-left: 18px;
  font-size: 13px;
  color: var(--color-font-label);
}
</style>
