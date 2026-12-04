<template>
  <div :class="$style.main">
    <div class="scroll" :class="[$style.toc, { [$style.scrollbarVisible]: isTocScrolling }]" @scroll.passive="handleTocScroll">
      <div v-for="group in tocGroups" :key="group.id" :class="[$style.tocGroup, { [$style.tocGroupPlain]: !group.title }]">
        <h3 v-if="group.title" :class="$style.tocGroupTitle">{{ group.title }}</h3>
        <ul :class="$style.tocList" role="toolbar" :aria-label="group.title || undefined">
          <li v-for="item in group.items" :key="item.id" :class="$style.tocListItem" role="presentation">
            <h2
              :class="[$style.tocH2, {[$style.active]: avtiveComponentName == item.id }]"
              role="tab" tabindex="0" :aria-selected="avtiveComponentName == item.id"
              :aria-label="item.title" ignore-tip @click="toggleTab(item.id)" @keydown.enter="toggleTab(item.id)" @keydown.space.prevent="toggleTab(item.id)"
            >
              <transition name="list-active">
                <svg-icon v-if="avtiveComponentName == item.id" name="angle-right-solid" :class="$style.activeIcon" />
              </transition>
              {{ item.title }}
            </h2>
          </li>
        </ul>
      </div>
    </div>
    <div ref="dom_content_ref" class="scroll" :class="$style.setting">
      <dl>
        <component :is="avtiveComponentName" />
        <!-- <SettingBasic />
        <SettingPlay />
        <SettingPlayDetail />
        <SettingDesktopLyric />
        <SettingList />
        <SettingDownload />
        <SettingSync />
        <SettingHotKey />
        <SettingNetwork />
        <SettingBackup />
        <SettingOther />
        <SettingAbout /> -->
      </dl>
    </div>
  </div>
</template>

<script>
import { ref, computed, nextTick, watch, defineAsyncComponent, onBeforeUnmount } from '@common/utils/vueTools'
// import { currentStting } from './setting'
import { useI18n } from '@renderer/plugins/i18n'
import { useRoute, useRouter, onBeforeRouteLeave, onBeforeRouteUpdate } from '@common/utils/vueRouter'
import { requestPerformanceLeave } from '@renderer/store/performance'

const SettingGeneral = defineAsyncComponent(async() => import('./components/SettingGeneral.vue'))
const SettingAppearance = defineAsyncComponent(async() => import('./components/SettingAppearance.vue'))
const SettingSource = defineAsyncComponent(async() => import('./components/SettingSource.vue'))
const SettingPlay = defineAsyncComponent(async() => import('./components/SettingPlay.vue'))
const SettingLyric = defineAsyncComponent(async() => import('./components/SettingLyric.vue'))
const SettingRecommend = defineAsyncComponent(async() => import('./components/SettingRecommend.vue'))
const SettingList = defineAsyncComponent(async() => import('./components/SettingList.vue'))
const SettingLocalMusic = defineAsyncComponent(async() => import('./components/SettingLocalMusic.vue'))
const SettingDownload = defineAsyncComponent(async() => import('./components/SettingDownload.vue'))
const SettingSync = defineAsyncComponent(async() => import('./components/SettingSync/index.vue'))
const SettingHotKey = defineAsyncComponent(async() => import('./components/SettingHotKey.vue'))
const SettingNetwork = defineAsyncComponent(async() => import('./components/SettingNetwork.vue'))
const SettingBackup = defineAsyncComponent(async() => import('./components/SettingBackup.vue'))
const SettingStorage = defineAsyncComponent(async() => import('./components/SettingStorage.vue'))
const SettingListeningTime = defineAsyncComponent(async() => import('./components/SettingListeningTime.vue'))
const SettingAbout = defineAsyncComponent(async() => import('./components/SettingAbout.vue'))

// Pages merged into others by the settings regroup keep working as deep links.
const SETTING_PAGE_ALIASES = {
  SettingBasic: 'SettingAppearance',
  SettingOther: 'SettingStorage',
  SettingPlayDetail: 'SettingLyric',
  SettingDesktopLyric: 'SettingLyric',
  SettingOpenAPI: 'SettingNetwork',
}

const SettingPerformance = defineAsyncComponent(async() => import('./components/SettingPerformance.vue'))

export default {
  name: 'Setting',
  components: {
    SettingPerformance,
    SettingGeneral,
    SettingAppearance,
    SettingSource,
    SettingPlay,
    SettingLyric,
    SettingRecommend,
    SettingList,
    SettingLocalMusic,
    SettingDownload,
    SettingSync,
    SettingHotKey,
    SettingNetwork,
    SettingBackup,
    SettingStorage,
    SettingListeningTime,
    SettingAbout,
  },
  setup() {
    const t = useI18n()
    const route = useRoute()
    const router = useRouter()

    const dom_content_ref = ref(null)
    const isTocScrolling = ref(false)
    let tocScrollTimeout
    const handleTocScroll = () => {
      isTocScrolling.value = true
      clearTimeout(tocScrollTimeout)
      tocScrollTimeout = setTimeout(() => {
        isTocScrolling.value = false
      }, 3000)
    }
    onBeforeUnmount(() => {
      clearTimeout(tocScrollTimeout)
    })

    const tocGroups = computed(() => {
      return [
        {
          id: 'common',
          title: t('setting__group_common'),
          items: [
            { id: 'SettingGeneral', title: t('setting__general') },
            { id: 'SettingAppearance', title: t('setting__appearance') },
            { id: 'SettingPlay', title: t('setting__play') },
            { id: 'SettingLyric', title: t('setting__lyric') },
          ],
        },
        {
          id: 'content',
          title: t('setting__group_content'),
          items: [
            { id: 'SettingSource', title: t('setting__source') },
            { id: 'SettingList', title: t('setting__list_and_search') },
            { id: 'SettingRecommend', title: t('setting__recommend') },
            { id: 'SettingLocalMusic', title: t('setting__local_music_webdav') },
            { id: 'SettingDownload', title: t('setting__download') },
          ],
        },
        {
          id: 'connect',
          title: t('setting__group_connect'),
          items: [
            { id: 'SettingHotKey', title: t('setting__hot_key') },
            { id: 'SettingSync', title: t('setting__sync') },
            { id: 'SettingNetwork', title: t('setting__network_and_open_api') },
          ],
        },
        {
          id: 'system',
          title: t('setting__group_system'),
          items: [
            { id: 'SettingPerformance', title: t('setting__performance') },
            { id: 'SettingStorage', title: t('setting__storage') },
            { id: 'SettingBackup', title: t('setting__backup') },
          ],
        },
        {
          id: 'misc',
          title: '',
          items: [
            { id: 'SettingListeningTime', title: t('setting__listening_time') },
            { id: 'SettingAbout', title: t('setting__about') },
          ],
        },
      ]
    })
    const tocList = computed(() => tocGroups.value.flatMap(group => group.items.map(item => ({ ...item, group: group.id }))))

    const getRouteComponentName = () => {
      let name = Array.isArray(route.query.name) ? route.query.name[0] : route.query.name
      if (name && Object.hasOwn(SETTING_PAGE_ALIASES, name)) name = SETTING_PAGE_ALIASES[name]
      return name && tocList.value.some(t => t.id == name) ? name : null
    }

    const avtiveComponentName = ref(getRouteComponentName()
      ? getRouteComponentName()
      : tocList.value[0].id)

    const canLeave = async() => avtiveComponentName.value == 'SettingPerformance' ? requestPerformanceLeave() : true
    onBeforeRouteLeave(canLeave)
    onBeforeRouteUpdate(canLeave)

    const toggleTab = async id => {
      await router.replace({ path: '/setting', query: { ...route.query, name: id } })
    }
    const activateTab = id => {
      avtiveComponentName.value = id
      void nextTick(() => {
        dom_content_ref.value?.scrollTo({
          top: 0,
          behavior: 'smooth',
        })
      })
    }

    watch(() => route.query.name, () => {
      const name = getRouteComponentName()
      if (!name || avtiveComponentName.value == name) return
      activateTab(name)
    })

    return {
      tocGroups,
      tocList,
      avtiveComponentName,
      dom_content_ref,
      isTocScrolling,
      handleTocScroll,
      toggleTab,
    }
  },
  // mounted() {
  //   this.initTOC()
  // },
  // methods: {
  //   initTOC() {
  //     const list = this.$refs.dom_setting_list.children
  //     const toc = []
  //     let prevTitle
  //     for (const item of list) {
  //       if (item.tagName == 'DT') {
  //         prevTitle = {
  //           title: item.innerText.replace(/[（(].+?[)）]/, ''),
  //           id: item.getAttribute('id'),
  //           dom: item,
  //           children: [],
  //         }
  //         toc.push(prevTitle)
  //         continue
  //       }
  //       const h3 = item.querySelector('h3')
  //       if (h3) {
  //         prevTitle.children.push({
  //           title: h3.innerText.replace(/[（(].+?[)）]/, ''),
  //           id: h3.getAttribute('id'),
  //           dom: h3,
  //         })
  //       }
  //     }
  //     console.log(toc)
  //     this.toc.list = toc
  //   },
  //   handleListScroll(event) {
  //     // console.log(event.target.scrollTop)
  //   },
  // },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.main {
  display: flex;
  flex-flow: row nowrap;
  height: 100%;
  border-top: var(--color-list-header-border-bottom);
}

.toc {
  flex: 0 0 16%;
  overflow-y: scroll;
  padding-bottom: 10px;

  &:global(.scroll) {
    &::-webkit-scrollbar {
      width: 4px;
      height: 4px;
    }

    &::-webkit-scrollbar-thumb,
    &::-webkit-scrollbar-thumb:hover {
      background-color: transparent;
      transition: none;
    }

    &.scrollbarVisible::-webkit-scrollbar-thumb {
      background-color: rgba(128, 128, 128, .32);
    }

    &.scrollbarVisible::-webkit-scrollbar-thumb:hover {
      background-color: rgba(128, 128, 128, .48);
    }
  }
}
.tocGroup {
  + .tocGroup {
    margin-top: 14px;
  }
}
.tocGroupPlain {
  border-top: var(--color-list-header-border-bottom);
  padding-top: 8px;
}
.tocGroupTitle {
  padding: 0 10px 4px;
  font-size: 12px;
  line-height: 1.5;
  font-weight: normal;
  color: var(--color-font-label);
  .mixin-ellipsis-1();
}
.tocH2 {
  line-height: 1.5;
  .mixin-ellipsis-1();
  font-size: 13px;
  color: var(--color-font);
  padding: 8px 10px;
  transition: @transition-fast;
  transition-property: background-color, color;

  &:not(.active) {
    cursor: pointer;
    &:hover {
      background-color: var(--color-button-background-hover);
    }
  }
  &.active {
    color: var(--color-primary);
  }
}
.activeIcon {
  height: .9em;
  width: .9em;
  margin-left: -0.45em;
  vertical-align: -0.05em;
}
// .tocH3 {
//   font-size: 13px;
//   opacity: .8;
// }

// .tocList {
//   .tocList {
//     // padding-left: 15px;
//   }
// }
// .tocSubListItem {
//   padding-top: 10px;
// }

.setting {
  padding: 14px 20px 22px;
  font-size: 14px;
  box-sizing: border-box;
  overflow-y: auto;
  height: 100%;
  position: relative;
  width: 100%;

  :global {
    dl {
      max-width: 980px;
      margin: 0;
    }

    dt {
      display: flex;
      align-items: center;
      gap: 10px;
      color: var(--color-font);
      font-size: 20px;
      font-weight: 750;
      line-height: 1.2;
      padding: 0;
      margin: 12px 0 12px;

      + dd h3 {
        margin-top: 0;
      }

      &::before {
        content: '';
        display: block;
        width: 5px;
        height: 24px;
        border-radius: 999px;
        background: linear-gradient(180deg, var(--color-primary), var(--color-primary-light-300));
      }

      &.section-title {
        font-size: 15px;
        font-weight: 700;
        color: var(--color-font-label);
        margin: 26px 0 10px;

        &::before {
          display: none;
        }
      }
    }

    dd {
      margin: 0 0 14px;
      padding: 26px 30px;
      border: 1px solid var(--color-primary-alpha-800);
      border-radius: 8px;
      background: var(--color-surface-background);
      box-shadow: var(--shadow-soft);
      box-sizing: border-box;
      transition: @transition-fast;
      transition-property: border-color, background-color, box-shadow;

      &:hover {
        border-color: var(--color-primary-alpha-700);
        background: var(--color-surface-background-hover);
      }

      &:not(.setting-group) > div {
        padding: 0;
      }

      &.setting-group {
        padding: 4px 0;

        > h3 {
          margin: 0;
          padding: 18px 24px 6px;
        }
      }
    }
    // A path shown below its row: one line, ellipsised, still clickable.
    .setting-path {
      display: block;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: var(--color-font-label);
      font-size: 13px;
    }
    .setting-block {
      padding: 12px 24px;
    }
    h3 {
      color: var(--color-font);
      font-size: 16px;
      line-height: 1.35;
      font-weight: 720;
      margin: 0 0 22px;
    }
    .p {
      padding: 5px 0;
      line-height: 1.55;
      .btn {
        + .btn {
          margin-left: 10px;
        }
      }
    }

    .help-btn {
      padding: 0;
      margin: 0 0.4em;
      border: none;
      background: none;
      color: var(--color-button-font);
      cursor: pointer;
      transition: opacity 0.2s ease;
      &:hover {
        opacity: 0.7;
      }
    }
    .help-icon {
      margin: 0 0.4em;
    }
  }
}

// .btn-content {
//   display: inline-block;
//   transition: @transition-theme;
//   transition-property: opacity, transform;
//   opacity: 1;
//   transform: scale(1);

//   &.hide {
//     opacity: 0;
//     transform: scale(0);
//   }
// }


// :global(dt):target, :global(h3):target {
//   animation: highlight 1s ease;
// }

// @keyframes highlight {
//   from { background: yellow; }
//   to { background: transparent; }
// }

</style>

