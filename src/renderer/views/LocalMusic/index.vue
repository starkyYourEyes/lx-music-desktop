<template>
  <div :class="$style.localMusic">
    <common-page-header :title="$t('local_music')" :note="localMusicList.length ? $t('local_music__count', { count: localMusicList.length }) : ''">
      <common-play-all-button v-if="localMusicList.length" :state="playState" @click="handlePlayAll" />
      <button v-if="localMusicDirs.length" type="button" class="icon-btn" :disabled="isScanningLocalMusic" :aria-label="$t('local_music__refresh')" @click="handleRefresh">
        <svg-icon name="ui-sync" :class="{ turning: isScanningLocalMusic }" />
      </button>
      <button type="button" class="icon-btn" :aria-label="$t('local_music__settings')" @click="handleOpenSetting">
        <svg-icon name="ui-settings" />
      </button>
    </common-page-header>
    <div v-if="localMusicList.length" :class="$style.list">
      <material-online-list
        :list="localMusicList"
        :page="1"
        :limit="localMusicList.length"
        :total="localMusicList.length"
        no-item=""
        source-tag
        direct-list-play
        local-music-upload
        :list-context-id="LOCAL_MUSIC_LIST_ID"
        @play-list="handlePlayList"
        @upload-webdav="handleUploadWebDAV"
      />
    </div>
    <common-empty-state v-else-if="isScanningLocalMusic" :class="$style.empty" loading :message="$t('local_music__scanning')" />
    <common-empty-state v-else-if="localMusicScanError" :class="$style.empty" icon="ui-warning" :message="$t('local_music__scan_error')" :detail="localMusicScanError">
      <button type="button" class="pill-btn" @click="handleRefresh"><svg-icon name="ui-sync" /><span>{{ $t('retry') }}</span></button>
    </common-empty-state>
    <common-empty-state
      v-else :class="$style.empty" icon="ui-music-folder"
      :message="$t(localMusicDirs.length ? 'local_music__empty' : 'local_music__no_folders')"
      :detail="$t(localMusicDirs.length ? 'local_music__empty_detail' : 'local_music__no_folders_detail')"
    >
      <button type="button" class="pill-btn" @click="handleOpenSetting">
        <svg-icon name="ui-settings" /><span>{{ $t(localMusicDirs.length ? 'local_music__settings' : 'local_music__add_folder') }}</span>
      </button>
    </common-empty-state>
  </div>
</template>

<script setup>
import { computed, onMounted } from '@common/utils/vueTools'
import { useRouter } from '@common/utils/vueRouter'
import { LIST_IDS } from '@common/constants'
import { normalizeLocalMusicDirs } from '@common/utils/localMusicSettings'
import { useI18n } from '@root/lang'
import { dialog } from '@renderer/plugins/Dialog'
import { playList, togglePlay } from '@renderer/core/player'
import { setTempList } from '@renderer/store/list/action'
import { getTempListPlayState } from '@renderer/store/player/listState'
import { appSetting } from '@renderer/store/setting'
import {
  loadLocalMusicList,
  uploadLocalMusicToWebDAV,
} from '@renderer/store/localMusic/action'
import {
  isScanningLocalMusic,
  LOCAL_MUSIC_LIST_ID,
  localMusicList,
  localMusicScanError,
} from '@renderer/store/localMusic/state'

const router = useRouter()
const t = useI18n()

const localMusicDirs = computed(() => normalizeLocalMusicDirs(appSetting['localMusic.dirs']))

const handleRefresh = async() => {
  try {
    await loadLocalMusicList(true)
  } catch (err) {
    // Without songs the page itself says it.
    if (localMusicList.length) void dialog(t('local_music__scan_failed', { message: err.message ?? err }))
  }
}

const handlePlayList = async(index) => {
  await setTempList(LOCAL_MUSIC_LIST_ID, [...localMusicList])
  playList(LIST_IDS.TEMP, index)
}

const playState = computed(() => getTempListPlayState(LOCAL_MUSIC_LIST_ID))
const handlePlayAll = () => {
  if (playState.value == 'none') void handlePlayList(0)
  else togglePlay()
}

const handleUploadWebDAV = async(index) => {
  const musicInfo = localMusicList[index]
  if (!musicInfo) return
  try {
    await uploadLocalMusicToWebDAV(musicInfo)
    void dialog(t('local_music__upload_success', { name: musicInfo.name }))
  } catch (err) {
    void dialog(t('local_music__upload_failed', { message: err.message ?? err }))
  }
}

const handleOpenSetting = () => {
  void router.push({
    path: '/setting',
    query: { name: 'SettingLocalMusic' },
  })
}

onMounted(() => {
  // The page shows what went wrong.
  void loadLocalMusicList().catch(() => {})
})
</script>

<style lang="less" module>
.localMusic {
  position: relative;
  height: 100%;
  overflow: hidden;
  display: flex;
  flex-flow: column nowrap;
}

.list {
  flex: auto;
  min-height: 0;
  position: relative;
}

.empty {
  flex: auto;
}
</style>
