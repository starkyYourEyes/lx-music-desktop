<template>
  <div :class="$style.wrapper">
    <div :class="$style.line">
      <div
        ref="barEl" :class="[$style.bar, { [$style.hidden]: editing }]" role="group"
        :aria-label="$t('player__sound_effect_scene_list')" ignore-tip @wheel="handleWheel"
      >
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
      </div>
      <input
        v-if="editing"
        ref="nameInput"
        v-model="editing.value"
        :class="$style.nameInput"
        type="text"
        maxlength="20"
        :placeholder="$t('player__sound_effect_scene_name_placeholder')"
        @keydown="handleNameKey"
        @blur="editing = null"
      >
      <button type="button" class="icon-btn" aria-haspopup="menu" :aria-label="$t('player__sound_effect_scene_add')" @click="handleAddMenu">
        <svg-icon name="ui-plus" />
      </button>
    </div>
    <p v-if="errorMessage" :class="$style.error" role="alert"><svg-icon name="ui-warning" />{{ errorMessage }}</p>
    <Menu v-model="menuVisible" :menus="menus" :xy="menuXy" @menu-click="handleMenuClick" />
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, ref } from '@common/utils/vueTools'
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
  void revealScene(id)
}

// The scenes lie side by side, and most mouse wheels only turn up and down.
const handleWheel = event => {
  if (!event.deltaX) event.currentTarget.scrollLeft += event.deltaY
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

// Escape ends the naming, not the whole panel. An input method uses both keys as well.
const handleNameKey = event => {
  if (event.isComposing) return
  if (event.key == 'Enter') commitName()
  else if (event.key == 'Escape') {
    event.lx_handled = true
    editing.value = null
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

onMounted(() => { void revealScene(soundEffectState.activeSceneId) })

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
@import './controls.less';

.wrapper {
  flex: auto;
  min-width: 0;
  padding-left: 10px;
  border-left: 1px solid var(--color-line);
}

.line {
  display: flex;
  flex-flow: row nowrap;
  align-items: center;
  gap: 2px;
}

// The scenes fade out at both ends, where there may be more of them.
.bar {
  flex: auto;
  min-width: 0;
  display: flex;
  flex-flow: row nowrap;
  gap: 2px;
  margin-left: -8px;
  padding: 0 24px 0 8px;
  overflow: auto hidden;
  scroll-padding: 0 48px;
  scrollbar-width: none;
  mask-image: linear-gradient(to right, transparent, #000 8px, #000 calc(100% - 24px), transparent);

  &.hidden {
    display: none;
  }
}

.chip {
  .mixin-tag();

  &.active {
    font-weight: 550;
    color: var(--color-on-accent);
    background-color: var(--color-accent);
  }
}

.nameInput {
  .mixin-field();
  flex: auto;
  min-width: 0;
}

.error {
  .mixin-error();
  padding-top: 6px;
}
</style>
