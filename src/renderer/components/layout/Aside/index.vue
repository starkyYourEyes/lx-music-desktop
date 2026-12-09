<template>
  <div :class="[$style.aside, { [$style.fullscreen]: isFullscreen }]" :style="sidebarStyle">
    <ControlBtns v-if="appSetting['common.controlBtnPosition'] == 'left'" />
    <div :class="$style.account" data-account-popover>
      <button
        type="button"
        :class="[$style.logo, { [$style.logged]: !!logoProfile?.avatarUrl, [$style.open]: isShowAccountPopover }]"
        :aria-label="logoProfile?.nickname || 'LX Music'"
        :aria-expanded="isShowAccountPopover"
        @click="handleLogoClick"
      >
        <span :class="$style.avatarBox">
          <img v-if="logoProfile?.avatarUrl" :key="logoProfile.avatarUrl" :class="$style.avatar" :src="logoProfile.avatarUrl" draggable="false" decoding="async" @error="handleAvatarError">
          <span v-else :class="$style.avatarFallback">LX</span>
        </span>
        <span :class="$style.accountMeta">
          <span :class="$style.accountName">{{ logoProfile?.nickname || 'LX Music' }}</span>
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
        <svg :class="$style.accountChevron" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2.5 4.5L6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
      <transition enter-active-class="animated fadeIn" leave-active-class="animated fadeOut">
        <div v-if="isShowAccountPopover" :class="$style.accountPopover">
          <div v-if="isFeatureEnabled(appSetting, 'qqRecommend')" :class="$style.providerRow">
            <span :class="$style.providerMarker" aria-hidden="true">Q</span>
            <span :class="$style.providerInfo">
              <span :class="$style.providerName">QQ 音乐</span>
              <span :class="$style.providerAccount" :title="qqProfile?.nickname || ''">
                {{ qqProfile?.nickname || (qqIsLoggedIn ? '已登录' : '未登录') }}
              </span>
            </span>
            <button
              type="button"
              :class="$style.providerAction"
              :aria-label="qqIsLoggedIn ? '退出 QQ 音乐账号' : '登录 QQ 音乐账号'"
              @click="handleQQMusicAction"
            >{{ qqIsLoggedIn ? '退出' : '登录' }}</button>
          </div>
          <div v-if="isFeatureEnabled(appSetting, 'neteaseRecommend')" :class="$style.providerRow">
            <span :class="$style.providerMarker" aria-hidden="true">N</span>
            <span :class="$style.providerInfo">
              <span :class="$style.providerName">网易云音乐</span>
              <span :class="$style.providerAccount" :title="neteaseProfile?.nickname || ''">
                {{ neteaseProfile?.nickname || (neteaseIsLoggedIn ? '已登录' : '未登录') }}
              </span>
            </span>
            <button
              type="button"
              :class="$style.providerAction"
              :aria-label="neteaseIsLoggedIn ? '退出网易云音乐账号' : '登录网易云音乐账号'"
              @click="handleNeteaseAction"
            >{{ neteaseIsLoggedIn ? '退出' : '登录' }}</button>
          </div>
          <div v-if="isFeatureEnabled(appSetting, 'kugouRecommend')" :class="$style.providerRow">
            <span :class="[$style.providerMarker, $style.kugouMarker]" aria-hidden="true">K</span>
            <span :class="$style.providerInfo">
              <span :class="$style.providerName">{{ $t('kugou_account_name') }}</span>
              <span :class="$style.providerAccount" :title="kugouProfile?.nickname || ''">
                {{ kugouProfile?.nickname || (kugouIsLoggedIn ? $t('kugou_account_logged_in') : $t('kugou_account_logged_out')) }}
              </span>
            </span>
            <button
              type="button"
              :class="$style.providerAction"
              :aria-label="kugouIsLoggedIn ? $t('kugou_account_logout_label') : $t('kugou_account_login_label')"
              @click="handleKugouMusicAction"
            >{{ kugouIsLoggedIn ? $t('kugou_account_logout') : $t('kugou_account_login') }}</button>
          </div>
          <button
            v-if="isSettingInAccountMenu"
            type="button"
            :class="[$style.settingsAction, $style.settingsSeparator]"
            :aria-label="$t('setting')"
            @click="handleSettingClick"
          >
            <svg :class="$style.settingsActionIcon" version="1.1" xmlns="http://www.w3.org/2000/svg" xlink="http://www.w3.org/1999/xlink" viewBox="0 0 493.23 436.47" aria-hidden="true">
              <use xlink:href="#icon-setting" />
            </svg>
            <span>{{ $t('setting') }}</span>
          </button>
        </div>
      </transition>
    </div>
    <NavBar />
  </div>
</template>

<script setup>
import { isFeatureEnabled } from '@common/performance/featurePolicy'
import { computed, onBeforeUnmount, onMounted, ref, watch } from '@common/utils/vueTools'
import { useRoute, useRouter } from '@common/utils/vueRouter'
import { isFullscreen } from '@renderer/store'
import { appSetting } from '@renderer/store/setting'
import { getSidebarFontStyles } from '@common/utils/sidebarFontSize'
import { initNeteaseAccount, isLoggedIn as neteaseIsLoggedIn, logoutNeteaseAccount, profile as neteaseProfile, accountStatus as neteaseAccountStatus } from '@renderer/store/netease'
import { initQQMusicAccount, isLoggedIn as qqIsLoggedIn, logoutQQMusicAccount, profile as qqProfile, accountStatus as qqAccountStatus } from '@renderer/store/qqMusic'
import { initKugouMusicAccount, isLoggedIn as kugouIsLoggedIn, logoutKugouMusicAccount, profile as kugouProfile, accountStatus as kugouAccountStatus } from '@renderer/store/kugouMusic'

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
  --sidebar-gap: calc(10px * var(--sidebar-scale));
  --sidebar-tool-size: calc(28px * var(--sidebar-scale));
  // box-shadow: 0 0 5px rgba(0, 0, 0, .3);
  transition: @transition-normal;
  transition-property: background-color;
  // background-color: @color-theme-sidebar;
  // background-color: @color-aside-background;
  // border-right: 2px solid var(--color-primary);
  -webkit-app-region: drag;
  -webkit-user-select: none;
  display: flex;
  flex-flow: column nowrap;
  padding: calc(8px * var(--sidebar-scale)) calc(12px * var(--sidebar-scale));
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
  width: 100%;
  margin: calc(2px * var(--sidebar-scale)) 0 calc(8px * var(--sidebar-scale));
  z-index: 2;
  -webkit-app-region: no-drag;
}

.logo {
  box-sizing: border-box;
  width: 100%;
  min-height: calc(44px * var(--sidebar-scale));
  padding: calc(5px * var(--sidebar-scale)) calc(8px * var(--sidebar-scale));
  display: flex;
  align-items: center;
  gap: calc(8px * var(--sidebar-scale));
  color: var(--color-font);
  text-align: left;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--color-font) 12%, transparent);
  background-color: transparent;
  cursor: pointer;
  -webkit-app-region: no-drag;
  transition: background-color @transition-fast, border-color @transition-fast;

  &:hover,
  &.open {
    background-color: color-mix(in srgb, var(--color-font) 6%, transparent);
    border-color: color-mix(in srgb, var(--color-font) 18%, transparent);
  }

  &:active {
    background-color: color-mix(in srgb, var(--color-font) 10%, transparent);
  }

  &:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: -2px;
  }
}

.avatarBox {
  flex: none;
  width: calc(32px * var(--sidebar-scale));
  height: calc(32px * var(--sidebar-scale));
  border-radius: 7px;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: color-mix(in srgb, var(--color-font) 7%, transparent);
  color: var(--color-nav-font);
}

.avatarFallback {
  font-size: calc(12px * var(--sidebar-scale));
  font-weight: 700;
  letter-spacing: 0.5px;
}

.accountMeta {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-flow: column nowrap;
  justify-content: center;
  gap: 1px;
}

.accountName {
  display: block;
  min-width: 0;
  color: var(--color-font);
  font-size: var(--sidebar-navigation-font-size, 13px);
  font-weight: 600;
  line-height: 1.25;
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
  font-size: calc(11px * var(--sidebar-scale));
  line-height: 1.2;
  .mixin-ellipsis-1();
}

.accountChevron {
  flex: none;
  width: calc(12px * var(--sidebar-scale));
  height: calc(12px * var(--sidebar-scale));
  color: var(--color-font-label);
  opacity: 0.75;

  .open & {
    transform: rotate(180deg);
  }
}

.accountPopover {
  position: absolute;
  left: calc(100% + 8px);
  top: 0;
  z-index: 8;
  width: 238px;
  padding: 8px;
  box-sizing: border-box;
  border-radius: 8px;
  background-color: var(--color-main-background);
  box-shadow: var(--shadow-soft);
  color: var(--color-font);

  &:before {
    content: '';
    position: absolute;
    left: -6px;
    top: calc(16px * var(--sidebar-scale));
    width: 12px;
    height: 12px;
    background-color: inherit;
    transform: rotate(45deg);
  }

}

.providerRow {
  position: relative;
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr) 44px;
  align-items: center;
  column-gap: 8px;
  height: 54px;
  padding: 0 4px;
  box-sizing: border-box;

  & + & {
    border-top: 1px solid var(--color-button-background-hover);
  }
}

.providerMarker {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background-color: var(--color-button-background-hover);
  color: var(--color-primary);
  font-size: 13px;
  font-weight: bold;
}

.kugouMarker {
  color: #168be0;
}

.providerInfo {
  display: flex;
  flex-flow: column nowrap;
  justify-content: center;
  min-width: 0;
}

.providerName,
.providerAccount {
  display: block;
  min-width: 0;
  .mixin-ellipsis-1();
}

.providerName {
  color: var(--color-font);
  font-size: 13px;
  line-height: 20px;
}

.providerAccount {
  color: var(--color-font-label);
  font-size: 12px;
  line-height: 18px;
}

.providerAction {
  position: relative;
  width: 44px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background-color: transparent;
  color: var(--color-font);
  cursor: pointer;
  font-size: 13px;
  transition: background-color @transition-normal, color @transition-normal;

  &:hover {
    color: var(--color-primary);
    background-color: var(--color-button-background-hover);
  }

  &:active {
    background-color: var(--color-button-background-active);
  }
}

.settingsAction {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  height: 44px;
  padding: 0 12px;
  box-sizing: border-box;
  border: 0;
  border-radius: 6px;
  background-color: transparent;
  color: var(--color-font);
  cursor: pointer;
  font-size: 13px;
  text-align: left;
  transition: background-color @transition-normal, color @transition-normal;

  &:hover {
    color: var(--color-primary);
    background-color: var(--color-button-background-hover);
  }

  &:active {
    background-color: var(--color-button-background-active);
  }
}

.settingsSeparator {
  border-top: 1px solid var(--color-button-background-hover);
}

.settingsActionIcon {
  width: 20px;
  height: 20px;
  flex: none;
}

.avatar {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

</style>
