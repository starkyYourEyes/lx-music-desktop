<template>
  <recommend-layout
    :title="$t('qq_recommend')"
    :note="qqIsLoggedIn ? greeting : ''"
    :refresh-label="qqIsLoggedIn ? '刷新推荐内容' : ''"
    :refreshing="isPageRefreshing"
    :error="qqIsLoggedIn ? homeLoadError : ''"
    :notice="interactionError"
    @refresh="handleRefresh"
    @dismiss="interactionError = ''"
  >
    <template v-if="qqIsLoggedIn">
      <feature-cards
        :cards="featuredCards"
        :is-card-playing="isFeatureCardPlaying"
        :is-card-loading="isFeatureCardLoading"
        :get-card-play-label="getFeatureCardPlayLabel"
        @open="handleFeatureCardOpen"
        @toggle-play="handleFeatureCardPlay"
      />

      <common-cover-shelf title="你的私荐歌单" desc="根据你的收听偏好生成" :count="privatePlaylists.length" :loading="homeIsLoading">
        <playlist-card v-for="playlist in privatePlaylists" :key="playlist.id" :playlist="playlist" :desc="playlist.description || playlist.author" :count="playlist.playCount" />
      </common-cover-shelf>

      <song-section
        :title="homeRecommendation?.relatedSongTitle || '为你推荐的歌曲'"
        :songs="visibleRelatedSongs"
        :loading="homeIsLoading"
        :playing="homePlayback.isRelatedSongsPlaying()"
        :is-song-current="homePlayback.isRelatedSongCurrent"
        @play="homePlayback.playRelatedSong"
        @play-all="homePlayback.toggleRelatedSongs"
      >
        <template #actions>
          <template v-if="relatedSongPages.length > 1">
            <button type="button" class="icon-btn" aria-label="上一组相关歌曲" @click="turnRelatedSongs(-1)"><svg-icon name="ui-back" /></button>
            <button type="button" class="icon-btn" aria-label="下一组相关歌曲" @click="turnRelatedSongs(1)"><svg-icon name="ui-chevron-right" /></button>
          </template>
        </template>
      </song-section>

      <common-cover-shelf title="歌单遨游指南" desc="沿着你的喜好继续探索" :count="guidePlaylists.length" :loading="homeIsLoading">
        <playlist-card v-for="playlist in guidePlaylists" :key="playlist.id" :playlist="playlist" :desc="playlist.description || playlist.author" :count="playlist.playCount" />
      </common-cover-shelf>

      <common-empty-state v-if="isHomeEmpty" message="暂时没有新的个性化推荐" />
    </template>

    <common-empty-state v-else-if="isQQMusicAccountInited" icon="ui-user" message="登录后查看你的专属推荐" detail="猜你喜欢、每日30首和私荐歌单都来自你的 QQ 音乐账号">
      <button type="button" class="pill-btn primary" @click="handleShowLogin"><svg-icon name="ui-user" /><span>登录 QQ 音乐</span></button>
    </common-empty-state>
    <common-empty-state v-else message="正在加载推荐内容" loading />

    <common-qr-login-modal
      :show="showLoginPanel && !qqIsLoggedIn"
      title="登录 QQ 音乐"
      instruction="请使用手机 QQ 扫码，并在手机上确认"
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
import { isQQBrushModeListActive } from '@renderer/store/qqBrushMode/action'
import { isQQGuessLikeListActive } from '@renderer/store/qqGuessLike/action'
import { playMusicInfo } from '@renderer/store/player/state'
import { initQQMusicAccount, isLoggedIn as qqIsLoggedIn, isQQMusicAccountInited, profile as qqProfile } from '@renderer/store/qqMusic'
import FeatureCards from '@renderer/views/Recommend/components/FeatureCards.vue'
import RecommendLayout from '@renderer/views/Recommend/components/RecommendLayout.vue'
import SongSection from '@renderer/views/Recommend/components/SongSection.vue'
import { useQQGuessLikeData } from '@renderer/views/Recommend/useQQGuessLikeData'
import { useQQMusicLoginQr } from '@renderer/views/Recommend/useQQMusicLoginQr'
import type { RecommendCard } from '@renderer/views/Recommend/types'
import PlaylistCard from '@renderer/views/songList/PlaylistCard.vue'
import { useQQBrushModeCard } from './useQQBrushModeCard'
import { useQQBrushModeData } from './useQQBrushModeData'
import { useQQBrushModePlayback } from './useQQBrushModePlayback'
import { useQQDailyRecommendCard } from './useQQDailyRecommendCard'
import { useQQDailyRecommendData } from './useQQDailyRecommendData'
import { useQQDailyRecommendPlayback } from './useQQDailyRecommendPlayback'
import { useQQGuessLikeCard } from './useQQGuessLikeCard'
import { useQQGuessLikePlayback } from './useQQGuessLikePlayback'
import { useQQHomeRecommendData } from './useQQHomeRecommendData'
import { useQQHomeRecommendPlayback } from './useQQHomeRecommendPlayback'
import { useQQRadioCardSong } from './useQQRadioCardSong'

const route = useRoute()
const router = useRouter()
const accountKey = computed(() => qqIsLoggedIn.value ? qqProfile.value?.uin ?? null : null)
const interactionError = ref('')
const relatedPageIndex = ref(0)
let accountRevision = 0
let isInitializingAccount = false

const {
  songs: guessLikeSongs,
  isLoading: guessLikeIsLoading,
  isRefreshing: guessLikeIsRefreshing,
  loadError: guessLikeLoadError,
  load: loadQQGuessLikeSongs,
  clear: clearQQGuessLikeSongs,
} = useQQGuessLikeData()

const {
  songs: brushModeSongs,
  isLoading: brushModeIsLoading,
  loadError: brushModeLoadError,
  load: loadQQBrushModeSongs,
  clear: clearQQBrushModeSongs,
} = useQQBrushModeData()

const {
  songs: dailyRecommendSongs,
  isLoading: dailyRecommendIsLoading,
  isRefreshing: dailyRecommendIsRefreshing,
  loadError: dailyRecommendLoadError,
  load: loadQQDailyRecommendSongs,
  clear: clearQQDailyRecommendSongs,
} = useQQDailyRecommendData()

const {
  data: homeRecommendation,
  isLoading: homeIsLoading,
  loadError: homeLoadError,
  load: loadHomeRecommendation,
  clear: clearHomeRecommendation,
} = useQQHomeRecommendData({ accountKey })

const brushModeDescriptor = computed<LX.QQMusic.BrushMode | null>(() => homeRecommendation.value?.brushMode ?? {
  id: '99',
  title: '刷歌模式',
  description: '猜你喜欢-沉浸刷歌',
})

const getCurrentQQSong = () => {
  const song = playMusicInfo.musicInfo
  return song && 'source' in song && song.source == 'tx'
    ? song
    : null
}
const guessLikeCurrentSong = computed(() => isQQGuessLikeListActive(accountKey.value) ? getCurrentQQSong() : null)
const brushModeCurrentSong = computed(() => isQQBrushModeListActive(accountKey.value) ? getCurrentQQSong() : null)
const {
  song: guessLikeCardSong,
  clear: clearGuessLikeCardSong,
} = useQQRadioCardSong('guessLike', { accountKey, currentSong: guessLikeCurrentSong })
const {
  song: brushModeCardSong,
  clear: clearBrushModeCardSong,
} = useQQRadioCardSong('brushMode', { accountKey, currentSong: brushModeCurrentSong })

const {
  qrStatusText,
  qrImg,
  isCreatingQr,
  showLoginPanel,
  handleCreateLoginQr,
  handleShowLogin,
  handleCloseLogin,
  handleQrImageLoad,
} = useQQMusicLoginQr(async() => {
  handleCloseLogin()
})

const { card: guessLikeCard } = useQQGuessLikeCard({
  songs: guessLikeSongs,
  currentSong: guessLikeCardSong,
  isLoading: guessLikeIsLoading,
  loadError: guessLikeLoadError,
  isLoggedIn: qqIsLoggedIn,
})
const { card: dailyRecommendCard } = useQQDailyRecommendCard({
  songs: dailyRecommendSongs,
  isLoading: dailyRecommendIsLoading,
  loadError: dailyRecommendLoadError,
  isLoggedIn: qqIsLoggedIn,
})
const { card: brushModeCard } = useQQBrushModeCard({
  descriptor: brushModeDescriptor,
  songs: brushModeSongs,
  currentSong: brushModeCardSong,
  isLoading: brushModeIsLoading,
  loadError: brushModeLoadError,
  fallbackImg: computed(() => guessLikeSongs.value[1]?.meta.picUrl ?? guessLikeSongs.value[0]?.meta.picUrl ?? ''),
})

const featuredCards = computed(() => [
  guessLikeCard.value,
  dailyRecommendCard.value,
  brushModeCard.value,
])

/** The ones the platform has at the top of its page come first. */
const privatePlaylists = computed(() => {
  const { featuredPlaylists = [], privatePlaylists = [] } = homeRecommendation.value ?? {}
  return [...new Map([...featuredPlaylists, ...privatePlaylists].map(playlist => [playlist.id, playlist])).values()]
})
const guidePlaylists = computed(() => homeRecommendation.value?.guidePlaylists ?? [])

const relatedSongPages = computed(() => {
  const groups = homeRecommendation.value?.relatedSongGroups ?? []
  const pages: LX.Music.MusicInfo_tx[][] = []
  for (let index = 0; index < groups.length; index += 3) {
    const page = groups.slice(index, index + 3).flat()
    if (page.length) pages.push(page)
  }
  return pages
})
const visibleRelatedSongs = computed(() => relatedSongPages.value[relatedPageIndex.value] ?? [])

const homePlayback = useQQHomeRecommendPlayback({
  relatedSongs: visibleRelatedSongs,
  setError: message => {
    interactionError.value = message
  },
})

const {
  isCardPlaying: isGuessLikeCardPlaying,
  getCardPlayLabel: getGuessLikeCardPlayLabel,
  handleCardAction: handleGuessLikeCardAction,
} = useQQGuessLikePlayback({
  loadSongs: loadQQGuessLikeSongs,
  getAccountKey: () => accountKey.value,
  getAccountRevision: () => accountRevision,
  onLoginRequired: handleShowLogin,
})

const {
  isCardPlaying: isBrushModeCardPlaying,
  getCardPlayLabel: getBrushModeCardPlayLabel,
  handleCardAction: handleBrushModeCardAction,
} = useQQBrushModePlayback({
  loadSongs: loadQQBrushModeSongs,
  getAccountKey: () => accountKey.value,
  getAccountRevision: () => accountRevision,
  onLoginRequired: handleShowLogin,
})

const {
  isCardPlaying: isDailyRecommendCardPlaying,
  getCardPlayLabel: getDailyRecommendCardPlayLabel,
  handleCardOpen: handleDailyRecommendCardOpen,
  handleCardPlay: handleDailyRecommendCardPlay,
} = useQQDailyRecommendPlayback({
  loadSongs: loadQQDailyRecommendSongs,
  getAccountKey: () => accountKey.value,
  onLoginRequired: handleShowLogin,
})

const greeting = computed(() => homeRecommendation.value?.title ??
  ['Hi', qqProfile.value?.nickname, '今日为你推荐'].filter(Boolean).join(' '))
const isPageRefreshing = computed(() => homeIsLoading.value || guessLikeIsRefreshing.value ||
  brushModeIsLoading.value || dailyRecommendIsRefreshing.value)
const isHomeEmpty = computed(() => !!homeRecommendation.value && !homeIsLoading.value &&
  !privatePlaylists.value.length && !relatedSongPages.value.length && !guidePlaylists.value.length)

const isFeatureCardPlaying = (card: RecommendCard) => {
  if (card.isQQGuessLike) return isGuessLikeCardPlaying(card)
  if (card.isQQDailyRecommend) return isDailyRecommendCardPlaying(card)
  return isBrushModeCardPlaying(card)
}

const getFeatureCardPlayLabel = (card: RecommendCard) => {
  if (card.isQQGuessLike) return getGuessLikeCardPlayLabel(card)
  if (card.isQQDailyRecommend) return getDailyRecommendCardPlayLabel(card)
  return getBrushModeCardPlayLabel(card)
}

/** The card whose songs are on their way to the player. */
const startingCardId = ref('')
const isFeatureCardLoading = (card: RecommendCard) => startingCardId.value == card.id

const handleFeatureCardPlay = async(card: RecommendCard) => {
  interactionError.value = ''
  startingCardId.value = card.id
  try {
    if (card.isQQGuessLike) await handleGuessLikeCardAction(card)
    else if (card.isQQDailyRecommend) await handleDailyRecommendCardPlay(card)
    else await handleBrushModeCardAction(card)
  } catch (error) {
    console.warn(`Play ${card.id} failed:`, error)
    interactionError.value = `${card.name}播放失败，请稍后重试`
  } finally {
    if (startingCardId.value == card.id) startingCardId.value = ''
  }
}

const handleFeatureCardOpen = async(card: RecommendCard) => {
  // The other two play one song after the other, without a page that lists them.
  if (card.isQQDailyRecommend) await handleDailyRecommendCardOpen(card)
  else await handleFeatureCardPlay(card)
}

const turnRelatedSongs = (step: -1 | 1) => {
  const count = relatedSongPages.value.length
  relatedPageIndex.value = (relatedPageIndex.value + step + count) % count
}

const loadAll = async(force = false) => {
  await Promise.allSettled([
    loadHomeRecommendation(force),
    loadQQGuessLikeSongs(force),
    loadQQBrushModeSongs(force),
    loadQQDailyRecommendSongs(force),
  ])
}

const handleRefresh = async() => {
  interactionError.value = ''
  await loadAll(true)
}

const clearAll = () => {
  relatedPageIndex.value = 0
  interactionError.value = ''
  clearGuessLikeCardSong()
  clearBrushModeCardSong()
  clearHomeRecommendation()
  clearQQGuessLikeSongs()
  clearQQBrushModeSongs()
  clearQQDailyRecommendSongs()
}

const initializeAccount = async() => {
  isInitializingAccount = true
  await initQQMusicAccount().catch(() => null)
  await nextTick()
  isInitializingAccount = false
  if (accountKey.value) await loadAll()
  else clearAll()
}

watch(accountKey, (value, oldValue) => {
  if (value == oldValue) return
  accountRevision++
  clearAll()
  if (!value) return
  handleCloseLogin()
  if (!isInitializingAccount) void loadAll(true)
})

watch(relatedSongPages, pages => {
  if (relatedPageIndex.value >= pages.length) relatedPageIndex.value = 0
})

watch(() => route.query.login, login => {
  if (login == 'qq' && !qqIsLoggedIn.value) handleShowLogin()
  if (login != null) {
    const query = { ...route.query }
    delete query.login
    void router.replace({ path: route.path, query }).catch(_ => _)
  }
}, { immediate: true })

const handleLoginRequest = () => {
  if (!qqIsLoggedIn.value) handleShowLogin()
}

onMounted(() => {
  window.addEventListener('show-qq-music-login', handleLoginRequest)
  void initializeAccount()
})

onBeforeUnmount(() => {
  window.removeEventListener('show-qq-music-login', handleLoginRequest)
})
</script>
