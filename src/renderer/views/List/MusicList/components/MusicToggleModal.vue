<template>
  <material-modal
    :show="show" :title="$t('list__toggle_source')" teleport="#view" bg-close
    width="46rem" max-width="90%" height="min(90%, 42rem)" max-height="90%" @close="handleClose" @after-leave="handleAfterLeave"
  >
    <main class="modal-body" :class="$style.main">
      <common-empty-state v-if="status == 'loading'" :class="$style.state" compact loading :message="$t('music_toggle__searching')" />
      <common-empty-state v-else-if="status == 'failed'" :class="$style.state" compact icon="ui-warning" :message="$t('list__load_failed')">
        <button type="button" class="pill-btn" @click="search">{{ $t('retry') }}</button>
      </common-empty-state>
      <template v-else>
        <base-tab v-model="source" :class="$style.tabs" :list="tabs" />
        <div v-if="list.length" ref="dom_list" class="scroll" :class="$style.list" role="radiogroup">
          <div v-for="item in list" :key="item.id" :class="[$style.row, { [$style.chosen]: item.id == chosen?.id }]">
            <base-checkbox
              :id="`music_toggle_${item.id}`" :class="$style.choice" name="music_toggle" need :model-value="chosen?.id ?? ''" :value="item.id"
              :aria-label="`${item.name} - ${item.singer}`" :disabled="item.id == musicInfo?.id" @change="chosen = item"
            >
              <song-item :music-info="item" />
            </base-checkbox>
            <button type="button" class="icon-btn" :aria-label="$t(isPreviewing(item) ? 'player__pause' : 'music_toggle__preview')" @click="handlePreview(item)">
              <svg-icon :name="isPreviewing(item) ? 'ui-pause' : 'ui-play'" />
            </button>
            <button type="button" class="icon-btn" :aria-label="$t('list__source_detail')" @click="openDetail(item)">
              <svg-icon name="ui-external" />
            </button>
          </div>
        </div>
        <common-empty-state v-else :class="$style.state" compact icon="ui-search" :message="$t('music_toggle__empty')" />
      </template>
    </main>
    <template #footer>
      <dl :class="$style.change">
        <template v-for="{ label, song } in change" :key="label">
          <dt>{{ $t(label) }}</dt>
          <dd v-if="song">
            <span :class="$style.name">{{ song.name }}</span>
            <song-tags :music-info="song" show-source />
            <span :class="$style.detail">{{ [song.singer, song.meta.albumName].filter(Boolean).join(' · ') }}</span>
            <span :class="$style.time">{{ song.interval }}</span>
          </dd>
          <dd v-else class="tip">{{ $t('music_toggle__choose') }}</dd>
        </template>
      </dl>
      <button type="button" class="pill-btn" @click="handleClose">{{ $t('btn_cancel') }}</button>
      <button type="button" class="pill-btn primary" :disabled="!chosen" @click="handleConfirm">{{ $t('music_toggle_confirm') }}</button>
    </template>
  </material-modal>
</template>

<script>
import { LIST_IDS } from '@common/constants'
import { openUrl } from '@common/utils/electron'
import { computed, markRawList, ref, shallowRef, watch } from '@common/utils/vueTools'
import { playTempPlayListItem, togglePlay } from '@renderer/core/player'
import { useI18n } from '@renderer/plugins/i18n'
import { getSourceI18nPrefix } from '@renderer/store'
import { addTempPlayList } from '@renderer/store/player/action'
import { isPlay, playMusicInfo } from '@renderer/store/player/state'
import { toNewMusicInfo, toOldMusicInfo } from '@renderer/utils'
import musicSdk from '@renderer/utils/musicSdk'
import SongItem from '../../components/SongItem.vue'
import SongTags from '../../components/SongTags.vue'

export default {
  name: 'MusicToggleModal',
  components: {
    SongItem,
    SongTags,
  },
  props: {
    show: {
      type: Boolean,
      default: false,
    },
    /** The song in the playlist that is to be replaced. */
    musicInfo: {
      type: Object,
      default: null,
    },
  },
  emits: ['update:show', 'toggle'],
  setup(props, { emit }) {
    const t = useI18n()
    /** `loading`, `failed` or `ready` */
    const status = ref('loading')
    /** The songs that were found on each platform that has answered */
    const results = shallowRef({})
    const source = ref('')
    const chosen = shallowRef(null)
    const dom_list = ref(null)

    const tabs = computed(() => {
      const prefix = getSourceI18nPrefix()
      return Object.keys(results.value).map(id => ({ id, label: t(prefix + id) }))
    })
    const list = computed(() => results.value[source.value] ?? [])
    const change = computed(() => [
      { label: 'music_toggle__from', song: props.musicInfo },
      { label: 'music_toggle__to', song: chosen.value },
    ])

    let searchId = 0
    const search = async() => {
      const id = ++searchId
      const { name, singer, interval, meta, source: oldSource } = props.musicInfo
      status.value = 'loading'
      const found = await musicSdk.searchMusic({ name, singer, source: '', albumName: meta.albumName, interval: interval ?? '' }).catch(() => [])
      if (id != searchId) return
      // Platforms that did not answer are left out. If none did, it is more likely the network than the song.
      if (!found.length) {
        status.value = 'failed'
        return
      }
      results.value = Object.fromEntries(found.map(({ source, list }) => [source, markRawList(list.map(toNewMusicInfo))]))
      // Who opens this wants away from where the song is now.
      const best = found.filter(({ list }) => list.length)
      source.value = (best.find(({ source }) => source != oldSource) ?? best[0] ?? found[0]).source
      status.value = 'ready'
    }
    watch(() => props.show, show => {
      if (!show) return
      chosen.value = null
      void search()
    })
    watch(source, () => { dom_list.value?.scrollTo(0, 0) })

    const handleClose = () => {
      emit('update:show', false)
    }
    // A hundred songs that nobody looks at any more
    const handleAfterLeave = () => {
      if (props.show) return
      searchId++
      results.value = {}
    }

    const handleConfirm = () => {
      emit('toggle', chosen.value)
    }

    const openDetail = musicInfo => {
      const url = musicSdk[musicInfo.source]?.getMusicDetailPageUrl(toOldMusicInfo(musicInfo))
      if (!url) return
      void openUrl(url)
    }

    const isInPlayer = musicInfo => playMusicInfo.musicInfo?.id == musicInfo.id
    const isPreviewing = musicInfo => isPlay.value && isInPlayer(musicInfo)
    // Who listens to a song most likely wants it.
    const handlePreview = musicInfo => {
      if (musicInfo.id != props.musicInfo.id) chosen.value = musicInfo
      if (isInPlayer(musicInfo)) {
        togglePlay()
        return
      }
      const hasSong = !!playMusicInfo.musicInfo
      addTempPlayList([{ listId: LIST_IDS.PLAY_LATER, musicInfo, isTop: true }])
      if (hasSong) playTempPlayListItem(0)
    }

    return {
      status,
      source,
      tabs,
      results,
      list,
      dom_list,
      chosen,
      change,
      search,
      handleClose,
      handleAfterLeave,
      handleConfirm,
      openDetail,
      isPreviewing,
      handlePreview,
    }
  },
}
</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.main:global(.modal-body) {
  display: flex;
  flex-flow: column nowrap;
  padding: 0;
}

.main .state {
  flex: auto;
  justify-content: center;
}

.tabs {
  flex: none;
  padding: 0 @modal-padding;
}

.list {
  flex: auto;
  min-height: 0;
  margin-top: 6px;
  padding: 0 6px 0 12px;
  scrollbar-gutter: stable;
}

.row {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 0 8px 0 12px;
  border-radius: @radius-control;

  &:hover {
    background-color: var(--color-fill);
  }

  &.chosen {
    background-color: color-mix(in srgb, var(--color-accent) 14%, transparent);
  }
}

.choice {
  flex: auto;
  min-width: 0;

  label {
    gap: 14px;
    height: 54px;
    padding-right: 8px;
    cursor: pointer;
  }
}

.change {
  flex: 1 1 240px;
  min-width: 0;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 2px 12px;
  margin-right: 12px;
  font-size: 13px;
  line-height: 1.5;

  dt {
    color: var(--color-font-label);
  }
  dd {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  // As behind the titles in a list
  :global(.badge) {
    flex: none;
    padding: .2em .35em .1em;
    line-height: 1;
    font-weight: 500;
  }
}

.name {
  flex: 0 1 auto;
  min-width: 0;
  font-weight: 550;
  .mixin-ellipsis-1();
}

.detail {
  flex: 0 4 auto;
  min-width: 0;
  margin-left: 4px;
  color: var(--color-font-label);
  .mixin-ellipsis-1();
}

.time {
  flex: none;
  margin-left: auto;
  padding-left: 8px;
  font-variant-numeric: tabular-nums;
  color: var(--color-font-label);
}
</style>
