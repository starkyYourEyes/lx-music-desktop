<template>
  <div
    :class="[$style.aside, { [$style.fullscreen]: isFullscreen }]" :style="sidebarStyle" :data-expanded="isExpanded || undefined"
    @click="handleClick" @focusin="handleFocusIn" @keydown.esc="isExpanded = false"
  >
    <ControlBtns v-if="appSetting['common.controlBtnPosition'] == 'left'" />
    <div :class="$style.account" data-account-popover>
      <button
        type="button"
        :class="[$style.logo, { [$style.open]: isShowAccountPopover }]"
        :aria-label="logoProfile?.nickname || 'Nyatune'"
        :aria-expanded="isShowAccountPopover"
        @click="handleLogoClick"
      >
        <span :class="$style.avatarBox">
          <img v-if="logoProfile?.avatarUrl" :key="logoProfile.avatarUrl" :class="$style.avatar" :src="logoProfile.avatarUrl" draggable="false" decoding="async" @error="handleAvatarError">
          <img v-else :class="$style.avatar" :src="appIcon" alt="" draggable="false">
        </span>
        <span :class="$style.accountMeta">
          <span :class="$style.accountName">{{ logoProfile?.nickname || 'Nyatune' }}</span>
          <span v-if="hasEnabledAccountProvider" :class="$style.accountStatus">
            <span
              v-for="item in loggedInAccountCandidates"
              :key="item.provider"
              :class="[$style.statusDot, $style[`dot_${item.provider}`]]"
              aria-hidden="true"
            />
            <span :class="$style.statusText">
              {{ loggedInAccountCandidates.length ? `${$t('kugou_account_logged_in')} ${loggedInAccountCandidates.length}` : $t('kugou_account_logged_out') }}
            </span>
          </span>
        </span>
        <svg-icon name="ui-chevron-down" :class="$style.accountChevron" />
      </button>
      <transition enter-active-class="animated fadeIn" leave-active-class="animated fadeOut">
        <div v-if="isShowAccountPopover" :class="$style.accountPopover">
          <div v-for="item in accountProviders" :key="item.id" :class="$style.providerRow" :data-account-provider="item.id">
            <img :class="$style.providerLogo" :src="item.logo" alt="" draggable="false">
            <span :class="$style.providerInfo">
              <span :class="$style.providerName">{{ item.name }}</span>
              <span :class="$style.providerAccount" :title="item.nickname">
                {{ item.nickname || $t(item.isLoggedIn ? 'kugou_account_logged_in' : 'kugou_account_logged_out') }}
              </span>
            </span>
            <button
              type="button"
              :class="$style.providerAction"
              :aria-label="`${item.name} ${$t(item.isLoggedIn ? 'kugou_account_logout' : 'kugou_account_login')}`"
              @click="item.action"
            >{{ $t(item.isLoggedIn ? 'kugou_account_logout' : 'kugou_account_login') }}</button>
          </div>
          <button
            v-if="isSettingInAccountMenu"
            type="button"
            :class="$style.settingsAction"
            :aria-label="$t('setting')"
            @click="handleSettingClick"
          >
            <svg-icon name="ui-settings" :class="$style.settingsActionIcon" />
            <span>{{ $t('setting') }}</span>
          </button>
        </div>
      </transition>
    </div>
    <NavBar v-model:expanded="isExpanded" />
  </div>
</template>

<script setup>
import { isFeatureEnabled } from '@common/performance/featurePolicy'
import { computed, onBeforeUnmount, onMounted, ref, watch } from '@common/utils/vueTools'
import { useRoute, useRouter } from '@common/utils/vueRouter'
import { useI18n } from '@renderer/plugins/i18n'
import { isFullscreen } from '@renderer/store'
import { appSetting } from '@renderer/store/setting'
import { getSidebarFontStyles } from '@common/utils/sidebarFontSize'
import { initNeteaseAccount, isLoggedIn as neteaseIsLoggedIn, logoutNeteaseAccount, profile as neteaseProfile, accountStatus as neteaseAccountStatus } from '@renderer/store/netease'
import { initQQMusicAccount, isLoggedIn as qqIsLoggedIn, logoutQQMusicAccount, profile as qqProfile, accountStatus as qqAccountStatus } from '@renderer/store/qqMusic'
import { initKugouMusicAccount, isLoggedIn as kugouIsLoggedIn, logoutKugouMusicAccount, profile as kugouProfile, accountStatus as kugouAccountStatus } from '@renderer/store/kugouMusic'

import appIcon from '@renderer/assets/images/icon.svg'
import neteaseMusicLogo from '@renderer/assets/images/providers/netease-music.svg'
import qqMusicLogo from '@renderer/assets/images/providers/qq-music.svg'
import kugouMusicLogo from '@renderer/assets/images/providers/kugou-music.svg'
import ControlBtns from './ControlBtns.vue'
import NavBar from './NavBar.vue'
import { refreshPlatformUserPlaylists } from '@renderer/store/platformPlaylists/action'

const normalizeAvatarUrl = (url, { replaceSize = false } = {}) => {
  if (typeof url != 'string') return ''
  const trimmed = url.trim()
  if (!trimmed) return ''
  return replaceSize ? trimmed.replace(/\{size\}/g, '240') : trimmed
}

const normalizeNickname = (nickname, fallback) => {
  if (typeof nickname != 'string') return fallback
  const trimmed = nickname.trim()
  if (!trimmed) return fallback
  return trimmed
}

const getQQMusicAvatarUrl = (uin) => {
  const numericUin = String(uin ?? '').trim().replace(/^o0*/i, '')
  return /^[1-9]\d*$/.test(numericUin)
    ? `https://q.qlogo.cn/g?b=qq&nk=${numericUin}&s=640`
    : ''
}

const t = useI18n()
const route = useRoute()
const router = useRouter()
let stopAccountWatchers = []
const failedAvatarUrls = ref(new Set())
const isShowAccountPopover = ref(false)
const hasEnabledAccountProvider = computed(() =>
  isFeatureEnabled(appSetting, 'qqRecommend') ||
  isFeatureEnabled(appSetting, 'neteaseRecommend') ||
  isFeatureEnabled(appSetting, 'kugouRecommend'),
)
const loggedInAccountCandidates = computed(() => {
  const candidates = []
  if (isFeatureEnabled(appSetting, 'qqRecommend') && qqIsLoggedIn.value) {
    const avatarUrl = normalizeAvatarUrl(qqProfile.value?.avatarUrl)
    candidates.push({
      provider: 'qq',
      avatarUrl: avatarUrl || getQQMusicAvatarUrl(qqProfile.value?.uin),
      nickname: normalizeNickname(qqProfile.value?.nickname, 'QQ 音乐'),
    })
  }
  if (isFeatureEnabled(appSetting, 'neteaseRecommend') && neteaseIsLoggedIn.value) {
    candidates.push({
      provider: 'netease',
      avatarUrl: normalizeAvatarUrl(neteaseProfile.value?.avatarUrl),
      nickname: normalizeNickname(neteaseProfile.value?.nickname, '网易云音乐'),
    })
  }
  if (isFeatureEnabled(appSetting, 'kugouRecommend') && kugouIsLoggedIn.value) {
    candidates.push({
      provider: 'kugou',
      avatarUrl: normalizeAvatarUrl(kugouProfile.value?.avatarUrl, { replaceSize: true }),
      nickname: normalizeNickname(kugouProfile.value?.nickname, '酷狗音乐'),
    })
  }
  return candidates
})
const candidateAvatarSignature = computed(() =>
  loggedInAccountCandidates.value.map(candidate => candidate.avatarUrl).join('\n'),
)
const logoProfile = computed(() => {
  const candidates = loggedInAccountCandidates.value
  if (!candidates.length) return null
  const available = candidates.find(
    candidate => candidate.avatarUrl && !failedAvatarUrls.value.has(candidate.avatarUrl),
  )
  if (available) return available
  return {
    avatarUrl: '',
    nickname: candidates[0].nickname,
  }
})
const isSettingInAccountMenu = computed(() => appSetting['common.sidebarSettingLocation'] == 'accountMenu')
const sidebarStyle = computed(() => ({
  '--sidebar-scale': Math.min(130, Math.max(70, Number(appSetting['list.myListSidebarScale']) || 90)) / 90,
  ...getSidebarFontStyles(appSetting),
}))

watch(candidateAvatarSignature, () => {
  if (failedAvatarUrls.value.size) failedAvatarUrls.value = new Set()
})

const handleAvatarError = () => {
  const url = logoProfile.value?.avatarUrl
  if (!url || failedAvatarUrls.value.has(url)) return
  const next = new Set(failedAvatarUrls.value)
  next.add(url)
  failedAvatarUrls.value = next
}

const handleLogoClick = () => {
  isShowAccountPopover.value = !isShowAccountPopover.value
}

const handleQQMusicAction = async() => {
  isShowAccountPopover.value = false
  if (qqIsLoggedIn.value) {
    await logoutQQMusicAccount()
    return
  }
  if (route.path == '/qq-recommend') window.dispatchEvent(new Event('show-qq-music-login'))
  void router.push({
    path: '/qq-recommend',
    query: {
      login: 'qq',
    },
  }).catch(_ => _)
}

const handleNeteaseAction = async() => {
  isShowAccountPopover.value = false
  if (neteaseIsLoggedIn.value) {
    await logoutNeteaseAccount()
    return
  }
  if (route.path == '/recommend') window.dispatchEvent(new Event('show-netease-login'))
  void router.push({
    path: '/recommend',
    query: {
      login: 'netease',
    },
  }).catch(_ => _)
}

const handleKugouMusicAction = async() => {
  isShowAccountPopover.value = false
  if (kugouIsLoggedIn.value) {
    await logoutKugouMusicAccount()
    return
  }
  if (route.path == '/kg-recommend') {
    window.dispatchEvent(new Event('show-kugou-music-login'))
    return
  }
  void router.push({
    path: '/kg-recommend',
    query: {
      login: 'kugou',
    },
  }).catch(_ => _)
}

const handleSettingClick = () => {
  isShowAccountPopover.value = false
  void router.push('/setting').catch(_ => _)
}

const accountProviders = computed(() => [
  {
    id: 'qq',
    feature: 'qqRecommend',
    name: t('platform_playlist__provider_qq_music'),
    logo: qqMusicLogo,
    isLoggedIn: qqIsLoggedIn.value,
    nickname: qqProfile.value?.nickname,
    action: handleQQMusicAction,
  },
  {
    id: 'netease',
    feature: 'neteaseRecommend',
    name: t('platform_playlist__provider_netease'),
    logo: neteaseMusicLogo,
    isLoggedIn: neteaseIsLoggedIn.value,
    nickname: neteaseProfile.value?.nickname,
    action: handleNeteaseAction,
  },
  {
    id: 'kugou',
    feature: 'kugouRecommend',
    name: t('platform_playlist__provider_kugou'),
    logo: kugouMusicLogo,
    isLoggedIn: kugouIsLoggedIn.value,
    nickname: kugouProfile.value?.nickname,
    action: handleKugouMusicAction,
  },
].filter(item => isFeatureEnabled(appSetting, item.feature)))

// In small windows the sidebar is a bar of icons (App.vue, #left) that opens over the page: on demand,
// and for typing the name of a playlist. It closes once a click has led somewhere.
const isExpanded = ref(false)
const handleClick = ({ target }) => {
  if (target.closest('a, [data-list-id], [data-leads-away]') && !target.closest('input')) isExpanded.value = false
}
const handleFocusIn = ({ target }) => {
  if (target.tagName == 'INPUT') isExpanded.value = true
}

onMounted(() => {
  void Promise.all([
    initQQMusicAccount().catch(() => null),
    initNeteaseAccount().catch(() => null),
    initKugouMusicAccount().catch(() => null),
  ]).then(async() => refreshPlatformUserPlaylists())
  stopAccountWatchers = [neteaseAccountStatus, qqAccountStatus, kugouAccountStatus].map(status => watch(status, () => {
    void refreshPlatformUserPlaylists()
  }, { deep: true }))
  stopAccountWatchers.push(watch(() => [
    appSetting['list.platformPlaylists.netease.created'], appSetting['list.platformPlaylists.netease.collected'],
    appSetting['list.platformPlaylists.qq_music.created'], appSetting['list.platformPlaylists.qq_music.collected'],
    appSetting['list.platformPlaylists.kugou.created'], appSetting['list.platformPlaylists.kugou.collected'],
  ].join('|'), () => {
    void refreshPlatformUserPlaylists()
  }))
  window.addEventListener('click', handleWindowClick, true)
})

const handleWindowClick = (event) => {
  const target = event.target
  if (!(target instanceof Element)) return
  if (!target.closest('#left')) isExpanded.value = false
  if (target.closest('[data-account-popover]')) return
  isShowAccountPopover.value = false
}

onBeforeUnmount(() => {
  stopAccountWatchers.forEach(stop => stop())
  window.removeEventListener('click', handleWindowClick, true)
})

</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.aside {
  -webkit-app-region: drag;
  -webkit-user-select: none;
  display: flex;
  flex-flow: column nowrap;
  padding: calc(10px * var(--sidebar-scale)) calc(10px * var(--sidebar-scale)) calc(8px * var(--sidebar-scale));
  box-sizing: border-box;

  &.fullscreen {
    -webkit-app-region: no-drag;
    .account {
      display: none;
    }
  }
}

.account {
  position: relative;
  flex: none;
  z-index: 2;
  -webkit-app-region: no-drag;
}

.logo {
  box-sizing: border-box;
  width: 100%;
  min-height: calc(44px * var(--sidebar-scale));
  padding: calc(4px * var(--sidebar-scale)) calc(8px * var(--sidebar-scale));
  display: flex;
  align-items: center;
  gap: calc(10px * var(--sidebar-scale));
  color: var(--color-font);
  text-align: left;
  border: none;
  border-radius: @radius-control;
  background-color: transparent;
  cursor: pointer;

  &:hover,
  &.open {
    background-color: var(--color-fill);
  }

  &:active {
    background-color: var(--color-fill-strong);
  }

  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: -2px;
  }
}

.avatarBox {
  flex: none;
  width: calc(28px * var(--sidebar-scale));
  height: calc(28px * var(--sidebar-scale));
  border-radius: 50%;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: var(--color-fill-strong);
}

.avatar {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.accountMeta {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-flow: column nowrap;
  gap: 1px;
}

.accountName {
  min-width: 0;
  font-size: calc(14px * var(--sidebar-scale));
  font-weight: 600;
  line-height: 1.3;
  .mixin-ellipsis-1();
}

.accountStatus {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.statusDot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.dot_netease {
  background-color: #d43c33;
}

.dot_qq {
  background-color: #31c27c;
}

.dot_kugou {
  background-color: #1695f1;
}

.statusText {
  min-width: 0;
  color: var(--color-font-label);
  font-size: calc(12px * var(--sidebar-scale));
  line-height: 1.25;
  .mixin-ellipsis-1();
}

.logo .accountChevron {
  flex: none;
  width: calc(16px * var(--sidebar-scale));
  height: calc(16px * var(--sidebar-scale));
  color: var(--color-font-label);
}
.logo.open .accountChevron {
  transform: rotate(180deg);
}

.accountPopover {
  position: absolute;
  left: 0;
  top: calc(100% + 4px);
  width: 264px;
  padding: 6px;
  box-sizing: border-box;
  border-radius: @radius-panel;
  background-color: var(--color-raised-background);
  box-shadow: var(--shadow-pop);
}

.providerRow {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 52px;
  padding: 0 8px;
}

.providerLogo {
  flex: none;
  width: 28px;
  height: 28px;
  object-fit: contain;
}

.providerInfo {
  flex: auto;
  display: flex;
  flex-flow: column nowrap;
  min-width: 0;
}

.providerName {
  font-size: 13.5px;
  line-height: 1.4;
  .mixin-ellipsis-1();
}

.providerAccount {
  color: var(--color-font-label);
  font-size: 12px;
  line-height: 1.4;
  .mixin-ellipsis-1();
}

.providerAction {
  flex: none;
  height: 30px;
  padding: 0 12px;
  border: none;
  border-radius: @radius-control;
  background-color: var(--color-button-background);
  color: var(--color-font);
  cursor: pointer;
  font-size: 13px;
  white-space: nowrap;

  &:hover {
    background-color: var(--color-button-background-hover);
  }

  &:active {
    background-color: var(--color-button-background-active);
  }
}

.settingsAction {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  height: 38px;
  padding: 0 12px;
  box-sizing: border-box;
  border: none;
  border-radius: @radius-control;
  background-color: transparent;
  color: var(--color-font);
  cursor: pointer;
  font-size: 13.5px;
  text-align: left;

  &:hover {
    background-color: var(--color-fill);
  }

  &:active {
    background-color: var(--color-fill-strong);
  }

  .providerRow + & {
    position: relative;
    margin-top: 9px;

    &::before {
      content: '';
      position: absolute;
      inset: -5px 8px auto;
      height: 1px;
      background-color: var(--color-line);
    }
  }
}

.settingsAction .settingsActionIcon {
  flex: none;
  width: 20px;
  height: 20px;
}

@container player-region (max-width: 56rem) {
  .aside {
    padding: calc(8px * var(--sidebar-scale)) calc(6px * var(--sidebar-scale));
    &[data-expanded] {
      background-color: var(--color-raised-background);
      box-shadow: var(--shadow-pop);
    }
  }
}
@container sidebar (max-width: 6rem) {
  .logo {
    justify-content: center;
    padding: 0;
  }
  .accountMeta,
  .logo .accountChevron {
    display: none;
  }
  .accountPopover {
    left: calc(100% + 10px);
    top: 0;
  }
}
</style>
