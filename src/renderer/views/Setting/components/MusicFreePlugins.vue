<template>
  <div :class="$style.plugins">
    <p>{{ $t('mf__trust') }}</p>
    <div :class="$style.row">
      <input v-model="alias" maxlength="80" :placeholder="$t('mf__alias')" :aria-label="$t('mf__alias')">
      <base-btn min :disabled="busy" @click="install(false)">{{ $t('user_api__btn_import') }}</base-btn>
    </div>
    <form :class="$style.row" @submit.prevent="install(true)">
      <input v-model="url" type="url" placeholder="https://…/plugin.js" :aria-label="$t('mf__url')" required>
      <base-btn min type="submit" :disabled="busy || !url.trim()">{{ $t('user_api__btn_import_online') }}</base-btn>
    </form>
    <p v-if="busy || error" role="status">{{ error || $t('loading') }}</p>
    <div v-for="plugin in plugins" :key="plugin.id" :class="[$style.row, $style.plugin]">
      <div :class="$style.name">
        <strong>{{ plugin.alias }}</strong> {{ plugin.version }}
        <p>{{ [plugin.alias != plugin.platform && plugin.platform, plugin.author].filter(Boolean).join(' · ') }}</p>
      </div>
      <base-btn v-if="plugin.sourceUrl" min :disabled="busy" :title="plugin.sourceUrl" @click="change(plugin, 'update')">{{ $t('user_api__github_repo_update') }}</base-btn>
      <base-btn min outline :disabled="busy" @click="change(plugin, 'local')">{{ $t('mf__local_update') }}</base-btn>
      <base-btn v-if="plugin.backup" min outline :disabled="busy" @click="change(plugin, 'restore')">{{ $t('mf__restore') }}</base-btn>
      <base-btn min outline :disabled="busy" @click="change(plugin, 'remove')">{{ $t('user_api__btn_remove') }}</base-btn>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, shallowRef } from '@common/utils/vueTools'
import type { PluginInfo } from '@common/musicFree'
import { musicFree } from '@renderer/utils/ipc'
import { dialog } from '@renderer/plugins/Dialog'
import { useI18n } from '@renderer/plugins/i18n'

const t = useI18n()
const plugins = shallowRef<PluginInfo[]>([])
const busy = ref(false)
const error = ref('')
const alias = ref('')
const url = ref('')

const refresh = async(task: () => Promise<PluginInfo[]>) => {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    plugins.value = await task()
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally { busy.value = false }
}

const install = async(online: boolean) => {
  const count = plugins.value.length
  await refresh(async() => musicFree('install', { alias: alias.value.trim(), ...(online && { url: url.value.trim() }) }))
  if (plugins.value.length > count) {
    alias.value = ''
    url.value = ''
  }
}

const change = async(plugin: PluginInfo, action: 'update' | 'local' | 'restore' | 'remove') => {
  const { id } = plugin
  if (action == 'remove' && !await dialog.confirm(t('list__remove_tip', { name: plugin.alias }))) return
  if (action == 'update' && !await dialog.confirm(t('mf__update_confirm', { url: plugin.sourceUrl }))) return
  await refresh(async() => action == 'local' ? musicFree('update', { id, local: true }) : musicFree(action, { id }))
}

void refresh(async() => musicFree('list', undefined))
</script>

<style lang="less" module>
.plugins {
  max-width: 680px;
  line-height: 1.5;
  p {
    font-size: 12px;
    color: var(--color-500);
    overflow-wrap: anywhere;
  }
}
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin: 10px 0;
  input {
    flex: 1 1 180px;
    min-width: 0;
    height: 28px;
    border: 1px solid var(--color-300);
    border-radius: 4px;
    background: transparent;
    padding: 0 8px;
    color: var(--color-font);
    font: inherit;
  }
}
.plugin {
  border-top: 1px solid var(--color-200);
  padding-top: 10px;
}
.name {
  flex: 1 1 120px;
  overflow-wrap: anywhere;
}
</style>
