<template>
  <div :class="$style.container">
    <div :class="$style.list">
      <material-online-list
        ref="listRef"
        source-tag
        confirm-list-play
        :page="listDetailInfo.page"
        :limit="listDetailInfo.limit"
        :total="listDetailInfo.total"
        :list="listDetailInfo.list"
        :no-item="listDetailInfo.noItemLabel"
        :list-context-id="listContextId"
        :load-page-for-locate="loadPageForLocate"
        :direct-list-play="isDirectListPlay"
        @play-list="handlePlayList"
        @toggle-page="togglePage"
        @retry="handleRetry"
      >
        <template #header>
          <common-sleeve-header :title="info.name" :cover-url="coverPicUrl" :description="info.desc" :out="playState != 'none'">
            <template #meta>
              <span v-if="info.author" :class="$style.author">{{ info.author }}</span>
              <span v-if="info.total">{{ $t('list_profile__song_count', { count: info.total }) }}</span>
            </template>
            <common-play-all-button :state="playState" :disabled="playState == 'none' && !!listDetailInfo.noItemLabel" @click="handlePlay" />
            <button
              type="button" class="pill-btn" :disabled="!!listDetailInfo.noItemLabel"
              @click="addSongListDetail(listDetailInfo.id, listDetailInfo.source, listDetailInfo.info.name)"
            >
              <svg-icon :name="isCollected ? 'ui-heart-fill' : 'ui-heart'" />
              <span>{{ $t('list__collect') }}</span>
            </button>
            <button type="button" class="pill-btn" @click="handleBack">
              <svg-icon name="ui-back" />
              <span>{{ $t('back') }}</span>
            </button>
          </common-sleeve-header>
        </template>
      </material-online-list>
    </div>
  </div>
</template>

<script lang="ts">
import { computed, ref, watch } from '@common/utils/vueTools'
import { listDetailInfo } from '@renderer/store/songList/state'
import { clearListDetail, setVisibleListDetail } from '@renderer/store/songList/action'
import { useRouter } from '@common/utils/vueRouter'
import { unlessOutdated } from '@renderer/router'
import { isLoggedIn as qqIsLoggedIn, profile as qqProfile } from '@renderer/store/qqMusic'
import { userLists } from '@renderer/store/list/state'
import { useI18n } from '@renderer/plugins/i18n'
import { usePlaylistPlayback } from '../usePlaylistPlayback'
import { addSongListDetail, getTempListId } from './action'
import useList from './useList'
import useKeyBack from './useKeyBack'
import { useQQDailyRecommendDetailAccount, useQQDailyRecommendDetailCover } from './useQQDailyRecommendAccount'
import { QQ_DAILY_RECOMMEND_LIST_ID } from '@renderer/store/qqDailyRecommend/state'


const source = ref<LX.OnlineSource>('kw')
const id = ref<string>('')
const page = ref<number>(1)
const name = ref<string>('')
const picUrl = ref<string>('')
const refresh = ref<boolean>(false)


interface Query {
  source?: string
  id?: string
  page?: string
  name?: string
  picUrl?: string
  refresh?: 'true'
  fromName?: string
}

const verifyQueryParams = async function(this: any, to: { query: Query, path: string }, from: any, next: (route?: { path: string, query: Query }) => void) {
  let _source = to.query.source
  let _id = to.query.id
  let _page: string | undefined = to.query.page
  let _picUrl: string | undefined = to.query.picUrl
  let _refresh: 'true' | undefined = to.query.refresh

  if (_source == null || _id == null) {
    if (listDetailInfo.key) {
      _source = listDetailInfo.source
      _id = listDetailInfo.id
      _page = listDetailInfo.page.toString()
      _picUrl = listDetailInfo.info.img
    } else {
      setVisibleListDetail(false)
      next({ path: '/songList/list', query: {} })
      return
    }

    next({
      path: to.path,
      query: { ...to.query, source: _source, id: _id, page: _page, picUrl: _picUrl, refresh: _refresh },
    })
    return
  }
  next()
  setVisibleListDetail(true)
  source.value = _source as LX.OnlineSource
  id.value = _id
  page.value = _page ? parseInt(_page) : 1
  name.value = to.query.name ?? ''
  picUrl.value = _picUrl ?? ''
  refresh.value = _refresh ? _refresh == 'true' : false
  // Without a name Back goes one step back. A playlist opened on the page of another one leaves like that one.
  if (to.query.fromName != null || from.path != to.path) window.lx.songListInfo.fromName = to.query.fromName ?? ''
}


export default {
  beforeRouteEnter: unlessOutdated(verifyQueryParams),
  beforeRouteUpdate: unlessOutdated(verifyQueryParams),
  // Whoever goes to the list of playlists is done with this one. From any other page it comes back.
  beforeRouteLeave(to: { path: string }) {
    if (to.path == '/songList/list') setVisibleListDetail(false)
  },
  setup() {
    const router = useRouter()
    const t = useI18n()
    const listContextId = ref('')
    const qqAccountKey = computed(() => qqIsLoggedIn.value ? qqProfile.value?.uin ?? null : null)
    // The Daily 30 row play button uses its dedicated queue. Double-clicks follow
    // the playlist confirmation preference through confirm-list-play.
    const isDirectListPlay = computed(() => source.value == 'tx' && id.value == QQ_DAILY_RECOMMEND_LIST_ID)

    const {
      listRef,
      listDetailInfo,
      getListData,
      handlePlayList,
    } = useList()


    let requestedPage = 1
    const togglePage = (page: number) => {
      requestedPage = page
      void getListData(source.value, id.value, page, refresh.value)
    }
    // A failure empties the store, its page included.
    const handleRetry = () => { togglePage(requestedPage) }

    const loadPageForLocate = async(page: number) => {
      await getListData(source.value, id.value, page, refresh.value, false)
    }

    const handleBack = () => {
      setVisibleListDetail(false)
      if (window.lx.songListInfo.fromName) void router.replace({ name: window.lx.songListInfo.fromName })
      else router.back()
    }

    useKeyBack(handleBack)

    useQQDailyRecommendDetailAccount({
      accountKey: qqAccountKey,
      source,
      id,
      page,
      refresh,
      clear: clearListDetail,
      reload: getListData,
    })
    const coverPicUrl = useQQDailyRecommendDetailCover({
      source,
      id,
      picUrl,
      detailImg: computed(() => listDetailInfo.info.img),
    })

    watch([source, id, page, refresh], async([_source, _id, _page, _refresh]) => {
      if (!_source || !_id) return router.replace({ path: '/songList/list' })
      listContextId.value = getTempListId(_id, _source)
      requestedPage = _page
      void getListData(_source, _id, _page, _refresh)
    }, {
      immediate: true,
    })

    // The store still has the previous playlist while this one loads.
    const info = computed(() => {
      const isLoaded = listDetailInfo.id == id.value
      return {
        name: [isLoaded ? listDetailInfo.info.name : '', name.value].find(Boolean) ?? t('search__type_songlist'),
        author: isLoaded ? listDetailInfo.info.author : '',
        desc: isLoaded ? listDetailInfo.info.desc : '',
        total: isLoaded ? listDetailInfo.total : 0,
      }
    })
    const isCollected = computed(() => userLists.some(list => {
      return list.source == source.value && list.sourceListId == id.value && !list.id.startsWith('platform:')
    }))
    const { getPlayState, togglePlaylist } = usePlaylistPlayback()
    const playState = computed(() => getPlayState(id.value, source.value))
    const handlePlay = () => {
      // The first page is where the playlist starts, whichever page is open.
      void togglePlaylist(id.value, source.value, listDetailInfo.page == 1 ? listDetailInfo.list : undefined)
    }

    return {
      info,
      coverPicUrl,
      isCollected,
      playState,
      handlePlay,
      listDetailInfo,
      listContextId,
      isDirectListPlay,
      listRef,
      togglePage,
      handleRetry,
      loadPageForLocate,
      addSongListDetail,
      handlePlayList,
      handleBack,
    }
  },
}
</script>

<style lang="less" module>
.container {
  display: flex;
  flex-flow: column nowrap;
}

.list {
  position: relative;
  width: 100%;
  min-height: 0;
  flex: auto;
  height: 100%;
}

.author {
  margin-right: 14px;
}
</style>
