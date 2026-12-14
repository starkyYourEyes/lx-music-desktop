<template>
  <div :class="$style.wrapper">
    <div ref="barEl" :class="['scroll', $style.bar]" role="group" :aria-label="$t('player__sound_effect_scene_list')">
      <button
        v-for="scene in soundEffectState.scenes"
        :key="scene.id"
        type="button"
        :class="[$style.chip, { [$style.active]: scene.id == soundEffectState.activeSceneId }]"
        :aria-pressed="scene.id == soundEffectState.activeSceneId"
        :data-scene="scene.id"
        @click="handleSelect(scene.id)"
        v-on="scene.builtIn ? {} : { contextmenu: event => handleSceneMenu(event, scene) }"
      >
        {{ sceneLabel(scene) }}
      </button>
      <button type="button" :class="[$style.chip, $style.add]" aria-haspopup="menu" :aria-label="$t('player__sound_effect_scene_add')" @click="handleAddMenu">
        +
      </button>
    </div>
    <input
      v-if="editing"
      ref="nameInput"
      v-model="editing.value"
      :class="$style.nameInput"
      type="text"
      maxlength="20"
      :placeholder="$t('player__sound_effect_scene_name_placeholder')"
      @keyup.enter="commitName"
      @keyup.esc="editing = null"
      @blur="editing = null"
    >
    <p v-if="errorMessage" :class="$style.error" role="alert">{{ errorMessage }}</p>
    <Menu v-model="menuVisible" :menus="menus" :xy="menuXy" @menu-click="handleMenuClick" />
  </div>
</template>

<script setup>
import { computed, nextTick, ref } from '@common/utils/vueTools'
import Menu from '@renderer/components/base/Menu.vue'
import {
  soundEffectState,
  selectScene,
  saveSceneAs,
  overwriteScene,
  renameScene,
  deleteScene,
  exportScene,
  importScene,
  SCENE_EXPORT_ERROR,
  SCENE_LIMIT_ERROR,
} from '@renderer/core/soundEffect/state'
import { STATE_LIMITS } from '@common/soundEffect/types'
import { dialog } from '@renderer/plugins/Dialog'
import { useI18n } from '@renderer/plugins/i18n'
import { showSelectDialog, openSaveDir } from '@renderer/utils/ipc'
import { readFile, saveStrToFile } from '@common/utils/nodejs'

const t = useI18n()

const menuVisible = ref(false)
const menuXy = ref({ x: 0, y: 0 })
const menuTarget = ref(null)
const editing = ref(null)
const nameInput = ref(null)
const errorMessage = ref('')
const barEl = ref(null)

/** Characters a file name cannot hold on the supported systems */
const UNSAFE_FILE_CHARS = new Set(['\\', '/', ':', '*', '?', '"', '<', '>', '|'])
const safeFileName = name => Array.from(name, char => UNSAFE_FILE_CHARS.has(char) || char.charCodeAt(0) < 32 ? '_' : char).join('').trim() || 'scene'

const limitMessage = () => t(SCENE_LIMIT_ERROR, { num: STATE_LIMITS.scenes })

const activeUserScene = computed(() => {
  const scene = soundEffectState.scenes.find(item => item.id == soundEffectState.activeSceneId)
  return scene && !scene.builtIn ? scene : null
})

const sceneLabel = scene => {
  const name = scene.builtIn ? t(scene.name) : scene.name
  return scene.id == soundEffectState.activeSceneId && soundEffectState.isModified
    ? `${name}${t('player__sound_effect_scene_modified')}`
    : name
}

const menus = computed(() => menuTarget.value
  ? [
      { action: 'rename', name: t('player__sound_effect_scene_rename') },
      { action: 'overwrite', name: t('player__sound_effect_scene_overwrite') },
      { action: 'export', name: t('player__sound_effect_scene_export') },
      { action: 'delete', name: t('player__sound_effect_scene_delete') },
    ]
  : [
      { action: 'saveAs', name: t('player__sound_effect_scene_save_as') },
      // Saving the edits back into the custom scene they belong to
      ...activeUserScene.value && soundEffectState.isModified
        ? [{ action: 'overwriteActive', name: t('player__sound_effect_scene_overwrite_current', { name: activeUserScene.value.name }) }]
        : [],
      { action: 'import', name: t('player__sound_effect_scene_import') },
    ])

const handleSelect = id => {
  errorMessage.value = ''
  selectScene(id)
}

const openMenu = (x, y, target) => {
  errorMessage.value = ''
  menuTarget.value = target
  menuXy.value = { x, y }
  menuVisible.value = true
}

const handleSceneMenu = (event, scene) => {
  event.preventDefault?.()
  openMenu(event.clientX, event.clientY, scene)
}

const handleAddMenu = event => {
  const rect = event.currentTarget?.getBoundingClientRect?.()
  openMenu(rect ? rect.left : event.clientX, rect ? rect.bottom : event.clientY, null)
}

const startEditing = async(mode, id, value) => {
  editing.value = { mode, id, value }
  await nextTick()
  nameInput.value?.focus?.()
}

const commitName = () => {
  const current = editing.value
  editing.value = null
  const name = current?.value.trim().slice(0, 20)
  if (!name) return
  if (current.mode == 'rename') {
    renameScene(current.id, name)
    return
  }
  try {
    saveSceneAs(name)
  } catch (error) {
    if (error?.message != SCENE_LIMIT_ERROR) throw error
    errorMessage.value = limitMessage()
  }
}

const handleExport = async scene => {
  try {
    const result = await openSaveDir({
      title: t('player__sound_effect_scene_export'),
      defaultPath: `${safeFileName(scene.name)}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    })
    if (result.canceled || !result.filePath) return
    await saveStrToFile(result.filePath, exportScene(scene.id))
  } catch {
    errorMessage.value = t(SCENE_EXPORT_ERROR)
  }
}

const revealScene = async id => {
  await nextTick()
  const chips = barEl.value?.querySelectorAll?.('[data-scene]') ?? []
  Array.from(chips).find(chip => chip.dataset?.scene == id)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
}

const handleImport = async() => {
  const result = await showSelectDialog({
    title: t('player__sound_effect_scene_import'),
    properties: ['openFile'],
    filters: [
      { name: 'JSON', extensions: ['json'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  })
  if (result.canceled || !result.filePaths?.length) return
  let scene
  try {
    scene = importScene((await readFile(result.filePaths[0])).toString('utf8'))
  } catch (error) {
    errorMessage.value = error?.message == SCENE_LIMIT_ERROR ? limitMessage() : t('player__sound_effect_scene_import_invalid')
    return
  }
  selectScene(scene.id)
  void revealScene(scene.id)
}

const handleDelete = async scene => {
  const confirmed = await dialog.confirm({
    message: t('player__sound_effect_scene_remove_confirm', { name: scene.name }),
    confirmButtonText: t('btn_confirm'),
    cancelButtonText: t('btn_cancel'),
  })
  if (confirmed) deleteScene(scene.id)
}

const handleMenuClick = item => {
  menuVisible.value = false
  if (!item) return
  const scene = menuTarget.value
  switch (item.action) {
    case 'saveAs': void startEditing('save', null, ''); break
    case 'import': void handleImport(); break
    case 'rename': void startEditing('rename', scene.id, scene.name); break
    case 'overwrite': overwriteScene(scene.id); break
    case 'overwriteActive': if (activeUserScene.value) overwriteScene(activeUserScene.value.id); break
    case 'export': void handleExport(scene); break
    case 'delete': void handleDelete(scene); break
  }
}
</script>

<style lang="less" module>
.wrapper {
  position: relative;
  flex: auto;
  min-width: 0;
}

.bar {
  display: flex;
  flex-flow: row nowrap;
  gap: 6px;
  overflow-x: auto;
  overflow-y: hidden;
  padding: 4px 2px;
}

.chip {
  flex: none;
  border: 1px solid var(--color-primary-light-100-alpha-700);
  background: transparent;
  color: var(--color-font);
  border-radius: 12px;
  padding: 2px 10px;
  font-size: 12px;
  line-height: 1.5;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color .2s ease, color .2s ease;

  &:hover {
    background-color: var(--color-primary-light-200-alpha-900);
  }
  &.active {
    background-color: var(--color-primary);
    border-color: var(--color-primary);
    color: var(--color-primary-light-1000);
  }
  &.add {
    padding: 2px 9px;
    border-style: dashed;
  }
}

.nameInput {
  margin-top: 6px;
  width: 100%;
  box-sizing: border-box;
  padding: 3px 8px;
  font-size: 12px;
  border: 1px solid var(--color-primary-light-100-alpha-700);
  border-radius: 4px;
  background: transparent;
  color: var(--color-font);
  outline: none;
}

.error {
  margin: 6px 0 0;
  font-size: 12px;
  color: var(--color-button-font-danger, #d33);
}
</style>
