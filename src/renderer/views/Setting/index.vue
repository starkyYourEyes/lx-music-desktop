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
              {{ item.title }}
            </h2>
          </li>
        </ul>
      </div>
    </div>
    <div ref="dom_content_ref" class="scroll" :class="$style.setting">
      <dl>
        <component :is="avtiveComponentName" />
      </dl>
    </div>
  </div>
</template>

<script>
import { ref, computed, nextTick, watch, defineAsyncComponent, onBeforeUnmount } from '@common/utils/vueTools'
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
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.main {
  display: flex;
  flex-flow: row nowrap;
  height: 100%;
}

.toc {
  // Its texts start where the titles of the other pages do.
  flex: 0 0 clamp(8.75rem, 20%, 12.5rem);
  box-sizing: border-box;
  overflow-y: scroll;
  padding: 24px 4px 16px (@page-padding - 8px);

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
  border-top: 1px solid var(--color-line);
  padding-top: 12px;
}
.tocGroupTitle {
  padding: 0 8px 4px;
  font-size: 12px;
  line-height: 1.5;
  font-weight: normal;
  color: var(--color-font-label);
  .mixin-ellipsis-1();
}
.tocH2 {
  min-height: 32px;
  box-sizing: border-box;
  padding: 5px 8px;
  border-radius: @radius-control;
  font-size: 13px;
  line-height: 22px;
  font-weight: 400;
  color: var(--color-font);
  cursor: pointer;
  .mixin-ellipsis-1();

  &:hover {
    background-color: var(--color-fill);
  }
  &.active {
    font-weight: 600;
    background-color: var(--color-fill-strong);
    cursor: default;
  }
  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: -2px;
  }
}

.setting {
  flex: auto;
  min-width: 0;
  height: 100%;
  box-sizing: border-box;
  padding: 0 (@page-padding - 6px) 26px 22px;
  overflow-y: auto;
  scrollbar-gutter: stable;
  position: relative;
  font-size: 14px;

  :global {
    // No wider than this, or the switch at the end of a row is too far from its text.
    dl {
      max-width: 900px;
      margin: 0;
    }

    dt {
      display: flex;
      align-items: center;
      gap: 10px;
      margin: 0;
      padding: 12px 0 14px;
      font-size: 26px;
      font-weight: 650;
      line-height: 42px;
      letter-spacing: -.01em;
      color: var(--color-font);

      + dd h3 {
        margin-top: 0;
      }

      &.section-title {
        padding: 18px 0 10px;
        font-size: 18px;
        line-height: 1.35;
        letter-spacing: 0;
      }
    }

    dd {
      margin: 0 0 12px;
      padding: 18px 20px;
      box-sizing: border-box;
      .mixin-panel();

      &:not(.setting-group) > div {
        padding: 0;
      }

      &.setting-group {
        padding: 4px 0;

        > h3 {
          margin: 0;
          padding: 14px 20px 6px;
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
      padding: 12px 20px;
    }
    // A text to type in, at the end of its row
    .setting-field {
      box-sizing: border-box;
      width: 340px;
      max-width: 100%;
      height: 32px;
      padding: 0 10px;
      font-size: 13px;
    }
    .setting-field[disabled] {
      opacity: .75; // what it says still matters while it is locked
    }
    .setting-buttons {
      display: flex;
      flex-flow: row wrap;
      gap: 10px;
    }
    .help-btn {
      display: inline-grid;
      place-items: center;
      width: 32px;
      height: 32px;
      padding: 0;
      border: none;
      border-radius: @radius-control;
      color: var(--color-font-label);
      background: none;
      cursor: pointer;

      .svg-icon {
        width: 20px;
        height: 20px;
      }

      &:hover {
        color: var(--color-font);
        background-color: var(--color-fill);
      }
      &:focus-visible {
        outline: 2px solid var(--color-accent);
        outline-offset: -2px;
      }
    }
    // A slider with its number beside it
    .range-control {
      display: flex;
      align-items: center;
      gap: 8px;
      color: var(--color-font-label);

      input[type="range"] {
        width: 180px;
        max-width: 36vw;
        margin: 0;
        accent-color: var(--color-accent-font); // with a lighter colour the browser draws the track dark
        cursor: pointer;

        &:disabled {
          cursor: default;
        }
      }

      input[type="number"] {
        box-sizing: border-box;
        width: 62px;
        height: 32px;
        text-align: center;
      }
    }
    h3 {
      color: var(--color-font);
      font-size: 15px;
      line-height: 1.4;
      font-weight: 650;
      margin: 0 0 14px;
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
  }
}

@media (max-height: 640px) {
  .toc {
    padding: 12px 4px 12px 10px;
  }
  .setting {
    padding: 0 12px 18px 14px;

    :global(dt:not(.section-title)) {
      padding: 2px 0 6px;
      font-size: 20px;
      line-height: 38px;
    }
  }
}
</style>
