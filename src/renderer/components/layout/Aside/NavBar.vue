<template>
  <div :class="$style.menu">
    <button
      type="button" :class="[$style.link, $style.drawerToggle]" :aria-expanded="expanded"
      :aria-label="$t(expanded ? 'sidebar_collapse' : 'sidebar_expand')" @click="$emit('update:expanded', !expanded)"
    >
      <svg-icon name="ui-sidebar" :class="$style.pageIcon" />
      <span :class="$style.label">{{ $t('sidebar_collapse') }}</span>
    </button>
    <div class="scroll sidebar-scroll" :class="[$style.scrollArea, { [$style.scrollbarHidden]: !appSetting['common.isShowSidebarScrollbar'] }]">
      <div class="scroll" :class="[$style.mainMenus, { [$style.scrollbarHidden]: !appSetting['common.isShowSidebarScrollbar'] }]">
        <template v-if="providerMenus.length">
          <h2 :class="$style.caption">{{ $t('sidebar_platforms') }}</h2>
          <button
            type="button" :class="[$style.link, $style.compass, { [$style.active]: providerMenus.some(item => isActive(item.name)) }]"
            :aria-label="$t('sidebar_platforms')" @click="$emit('update:expanded', true)"
          >
            <svg-icon name="ui-compass" :class="$style.pageIcon" />
          </button>
          <ul :class="[$style.list, $style.providers]" :style="{ '--provider-cols': providerMenus.length }" role="toolbar">
            <li v-for="item in providerMenus" :key="item.to" :class="$style.navItem" role="presentation">
              <router-link :class="[$style.link, $style.providerLink, { [$style.active]: isActive(item.name) }]" :to="item.to" :aria-label="item.tips" :aria-current="isActive(item.name) ? 'page' : undefined">
                <img :class="$style.providerLogo" :src="item.logo" alt="" draggable="false">
                <span :class="$style.providerLabel">{{ item.label }}</span>
              </router-link>
            </li>
          </ul>
        </template>
        <ul :class="[$style.list, $style.pages]" role="toolbar">
          <li v-for="item in mainMenus" v-show="item.enable" :key="item.to" :class="$style.navItem" role="presentation">
            <router-link
              :class="[$style.link, { [$style.active]: isActive(item.name) }]" :to="item.to"
              :aria-label="item.tips" :aria-current="isActive(item.name) ? 'page' : undefined"
            >
              <svg-icon :name="item.icon" :class="$style.pageIcon" />
              <span :class="$style.label">{{ item.tips }}</span>
            </router-link>
          </li>
          <li :class="$style.navItem" role="presentation">
            <button
              type="button" :class="$style.link" :aria-label="$t('songlist__import_input_show_btn')" aria-haspopup="dialog"
              data-leads-away @click="isShowOpenList = true"
            >
              <svg-icon name="ui-link" :class="$style.pageIcon" />
              <span :class="$style.label">{{ $t('songlist__import_input_show_btn') }}</span>
            </button>
          </li>
        </ul>
      </div>
      <MyList :list-id="activeListId" />
    </div>
    <ul v-if="!isSettingInAccountMenu" :class="[$style.list, $style.bottomMenus]" role="toolbar">
      <li v-for="item in bottomMenus" :key="item.to" :class="$style.navItem" role="presentation">
        <router-link :class="[$style.link, { [$style.active]: isActive(item.name) }]" :to="item.to" :aria-label="item.tips" :aria-current="isActive(item.name) ? 'page' : undefined">
          <svg-icon :name="item.icon" :class="$style.pageIcon" />
          <span :class="$style.label">{{ item.tips }}</span>
        </router-link>
      </li>
    </ul>
    <OpenListModal v-if="isMounted" v-model="isShowOpenList" />
  </div>
</template>

<script lang="ts">
import { getFeatureForPath, isFeatureEnabled } from '@common/performance/featurePolicy'
import { appSetting } from '@renderer/store/setting'
import { useI18n } from '@root/lang'
import { computed, onMounted, ref } from '@common/utils/vueTools'
import { useRoute } from '@common/utils/vueRouter'
import MyList from '@renderer/views/List/MyList/index.vue'
import OpenListModal from '@renderer/views/songList/List/components/OpenListModal.vue'
import neteaseMusicLogo from '@renderer/assets/images/providers/netease-music.svg'
import qqMusicLogo from '@renderer/assets/images/providers/qq-music.svg'
import kugouMusicLogo from '@renderer/assets/images/providers/kugou-music.svg'

const providers = [
  { to: '/recommend', tips: 'netease_recommend', shortLabel: 'sidebar_provider_netease', logo: neteaseMusicLogo, name: 'Recommend' },
  { to: '/qq-recommend', tips: 'qq_recommend', shortLabel: 'sidebar_provider_qq_music', logo: qqMusicLogo, name: 'QQRecommend' },
  { to: '/kg-recommend', tips: 'kugou_recommend', shortLabel: 'sidebar_provider_kugou', logo: kugouMusicLogo, name: 'KugouRecommend' },
] as const

const menuList = [
  { to: '/local-music', tips: 'local_music', icon: 'ui-music-folder', name: 'LocalMusic' },
  { to: '/cloud-disk', tips: 'cloud_disk', icon: 'ui-cloud', name: 'CloudDisk' },
  { to: '/recent-play', tips: 'recent_play', icon: 'ui-clock', name: 'RecentPlay' },
  { to: '/download', tips: 'download', icon: 'ui-download', name: 'Download' },
  { to: '/setting', tips: 'setting', icon: 'ui-settings', name: 'Setting' },
] as const

export default {
  name: 'NavBar',
  components: { MyList, OpenListModal },
  props: {
    // Only small windows, where the sidebar is a bar of icons, make a difference between the two.
    expanded: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['update:expanded'],
  setup() {
    const t = useI18n()
    const route = useRoute()
    const activeListId = computed(() => route.path == '/list' && typeof route.query.id == 'string' ? route.query.id : '')
    const isActive = (name: string) => route.meta.name == name
    const providerMenus = computed(() => providers.filter(item => isFeatureEnabled(appSetting, getFeatureForPath(item.to)!)).map(item => ({ ...item, tips: t(item.tips), label: t(item.shortLabel) })))
    const menus = computed(() => menuList.map(item => ({
      ...item,
      tips: t(item.tips),
      enable: item.name == 'Download' ? appSetting['download.enable'] : true,
    })))
    const mainMenus = computed(() => menus.value.filter(item => item.name != 'Setting'))
    const bottomMenus = computed(() => menus.value.filter(item => item.name == 'Setting'))
    const isSettingInAccountMenu = computed(() => appSetting['common.sidebarSettingLocation'] == 'accountMenu')
    const isShowOpenList = ref(false)
    // The sidebar mounts before #view, which the dialog goes to.
    const isMounted = ref(false)
    onMounted(() => { isMounted.value = true })
    return { appSetting, activeListId, isActive, providerMenus, mainMenus, bottomMenus, isSettingInAccountMenu, isShowOpenList, isMounted }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.menu {
  flex: auto;
  display: flex;
  flex-flow: column nowrap;
  min-height: 0;
  min-width: 0;
  -webkit-app-region: no-drag;
}
.list {
  width: 100%;
  margin: 0;
  padding: 0;
  list-style: none;
}
// Pages and playlists scroll on their own, except in the small windows below.
.scrollArea { display: contents; }
.mainMenus {
  flex: 0 1 auto;
  min-height: 0;
  overflow-y: auto;

  &.scrollbarHidden::-webkit-scrollbar {
    width: 0;
    height: 0;
  }
}
.caption {
  margin-top: calc(4px * var(--sidebar-scale));
  padding: 0 calc(8px * var(--sidebar-scale));
  color: var(--color-font-label);
  font-size: var(--sidebar-title-font-size);
  font-weight: 400;
  line-height: max(calc(30px * var(--sidebar-scale)), calc(1.4 * var(--sidebar-title-font-size)));
  .mixin-ellipsis-1();
}
.providers {
  display: grid;
  grid-template-columns: repeat(var(--provider-cols, 3), minmax(0, 1fr));
  gap: 2px;
}
.pages {
  display: flex;
  flex-flow: column nowrap;
  gap: 1px;
  padding: calc(6px * var(--sidebar-scale)) 0;
}
.navItem {
  min-width: 0;
  flex: none;
}
.bottomMenus {
  flex: none;
  margin-top: calc(6px * var(--sidebar-scale));
  padding-top: calc(6px * var(--sidebar-scale));
  border-top: 1px solid var(--color-line);
}
.link {
  width: 100%;
  min-height: calc(36px * var(--sidebar-scale));
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: calc(12px * var(--sidebar-scale));
  padding: calc(4px * var(--sidebar-scale)) calc(8px * var(--sidebar-scale));
  border: none;
  border-radius: @radius-control;
  background-color: transparent;
  color: var(--color-nav-font);
  text-align: left;
  text-decoration: none;
  cursor: pointer;

  &.active {
    background-color: var(--color-fill-strong);
    font-weight: 600;
  }
  &:hover {
    color: var(--color-nav-font);
    &:not(.active) { background-color: var(--color-fill); }
  }
  &:active:not(.active) { background-color: var(--color-fill-strong); }
  &:focus-visible { outline: 2px solid var(--color-accent); outline-offset: -2px; }
}
.providerLink {
  flex-direction: column;
  justify-content: center;
  gap: calc(4px * var(--sidebar-scale));
  padding: calc(8px * var(--sidebar-scale)) 2px calc(7px * var(--sidebar-scale));
}
.providerLogo {
  flex: none;
  display: block;
  width: calc(22px * var(--sidebar-scale));
  height: calc(22px * var(--sidebar-scale));
  object-fit: contain;
}
.providerLabel {
  max-width: 100%;
  font-size: calc(12px * var(--sidebar-scale));
  line-height: 1.3;
  .mixin-ellipsis-1();
}
.link .pageIcon {
  flex: none;
  width: calc(20px * var(--sidebar-scale));
  height: calc(20px * var(--sidebar-scale));
}
.label {
  min-width: 0;
  font-size: var(--sidebar-navigation-font-size);
  line-height: 1.4;
  overflow-wrap: anywhere;
}

// The bar of icons of small windows, see #left in App.vue.
.menu .drawerToggle,
.menu .compass {
  display: none;
}
@container player-region (max-width: 56rem) {
  .menu .drawerToggle { display: flex; }
  .menu .scrollArea {
    flex: auto;
    display: flex;
    flex-flow: column nowrap;
    min-height: 0;
    // The scrollbar lies in the padding of the sidebar.
    scrollbar-gutter: stable;
    margin-right: -6px;
    &.scrollbarHidden {
      margin-right: 0;
      &::-webkit-scrollbar { width: 0; }
    }
  }
  .scrollArea .mainMenus {
    flex: none;
    overflow: visible;
  }
}
@container sidebar (max-width: 6rem) {
  .menu .scrollArea {
    margin-right: 0;
    &::-webkit-scrollbar { width: 0; }
  }
  .caption,
  .label,
  .list.providers {
    display: none;
  }
  .menu .compass { display: flex; }
  .link {
    justify-content: center;
    padding: 0;
  }
  .pages { padding-top: 0; }
}
</style>
