<template>
  <div :class="$style.container">
    <music-free-search v-if="showMF" :dual="dual" @lx="useMusicFreeSearch = false" />
    <template v-else>
      <div :class="$style.toolbar">
        <base-tab v-model="source" :list="sources" @change="handleSourceChange" />
        <div :class="$style.options">
          <button v-if="dual" type="button" class="tool-btn" :aria-label="$t('mf__switch')" @click="useMusicFreeSearch = true">MF</button>
          <base-tab v-model="searchType" segmented :list="searchTypes" @change="handleTypeChange" />
        </div>
      </div>
      <div :class="$style.main">
        <song-list-list v-if="searchType == 'songlist'" v-show="searchText" :page="page" :source-id="source" />
        <music-list v-else v-show="searchText" :page="page" :source-id="source" />
        <blank-view :visible="!searchText" :source="source" />
      </div>
    </template>
  </div>
</template>

<script>
import { useRoute, useRouter } from '@common/utils/vueRouter'
import { unlessOutdated } from '@renderer/router'
import { appSetting } from '@renderer/store/setting'
import { searchText, useMusicFreeSearch } from '@renderer/store/search/state'
import { getSearchSetting, setSearchSetting } from '@renderer/utils/data'
import { sources as _sources } from '@renderer/store/search/music'

import MusicList from './MusicList/index.vue'
import SongListList from './SongListList/index.vue'
import BlankView from './components/BlankView.vue'
import { computed, ref, defineAsyncComponent } from '@common/utils/vueTools'
import { sourceNames } from '@renderer/store'

const source = ref('kw')
const searchType = ref(null)
const page = ref(1)

const verifyQueryParams = async(to, from, next) => {
  let _source = to.query.source
  let _type = to.query.type
  let _page = to.query.page

  if (_source == null || _type == null) {
    const setting = await getSearchSetting()
    _source ??= setting.source
    _type ??= setting.type

    next({
      path: to.path,
      query: { ...to.query, source: _source, type: _type, page: _page },
    })
    return
  }
  source.value = _source
  searchType.value = _type

  if (_page) page.value = parseInt(_page)

  if (to.query.text != null) {
    searchText.value = to.query.text
    if (!_page) page.value = 1
  }
  next()
  void setSearchSetting({ source: _source, type: _type })
}

export default {
  components: {
    MusicFreeSearch: defineAsyncComponent(async() => import(/* webpackChunkName: "music-free.search" */ './MusicFreeSearch.vue')),
    MusicList,
    SongListList,
    BlankView,
  },
  beforeRouteEnter: unlessOutdated(verifyQueryParams),
  beforeRouteUpdate: unlessOutdated(verifyQueryParams),
  setup() {
    const route = useRoute()
    const router = useRouter()

    const sources = _sources.map(id => {
      return {
        id,
        label: sourceNames.value[id],
      }
    })
    const handleSourceChange = (id) => {
      void router.replace({
        path: route.path,
        query: {
          ...route.query,
          source: id,
          page: 1,
        },
      })
    }

    const searchTypes = computed(() => {
      return [
        { label: window.i18n.t('search__type_music'), id: 'music' },
        { label: window.i18n.t('search__type_songlist'), id: 'songlist' },
      ]
    })
    const handleTypeChange = (type) => {
      void router.replace({
        path: route.path,
        query: {
          ...route.query,
          type,
          page: 1,
        },
      })
    }


    const dual = computed(() => appSetting['common.sourceFramework'] == 'dual')
    const showMF = computed(() => appSetting['common.sourceFramework'] == 'mf' || (dual.value && useMusicFreeSearch.value))
    return {
      dual,
      showMF,
      useMusicFreeSearch,
      sources,
      source,
      handleSourceChange,
      searchTypes,
      searchType,
      handleTypeChange,
      page,
      searchText,
    }
  },
}


</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.container {
  display: flex;
  flex-flow: column nowrap;
}

.toolbar {
  flex: none;
  display: flex;
  flex-flow: row wrap;
  align-items: center;
  gap: 4px 22px;
  padding: 4px @page-padding 8px;
}

.options {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
}

.main {
  position: relative;
  flex: auto;
}

@media (max-height: 640px) {
  .toolbar {
    padding-left: 18px;
    padding-right: 18px;
  }
}
</style>
