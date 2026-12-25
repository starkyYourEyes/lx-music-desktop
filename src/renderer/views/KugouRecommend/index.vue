<template>
  <recommend-layout
    :title="t('kugou_recommend')"
    :note="pageDescription"
    :refresh-label="t('kugou_recommend_refresh')"
    :refreshing="isLoadingPublic || isLoadingPrivate"
    :notice="interactionError"
    @refresh="handleRefresh"
    @dismiss="interactionError = ''"
  >
    <common-cover-shelf
      :title="t('kugou_recommend_featured_title')"
      :desc="t('kugou_recommend_featured_description')"
      :count="playlists.length"
      :loading="isLoadingPublicRecommendation"
      :error="publicRecommendationLoadError ? t('kugou_recommend_featured_error') : ''"
      :empty-text="t('kugou_recommend_featured_empty')"
      :refresh-label="t('kugou_recommend_featured_refresh')"
      @refresh="data.loadPublicRecommendation(true)"
    >
      <playlist-card v-for="playlist in playlists" :key="playlist.id" :playlist="playlist" :desc="playlist.description || playlist.author" :count="playlist.playCount" />
    </common-cover-shelf>

    <song-section
      :title="publicRank?.name || t('kugou_recommend_rank_title')"
      :desc="publicRank?.description || t('kugou_recommend_rank_description')"
      :songs="publicSongs.slice(0, 9)"
      :loading="isLoadingPublicSongs"
      :error="publicSongsLoadError ? t('kugou_recommend_rank_error') : ''"
      :empty-text="t('kugou_recommend_rank_empty')"
      :refresh-label="t('kugou_recommend_rank_refresh')"
      :playing="playback.isSectionPlaying('public')"
      :is-song-current="playback.isSongCurrent.public"
      @refresh="data.loadRankRecommendation(true)"
      @play="playback.playSong('public', $event)"
      @play-all="playback.playSection('public')"
    />

    <section v-if="!accountKey && isKugouMusicAccountInited" :class="$style.login">
      <div>
        <h3>{{ t('kugou_recommend_login_cta_title') }}</h3>
        <p>{{ t('kugou_recommend_login_cta_description') }}</p>
      </div>
      <button type="button" class="pill-btn primary" @click="handleShowLogin"><svg-icon name="ui-user" /><span>{{ t('kugou_recommend_login_action') }}</span></button>
    </section>

    <template v-if="accountKey">
      <song-section
        :title="t('kugou_recommend_daily_title')"
        :desc="t('kugou_recommend_daily_description')"
        :songs="dailySongs.slice(0, 9)"
        :loading="isLoadingDailySongs"
        :error="dailySongsLoadError ? t('kugou_recommend_daily_error') : ''"
        :empty-text="t('kugou_recommend_daily_empty')"
        :refresh-label="t('kugou_recommend_daily_refresh')"
        :playing="playback.isSectionPlaying('daily')"
        :is-song-current="playback.isSongCurrent.daily"
        @refresh="data.loadDailySongs(true)"
        @play="playback.playSong('daily', $event)"
        @play-all="playback.playSection('daily')"
      />

      <song-section
        :title="t('kugou_recommend_style_title')"
        :desc="t('kugou_recommend_style_description')"
        :songs="styleSongs.slice(0, 9)"
        :loading="isLoadingStyleSongs"
        :error="styleSongsLoadError ? t('kugou_recommend_style_error') : ''"
        :empty-text="t('kugou_recommend_style_empty')"
        :refresh-label="t('kugou_recommend_style_refresh')"
        :playing="playback.isSectionPlaying('style')"
        :is-song-current="playback.isSongCurrent.style"
        @refresh="data.loadStyleSongs(true)"
        @play="playback.playSong('style', $event)"
        @play-all="playback.playSection('style')"
      />

      <common-page-section
        :title="t('kugou_recommend_fm_title')"
        :desc="fmSongs.length ? t('kugou_recommend_fm_queue', { count: fmSongs.length }) : t('kugou_recommend_fm_description')"
        :count="fmSongs.length"
        :loading="isLoadingFmSongs"
        :error="fmSongsLoadError ? t('kugou_recommend_fm_error') : ''"
        :empty-text="t('kugou_recommend_fm_empty')"
        :refresh-label="t('kugou_recommend_fm_refresh')"
        @refresh="data.loadFmSongs(true)"
      >
        <feature-cards
          :cards="fmCards"
          :is-card-playing="() => playback.isSectionPlaying('fm')"
          :get-card-play-label="() => playback.getSectionPlayLabel('fm')"
          @open="playback.playSection('fm')"
          @toggle-play="playback.playSection('fm')"
        />
      </common-page-section>
    </template>

    <common-qr-login-modal
      :show="showLoginPanel && !kugouIsLoggedIn"
      :title="t('kugou_recommend_login_title')"
      :instruction="t('kugou_recommend_login_instruction')"
      :code="qrImg"
      :status="qrStatusText"
      :loading="isCreatingQr"
      @close="handleCloseLogin"
      @refresh="handleCreateLoginQr"
      @qr-load="handleQrImageLoad"
    />
  </recommend-layout>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from '@common/utils/vueTools'
import { useRoute, useRouter } from '@common/utils/vueRouter'
import { useI18n } from '@root/lang'
import {
  getKugouMusicAccountKey,
  initKugouMusicAccount,
  isKugouMusicAccountInited,
  isLoggedIn as kugouIsLoggedIn,
  profile as kugouProfile,
} from '@renderer/store/kugouMusic'
import FeatureCards from '@renderer/views/Recommend/components/FeatureCards.vue'
import RecommendLayout from '@renderer/views/Recommend/components/RecommendLayout.vue'
import SongSection from '@renderer/views/Recommend/components/SongSection.vue'
import PlaylistCard from '@renderer/views/songList/PlaylistCard.vue'
import { useKugouMusicLoginQr } from './useKugouMusicLoginQr'
import { useKugouRecommendData } from './useKugouRecommendData'
import { useKugouRecommendPlayback } from './useKugouRecommendPlayback'

const route = useRoute()
const router = useRouter()
const t = useI18n()
const accountKey = computed(() => getKugouMusicAccountKey())
const interactionError = ref('')
let isInitializingAccount = false

const pageDescription = computed(() => accountKey.value
  ? t('kugou_recommend_page_description_user', { name: kugouProfile.value?.nickname ?? t('kugou_recommend_provider') })
  : t('kugou_recommend_page_description_guest'))

const data = useKugouRecommendData({ accountKey })
const {
  playlists,
  publicRank,
  publicSongs,
  dailySongs,
  styleSongs,
  fmSongs,
  isLoadingPublicRecommendation,
  isLoadingPublicSongs,
  isLoadingDailySongs,
  isLoadingStyleSongs,
  isLoadingFmSongs,
  isLoadingPublic,
  isLoadingPrivate,
  publicRecommendationLoadError,
  publicSongsLoadError,
  dailySongsLoadError,
  styleSongsLoadError,
  fmSongsLoadError,
  clearPrivate,
} = data
const handleRefresh = data.handleRefresh

const playback = useKugouRecommendPlayback({
  publicSongs,
  dailySongs,
  styleSongs,
  fmSongs,
  setError: message => {
    interactionError.value = message
  },
})

/** The radio starts with this song. */
const fmCards = computed(() => fmSongs.value.slice(0, 1).map(({ id, name, singer, meta }) => ({ id, name, author: singer, img: meta.picUrl ?? '' })))

const {
  qrStatusText,
  qrImg,
  isCreatingQr,
  showLoginPanel,
  handleCreateLoginQr,
  handleShowLogin,
  handleCloseLogin,
  handleQrImageLoad,
} = useKugouMusicLoginQr(async() => {
  handleCloseLogin()
})

const initializeAccount = async() => {
  isInitializingAccount = true
  await initKugouMusicAccount().catch(() => null)
  await nextTick()
  isInitializingAccount = false
  await data.loadPrivate()
}

watch(accountKey, (value, oldValue) => {
  if (value == oldValue) return
  clearPrivate()
  if (!value) return
  handleCloseLogin()
  if (!isInitializingAccount) void data.loadPrivate()
})

watch(() => route.query.login, login => {
  if (login == 'kugou' && !kugouIsLoggedIn.value) handleShowLogin()
  if (login != null) {
    const query = { ...route.query }
    delete query.login
    void router.replace({ path: route.path, query }).catch(_ => _)
  }
}, { immediate: true })

const handleLoginRequest = () => {
  if (!kugouIsLoggedIn.value) handleShowLogin()
}

onMounted(() => {
  window.addEventListener('show-kugou-music-login', handleLoginRequest)
  void data.loadPublic()
  void initializeAccount()
})

onBeforeUnmount(() => {
  window.removeEventListener('show-kugou-music-login', handleLoginRequest)
})
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.login {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  padding: 18px 20px;
  .mixin-panel();

  h3 {
    font-size: 16px;
    font-weight: 650;
    line-height: 1.4;
  }
  p {
    margin-top: 2px;
    font-size: 13.5px;
    line-height: 1.45;
    color: var(--color-font-label);
  }
  > :global(.pill-btn) {
    flex: none;
  }
}
</style>
