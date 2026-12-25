<template>
  <recommend-layout
    ref="page"
    :title="isExploreMode ? '更多推荐' : $t('netease_recommend')"
    :note="note"
    refresh-label="刷新推荐内容"
    :refreshing="isLoadingPlaylists"
    :error="contentStatus == 'ready' && playlistLoadError ? '推荐内容刷新失败，下面是上次的内容' : ''"
    :notice="notice"
    @refresh="handleRefresh"
    @dismiss="notice = ''"
  >
    <template #actions>
      <button v-if="!neteaseIsLoggedIn && isNeteaseAccountInited" type="button" class="pill-btn primary" @click="handleShowNeteaseLogin">
        <svg-icon name="ui-user" />
        <span>登录网易云音乐</span>
      </button>
    </template>

    <feature-cards
      v-if="!isExploreMode"
      :cards="specialCards"
      :is-card-playing="isCardPlaying"
      :is-card-loading="isCardLoading"
      :get-card-play-label="getCardPlayLabel"
      @open="withoutNotice(handleOpenCard, $event)"
      @toggle-play="withoutNotice(handleToggleCardPlay, $event)"
    />

    <common-empty-state v-if="contentStatus == 'loading'" message="正在加载推荐内容" loading />
    <common-empty-state v-else-if="contentStatus == 'failed'" icon="ui-warning" message="推荐内容加载失败" :detail="playlistLoadError">
      <button type="button" class="pill-btn" @click="handleRefresh"><svg-icon name="ui-sync" /><span>{{ $t('retry') }}</span></button>
    </common-empty-state>
    <common-empty-state v-else-if="contentStatus == 'empty'" message="暂时没有推荐内容">
      <button type="button" class="pill-btn" @click="handleRefresh"><svg-icon name="ui-sync" /><span>重新获取</span></button>
    </common-empty-state>

    <ul v-else-if="isExploreMode" :class="$style.playlists">
      <li v-for="playlist in displayedPlaylists" :key="playlist.id">
        <playlist-card :playlist="playlist" :desc="playlist.desc || playlist.author" :count="playlist.play_count" />
      </li>
    </ul>

    <template v-else>
      <template v-for="section in homeSectionOrder" :key="section">
        <common-cover-shelf v-if="section == 'radarPlaylists'" title="雷达歌单" desc="从你的听歌偏好延展出的专属歌单" :count="homeRadarPlaylists.length">
          <playlist-card v-for="playlist in homeRadarPlaylists" :key="playlist.id" :playlist="playlist" :desc="playlist.desc || playlist.author" :count="playlist.play_count" />
        </common-cover-shelf>

        <song-section
          v-else-if="section == 'styleSongs'"
          :title="homeStyleSongsTitle"
          desc="从最近偏好里延展出的宝藏旋律"
          :songs="homeStyleSongs"
          :loading="styleSongsRefresh.isRefreshing.value"
          :error="styleSongsRefresh.refreshError.value"
          refresh-label="刷新风格推荐歌曲"
          :playing="isStyleSongsPlaying()"
          :is-song-current="isStyleSongCurrent"
          @refresh="styleSongsRefresh.refresh"
          @play-all="handleToggleStyleSongs"
          @play="handlePlayStyleSongs"
        />

        <common-cover-shelf v-else-if="section == 'dailySongCategories'" title="风格日推" desc="按你选择的标签生成的每日歌单" :count="homeDailySongCategoryPlaylists.length">
          <template #actions>
            <button type="button" class="icon-btn" aria-label="设置风格日推标签" @click="handleOpenRecommendSetting"><svg-icon name="ui-settings" /></button>
          </template>
          <playlist-card v-for="playlist in homeDailySongCategoryPlaylists" :key="playlist.id" :playlist="playlist" :desc="playlist.desc || playlist.author" :count="playlist.play_count" />
        </common-cover-shelf>

        <song-section
          v-else-if="section == 'similarSongs'"
          title="红心相似歌曲"
          desc="从你的偏好里挑出的相近旋律"
          :songs="homeSimilarSongs"
          :loading="similarSongsRefresh.isRefreshing.value"
          :error="similarSongsRefresh.refreshError.value"
          refresh-label="刷新红心相似歌曲"
          :playing="isHomeSongsPlaying()"
          :is-song-current="isHomeSongCurrent"
          @refresh="similarSongsRefresh.refresh"
          @play-all="handleToggleHomeSongs"
          @play="handlePlayHomeSongs"
        />

        <common-cover-shelf
          v-else-if="section == 'recommendPlaylists'"
          :ref="setRecommendShelf"
          title="推荐歌单"
          desc="今天更适合继续听这些"
          :count="shownRecommendPlaylists.length"
          :loading="recommendPlaylistsRefresh.isRefreshing.value"
          :error="recommendPlaylistsRefresh.refreshError.value"
          refresh-label="刷新推荐歌单"
          @refresh="handleRefreshRecommendPlaylists"
        >
          <template #actions>
            <button type="button" class="tool-btn" @click="handleShowAll"><span>查看全部</span></button>
          </template>
          <playlist-card v-for="playlist in shownRecommendPlaylists" :key="playlist.id" :playlist="playlist" :desc="playlist.desc || playlist.author" :count="playlist.play_count" />
        </common-cover-shelf>

        <charts-section v-else-if="section == 'charts'" :charts="homeCharts" @open="handleOpenChart" />
      </template>
    </template>

    <common-qr-login-modal
      :show="showNeteaseLoginPanel && !neteaseIsLoggedIn"
      title="登录网易云音乐"
      instruction="请使用网易云音乐 App 扫码，并在手机上确认"
      :code="neteaseQrImg"
      :status="neteaseQrStatusText"
      :loading="isCreatingNeteaseQr"
      @close="handleCloseNeteaseLogin"
      @refresh="handleCreateNeteaseLoginQr"
    />
  </recommend-layout>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from '@common/utils/vueTools'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from '@common/utils/vueRouter'
import { initNeteaseAccount, isLoggedIn as neteaseIsLoggedIn, isNeteaseAccountInited, profile as neteaseProfile } from '@renderer/store/netease'
import { appSetting } from '@renderer/store/setting'
import { normalizeRecommendHomeSectionOrder } from '@renderer/utils/recommendSectionOrder'
import PlaylistCard from '@renderer/views/songList/PlaylistCard.vue'
import ChartsSection from './components/ChartsSection.vue'
import FeatureCards from './components/FeatureCards.vue'
import RecommendLayout from './components/RecommendLayout.vue'
import SongSection from './components/SongSection.vue'
import { createLatestLoadCoordinator } from './accountLoadCoordinator'
import type { RecommendCard } from './types'
import { useNeteaseLoginQr } from './useNeteaseLoginQr'
import { useRecommendCards } from './useRecommendCards'
import { useRecommendData } from './useRecommendData'
import { useRecommendPlayback } from './useRecommendPlayback'

const route = useRoute()
const router = useRouter()
const page = ref<{ getScrollTop: () => number, scrollTo: (top: number) => void } | null>(null)
const recommendShelf = ref<{ scrollToStart: () => void } | null>(null)
const setRecommendShelf = (shelf: any) => { recommendShelf.value = shelf }
/** Something the listener asked for did not work. */
const notice = ref('')

const neteaseAccountKey = computed(() => neteaseIsLoggedIn.value ? String(neteaseProfile.value?.userId ?? '') || null : null)
const isExploreMode = computed(() => route.query.category === 'playlists')
const note = computed(() => {
  if (!neteaseIsLoggedIn.value) return isExploreMode.value || !isNeteaseAccountInited.value ? '' : '登录后获取每日推荐、私人 FM 与雷达歌单'
  return neteaseProfile.value?.nickname ? `${neteaseProfile.value.nickname} 的音乐首页` : ''
})
const homeSectionOrder = computed(() => normalizeRecommendHomeSectionOrder(appSetting['recommend.homeSectionOrder']))

const recommendData = useRecommendData({
  accountKey: neteaseAccountKey,
  isExploreMode,
  playlistScrollRef: page,
  onHomeSongsUpdated: () => {},
})

const {
  isLoadingPlaylists,
  playlistLoadError,
  contentStatus,
  recommendPlaylists,
  displayedPlaylists,
  homeRadarPlaylists,
  homeStyleSongsTitle,
  homeStyleSongs,
  homeDailySongCategoryPlaylists,
  homeSimilarSongs,
  homeRecommendPlaylists,
  homeCharts,
  styleSongsRefresh,
  similarSongsRefresh,
  recommendPlaylistsRefresh,
  loadRecommendPlaylists,
  saveScrollPosition,
} = recommendData

const { specialCards } = useRecommendCards(computed(() => [...recommendPlaylists.value, ...homeRadarPlaylists.value]))
const shownRecommendPlaylists = computed(() => {
  const specialIds = new Set(specialCards.value.map(card => card.id))
  return homeRecommendPlaylists.value.filter(playlist => !specialIds.has(playlist.id))
})

let isInitializingNeteaseAccount = false
let forceNeteaseLoadAfterInitialization = false
let suppressNextNeteaseAccountWatchKey: string | null = null
let initializationHandledNeteaseKey: string | null = null

const neteaseLoadCoordinator = createLatestLoadCoordinator(async force => {
  await loadRecommendPlaylists(force)
})

const {
  qrStatusText: neteaseQrStatusText,
  qrImg: neteaseQrImg,
  isCreatingQr: isCreatingNeteaseQr,
  showLoginPanel: showNeteaseLoginPanel,
  handleCreateLoginQr: handleCreateNeteaseLoginQr,
  handleShowLogin: openNeteaseLoginPanel,
  handleCloseLogin: handleCloseNeteaseLogin,
} = useNeteaseLoginQr(async() => {
  const handledKey = neteaseAccountKey.value
  suppressNextNeteaseAccountWatchKey = handledKey
  if (isInitializingNeteaseAccount) initializationHandledNeteaseKey = handledKey
  handleCloseNeteaseLogin()
  const request = neteaseLoadCoordinator.request(true)
  await nextTick()
  if (suppressNextNeteaseAccountWatchKey == handledKey) suppressNextNeteaseAccountWatchKey = null
  await request
})

const handleShowNeteaseLogin = () => {
  if (showNeteaseLoginPanel.value) return
  openNeteaseLoginPanel()
}

const {
  isStyleSongsPlaying,
  isHomeSongsPlaying,
  isStyleSongCurrent,
  isHomeSongCurrent,
  isCardPlaying,
  isCardLoading,
  getCardPlayLabel,
  handleToggleCardPlay,
  handleToggleStyleSongs,
  handleToggleHomeSongs,
  handlePlayStyleSongs,
  handlePlayHomeSongs,
  handleOpenCard,
  handleOpenChart,
  handleShowAll,
} = useRecommendPlayback({
  homeStyleSongs,
  homeSimilarSongs,
  setError: message => { notice.value = message },
})

/** A new try: what was said about the last one goes. */
const withoutNotice = (action: (card: RecommendCard) => Promise<void>, card: RecommendCard) => {
  notice.value = ''
  void action(card)
}

const handleRefresh = () => {
  notice.value = ''
  void recommendData.handleRefresh()
}

const handleRefreshRecommendPlaylists = async() => {
  await recommendPlaylistsRefresh.refresh()
  await nextTick()
  recommendShelf.value?.scrollToStart()
}

const handleOpenRecommendSetting = () => {
  void router.push({ path: '/setting', query: { name: 'SettingRecommend' } })
}

watch(isExploreMode, () => {
  void loadRecommendPlaylists()
})

watch(() => route.query.login, login => {
  if ((login == 'netease' || login == '1') && !neteaseIsLoggedIn.value) {
    handleShowNeteaseLogin()
  }

  if (login != null) {
    const query = { ...route.query }
    delete query.login
    void router.replace({ path: route.path, query }).catch(_ => _)
  }
}, { immediate: true })

watch(neteaseAccountKey, (value, oldValue) => {
  if (value == oldValue) return
  recommendData.handleAccountChange()
  const suppressedKey = suppressNextNeteaseAccountWatchKey
  if (suppressedKey != null) {
    suppressNextNeteaseAccountWatchKey = null
    if (value == suppressedKey) return
  }
  if (value) handleCloseNeteaseLogin()
  if (isInitializingNeteaseAccount) {
    forceNeteaseLoadAfterInitialization = true
    return
  }
  void neteaseLoadCoordinator.request(true)
})

const handleNeteaseLoginRequest = () => {
  if (!neteaseIsLoggedIn.value) handleShowNeteaseLogin()
}

const initializeNeteaseAccount = async() => {
  let currentKey: string | null = null
  let force = false
  let handledKey: string | null = null
  isInitializingNeteaseAccount = true
  try {
    await initNeteaseAccount().catch(() => null)
    await nextTick()
    currentKey = neteaseAccountKey.value
    force = forceNeteaseLoadAfterInitialization
    handledKey = initializationHandledNeteaseKey
    forceNeteaseLoadAfterInitialization = false
    initializationHandledNeteaseKey = null
  } finally {
    isInitializingNeteaseAccount = false
  }
  if (handledKey == currentKey && handledKey != null && !force) return
  await neteaseLoadCoordinator.request(force || handledKey != null)
}

onMounted(() => {
  window.addEventListener('show-netease-login', handleNeteaseLoginRequest)
  void initializeNeteaseAccount()
})

onBeforeUnmount(() => {
  window.removeEventListener('show-netease-login', handleNeteaseLoginRequest)
})

// Home and the explore mode are the same page, each with a place of its own.
onBeforeRouteUpdate(saveScrollPosition)
onBeforeRouteLeave(saveScrollPosition)
</script>

<style lang="less" module>
.playlists {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(9.25rem, 1fr));
  align-content: start;
  gap: 26px 22px;
}

@media (max-height: 640px) {
  .playlists {
    grid-template-columns: repeat(auto-fill, minmax(7.75rem, 1fr));
    gap: 20px 18px;
  }
}
</style>
