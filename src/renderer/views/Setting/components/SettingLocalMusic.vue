<template lang="pug">
dt#local_music {{ $t('setting__local_music_webdav') }}
SettingGroup(:title="$t('local_music__folders')" title-id="local_music_dirs")
  SettingRow(:label="$t('local_music__scan_folders')" :description="localMusicDirs.length ? undefined : $t('local_music__no_folders')")
    template(#control)
      base-btn(min @click="handleAddLocalMusicDir") {{ $t('local_music__add_folder') }}
    template(v-if="localMusicDirs.length" #default)
      div(v-for="dir in localMusicDirs" :key="dir" :class="$style.dirItem")
        span.setting-path(:title="dir") {{ dir }}
        base-btn(min @click="handleRemoveLocalMusicDir(dir)") {{ $t('local_music__remove_folder') }}
SettingWebDAV
SettingGroup(:title="$t('local_music__webdav_source')" title-id="local_music_webdav")
  SettingRow(:label="$t('local_music__upload_dir')" :description="$t('local_music__webdav_tip')" label-for="setting_local_music_webdav_dir")
    template(#control)
      base-input(id="setting_local_music_webdav_dir" :class="$style.field" :model-value="appSetting['localMusic.webdavDir']" placeholder="local-music" @blur="handleLocalMusicWebDAVDirCommit" @submit="handleLocalMusicWebDAVDirCommit")
</template>

<script>
import { computed } from '@common/utils/vueTools'
import {
  normalizeLocalMusicDirs,
  normalizeLocalMusicWebDAVDir,
} from '@common/utils/localMusicSettings'
import { showSelectDialog } from '@renderer/utils/ipc'
import { appSetting, updateSetting } from '@renderer/store/setting'
import SettingWebDAV from './SettingWebDAV.vue'
import SettingGroup from './common/SettingGroup.vue'
import SettingRow from './common/SettingRow.vue'

export default {
  name: 'SettingLocalMusic',
  components: {
    SettingWebDAV,
    SettingGroup,
    SettingRow,
  },
  setup() {
    const localMusicDirs = computed(() => normalizeLocalMusicDirs(appSetting['localMusic.dirs']))

    const handleAddLocalMusicDir = async() => {
      const result = await showSelectDialog({
        properties: ['openDirectory', 'multiSelections'],
      })
      if (result.canceled || !result.filePaths?.length) return
      const dirs = Array.from(new Set([
        ...localMusicDirs.value,
        ...result.filePaths,
      ]))
      updateSetting({ 'localMusic.dirs': dirs })
    }

    const handleRemoveLocalMusicDir = (dir) => {
      updateSetting({
        'localMusic.dirs': localMusicDirs.value.filter(item => item != dir),
      })
    }

    // Blur also catches base-input's right-click paste, which fires no change event.
    const handleLocalMusicWebDAVDirCommit = (eventOrValue) => {
      const dir = normalizeLocalMusicWebDAVDir(typeof eventOrValue == 'string' ? eventOrValue : eventOrValue.target.value)
      if (dir === appSetting['localMusic.webdavDir']) return
      updateSetting({ 'localMusic.webdavDir': dir })
    }

    return {
      appSetting,
      localMusicDirs,
      handleAddLocalMusicDir,
      handleRemoveLocalMusicDir,
      handleLocalMusicWebDAVDirCommit,
    }
  },
}
</script>

<style lang="less" module>
.field {
  width: 320px;
  max-width: 100%;
  box-sizing: border-box;
}

.dirItem {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 4px 0;

  > :first-child {
    flex: 1 1 auto;
    min-width: 0;
  }
}
</style>
