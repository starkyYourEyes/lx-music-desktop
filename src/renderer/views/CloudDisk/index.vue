<template>
  <div :class="$style.cloudDisk" @click="handleContainerClick">
    <common-page-header :title="$t('cloud_disk')" :note="musicCount ? $t('local_music__count', { count: musicCount }) : ''">
      <common-play-all-button v-if="musicCount" :state="playState" @click="handlePlayAll" />
      <button type="button" class="icon-btn" :disabled="isRefreshing" :aria-label="$t('lists__refresh_webdav')" @click="handleRefresh">
        <svg-icon name="ui-sync" :class="{ turning: isRefreshing }" />
      </button>
      <button type="button" class="icon-btn" :aria-label="$t('cloud_disk__settings')" @click="handleOpenSetting">
        <svg-icon name="ui-settings" />
      </button>
    </common-page-header>
    <!-- Until the songs are counted the list stands for itself. -->
    <MusicList v-if="musicCount !== 0" ref="musicList" :list-id="webDAVList.id" @show-menu="handleShowMenu" />
    <common-empty-state v-else-if="isRefreshing" :class="$style.empty" loading :message="$t('list__loading')" />
    <common-empty-state v-else-if="!isConfigured" :class="$style.empty" icon="ui-cloud" :message="$t('cloud_disk__not_connected')" :detail="$t('cloud_disk__not_connected_detail')">
      <button type="button" class="pill-btn" @click="handleOpenSetting"><svg-icon name="ui-settings" /><span>{{ $t('cloud_disk__connect') }}</span></button>
    </common-empty-state>
    <common-empty-state v-else-if="refreshError" :class="$style.empty" icon="ui-warning" :message="$t('cloud_disk__refresh_error')" :detail="refreshError">
      <button type="button" class="pill-btn" @click="handleRefresh"><svg-icon name="ui-sync" /><span>{{ $t('retry') }}</span></button>
    </common-empty-state>
    <common-empty-state v-else :class="$style.empty" icon="ui-cloud" :message="$t('cloud_disk__empty')" :detail="$t('cloud_disk__empty_detail')" />
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from '@common/utils/vueTools'
import { useRouter } from '@common/utils/vueRouter'
import { useI18n } from '@renderer/plugins/i18n'
import { dialog } from '@renderer/plugins/Dialog'
import { playList, togglePlay } from '@renderer/core/player'
import { getListMusics, refreshWebDAVList } from '@renderer/store/list/action'
import { fetchingListStatus, webDAVList } from '@renderer/store/list/state'
import { getListPlayState } from '@renderer/store/player/listState'
import { getWebDAVCredentialStatus } from '@renderer/utils/ipc'
import { getErrorMessage } from '@renderer/utils/errorMessage'
import MusicList from '@renderer/views/List/MusicList/index.vue'

const router = useRouter()
const t = useI18n()

const musicList = ref(null)
// Only the count is shown here; MusicList renders the songs, so no second copy of the list is kept.
const musicCount = ref(null)
const isConfigured = ref(true)
const refreshError = ref('')
const isRefreshing = computed(() => !!fetchingListStatus[webDAVList.id])

const updateList = async() => {
  const { length } = await getListMusics(webDAVList.id)
  if (!length) isConfigured.value = await getWebDAVCredentialStatus().then(({ configured }) => configured, () => true)
  musicCount.value = length
}

// The refresh announces the new list through myListUpdate, which updates the count.
const handleRefresh = async() => {
  refreshError.value = ''
  try {
    await refreshWebDAVList()
  } catch (error) {
    refreshError.value = getErrorMessage(error)
    // Without songs the page itself says it.
    if (musicCount.value) void dialog(t('cloud_disk__refresh_failed', { message: refreshError.value }))
  }
}

const playState = computed(() => getListPlayState(webDAVList.id))
const handlePlayAll = () => {
  if (playState.value == 'none') playList(webDAVList.id, 0)
  else togglePlay()
}

const handleOpenSetting = () => {
  void router.push({
    path: '/setting',
    query: { name: 'SettingLocalMusic' },
  })
}

const handleShowMenu = () => {}

const handleContainerClick = () => {
  musicList.value?.handleMenuClick()
}

const handleMyListUpdate = (ids) => {
  if (!ids.includes(webDAVList.id)) return
  void updateList()
}

onMounted(() => {
  void updateList()
  window.app_event.on('myListUpdate', handleMyListUpdate)
})

onBeforeUnmount(() => {
  window.app_event.off('myListUpdate', handleMyListUpdate)
})
</script>

<style lang="less" module>
.cloudDisk {
  position: relative;
  height: 100%;
  overflow: hidden;
  display: flex;
  flex-flow: column nowrap;
}

.empty {
  flex: auto;
}
</style>
