<template>
  <div :class="$style.toolbar">
    <button v-if="dual" type="button" class="tool-btn" :aria-label="$t('mf__switch_lx')" @click="$emit('lx')">LX</button>
    <base-selection v-if="plugins.length" v-model="id" :list="plugins" item-key="id" item-name="alias" />
    <template v-if="parentEntry">
      <button type="button" class="icon-btn" :aria-label="$t('back')" @click="backToParent"><svg-icon name="ui-back" /></button>
      <span :class="$style.album" :title="parentEntry.name">{{ parentEntry.name }}</span>
    </template>
    <base-tab v-else-if="modes.length > 1" v-model="searchType" :list="modeTabs" :aria-label="$t('mf__search_type')" ignore-tip />
    <form v-if="selected?.importSheet" :class="$style.sheet" @submit.prevent="importSheet">
      <base-input v-model="url" type="url" :class="$style.url" :placeholder="$t('mf__sheet_url')" :aria-label="$t('mf__sheet_url')" ignore-tip required />
      <button type="submit" class="tool-btn" :disabled="!url.trim() || importing">{{ $t('mf__sheet') }}</button>
    </form>
  </div>
  <div :class="$style.results">
    <common-empty-state
      v-if="message" :class="$style.message"
      :message="message" :detail="hasPlugins ? '' : $t('mf__empty_detail')" :loading="message == $t('loading')" :icon="failed ? 'ui-warning' : message == $t('loading') ? 'ui-disc' : 'ui-search'"
    >
      <button v-if="!hasPlugins" type="button" class="pill-btn" @click="router.push({ path: '/setting', query: { name: 'SettingSource' } })"><svg-icon name="ui-settings" /><span>{{ $t('mf__empty_btn') }}</span></button>
      <div v-else-if="message != $t('loading')" :class="$style.actions">
        <button v-if="failed" type="button" class="pill-btn" @click="loadPage(page)"><svg-icon name="ui-sync" /><span>{{ $t('retry') }}</span></button>
        <button v-if="officialSearch" type="button" class="pill-btn" @click="openOfficialSearch"><svg-icon name="ui-external" /><span>{{ $t('mf__official_search') }}</span></button>
        <button v-if="page > 1" type="button" class="pill-btn" @click="loadPage(page - 1)"><svg-icon name="ui-back" /><span>{{ $t('back') }}</span></button>
      </div>
    </common-empty-state>
    <div v-else-if="kind" :class="$style.special" class="scroll">
      <div v-for="song in songs" :key="song.id" :class="$style.result">
        <div>
          <strong>{{ song.name }}</strong>
          <p>
            <template v-for="fact in [song.singer, song.meta.albumName, song.interval]"><span v-if="fact" :key="fact">{{ fact }}</span></template>
          </p>
        </div>
        <button v-if="(kind == 'official' || kind == 'lyric') && getMFDetailPage(song, selected?.platform)" type="button" class="tool-btn" @click="openOfficial(song)">{{ $t('mf__official') }}</button>
        <button type="button" class="tool-btn" :disabled="!!preview" @click="openResult(song)">
          {{ preview == song.id ? $t('loading') : $t(resultAction) }}
        </button>
      </div>
      <div v-if="page > 1 || !isEnd" :class="$style.pages">
        <button type="button" class="icon-btn" :aria-label="$t('pagination__prev')" :disabled="page == 1" @click="loadPage(page - 1)"><svg-icon name="ui-back" /></button>
        <span>{{ $t('pagination__page', { num: page }) }}</span>
        <button type="button" class="icon-btn" :aria-label="$t('pagination__next')" :disabled="isEnd" @click="loadPage(page + 1)"><svg-icon name="ui-chevron-right" /></button>
      </div>
    </div>
    <material-online-list
      v-else :key="page" :page="page" :limit="songs.length" :total="(page + (isEnd ? 0 : 1)) * songs.length"
      :list="songs" check-api-source @play-list="playSearchSong(songs[$event])" @toggle-page="loadPage"
    >
      <template #trackAction="{ item }: { item: LX.Music.MusicInfoMF }">
        <button v-if="getMFDetailPage(item, selected?.platform)" type="button" :class="$style.link" @click.stop="openOfficial(item)">{{ $t('mf__official') }}</button>
        <button v-if="canPreview" type="button" :class="$style.link" :disabled="!!preview" @click.stop="openResult(item)">
          {{ preview == item.id ? $t('loading') : $t(isRadio ? 'mf__description' : 'mf__lyrics') }}
        </button>
      </template>
    </material-online-list>
  </div>
  <common-list-add-multiple-modal v-model:show="isShowSheet" :music-list="sheetSongs" teleport="#view" @confirm="url = ''" />
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from '@common/utils/vueTools'
import { getMFDetailPage, getMFSearchPage, type PluginInfo, type SearchPage } from '@common/musicFree'
import { openUrl } from '@common/utils/electron'
import { useRouter } from '@common/utils/vueRouter'
import { searchText } from '@renderer/store/search/state'
import { addHistoryWord } from '@renderer/store/search/action'
import { useI18n } from '@renderer/plugins/i18n'
import { dialog } from '@renderer/plugins/Dialog'
import { musicFree } from '@renderer/utils/ipc'
import { playSearchSong } from './MusicList/useList'

defineProps<{ dual: boolean }>()
defineEmits(['lx'])
const t = useI18n()
const router = useRouter()
const plugins = shallowRef<PluginInfo[]>([])
/** Not before they are counted is it known that there are none. */
const hasPlugins = ref(true)
const id = ref('')
const selected = computed(() => plugins.value.find(item => item.id == id.value))
// Previously installed plugins do not have the albumSearch flag in their header.
const hasAlbums = computed(() => selected.value?.albumSearch ??
  (selected.value?.platform == '猫耳FM' && selected.value.version == '0.1.4'))
const modeNames = {
  music: 'search__type_music',
  album: 'mf__albums',
  lyric: 'mf__lyric_search',
  charts: 'mf__charts',
  categories: 'mf__categories',
} as const
const resultActions = {
  album: 'mf__album',
  lyric: 'mf__lyrics',
  chart: 'mf__open_chart',
  category: 'mf__open_category',
  playlist: 'songlist__import_input_show_btn',
} as const
type Mode = 'music' | 'album' | 'lyric' | 'charts' | 'categories'
type Container = Exclude<SearchPage['kind'], 'lyric' | 'official' | undefined>
const modes = computed(() => {
  const plugin = selected.value
  const list: Mode[] = []
  if (plugin?.search) list.push('music')
  if (hasAlbums.value) list.push('album')
  if (plugin?.lyricSearch) list.push('lyric')
  if (plugin?.charts) list.push('charts')
  if (plugin?.categories) list.push('categories')
  return list
})
const modeTabs = computed(() => modes.value.map(mode => ({ id: mode, label: t(modeNames[mode]) })))
const isRadio = computed(() => selected.value?.platform == '网易云电台' || selected.value?.platform == '网易专辑')
const canPreview = computed(() => isRadio.value || selected.value?.lyricSearch === true || ['udio', 'suno', '5sing'].includes(selected.value?.platform ?? ''))
const searchType = ref<Mode>('music')
const browsing = computed(() => searchType.value == 'charts' || searchType.value == 'categories')
const page = ref(1)
const isEnd = ref(true)
const message = ref(t('loading'))
const failed = ref(false)
const songs = shallowRef<LX.Music.MusicInfoMF[]>([])
const kind = ref<SearchPage['kind']>()
const resultAction = computed(() => kind.value == 'official' ? 'mf__description' : resultActions[kind.value ?? 'lyric'])
// One parent for albums or charts, two for category → playlist. Never retain a result page.
const parents = shallowRef<Array<{ name: string, kind: Container, track: string, fromPage: number }>>([])
const parentEntry = computed(() => parents.value[parents.value.length - 1])
const officialSearch = computed(() => !parentEntry.value && searchType.value == 'music' && message.value && message.value != t('loading')
  ? getMFSearchPage(selected.value?.platform, searchText.value)
  : undefined)
// A fresh VM handles each request. Retain only short continuation tokens for this query.
const cursors: Array<string | number> = []
const preview = ref('')
const importing = ref(false)
const url = ref('')
/** The songs behind the link, until a playlist is chosen for them. */
const sheetSongs = shallowRef<LX.Music.MusicInfoMF[]>([])
const isShowSheet = ref(false)
let generation = 0
let disposed = false

const loadPage = async(next: number) => {
  const current = ++generation
  const text = searchText.value.trim()
  preview.value = ''
  failed.value = false
  kind.value = undefined
  page.value = next
  songs.value = []
  if (!browsing.value && (!selected.value?.search || !text)) {
    message.value = t(selected.value?.search ? 'mf__search_hint' : 'mf__sheet_only')
    return
  }
  message.value = t('loading')
  try {
    const parent = parentEntry.value
    const params = { id: id.value, page: next }
    const type = searchType.value
    let result: SearchPage
    if (parent?.kind == 'album') result = await musicFree('album', { ...params, track: parent.track })
    else if (parent) result = await musicFree('browse', { ...params, kind: parent.kind, track: parent.track })
    else if (type == 'charts' || type == 'categories') result = await musicFree('browse', { ...params, kind: type })
    else {
      if (next == 1) void addHistoryWord(text)
      const cursor = cursors[next - 1]
      result = await musicFree('search', { ...params, text, ...(type != 'music' && { type }), ...(cursor != null && { cursor }) })
    }
    if (current != generation) return
    kind.value = result.kind
    songs.value = result.songs
    isEnd.value = result.isEnd
    if (result.nextCursor != null) {
      if (next < 128) cursors[next] = result.nextCursor
      else isEnd.value = true
    }
    message.value = result.songs.length ? '' : t('search__no_result')
  } catch (err) {
    if (current != generation) return
    failed.value = true
    const detail = err instanceof Error ? err.message : String(err)
    message.value = selected.value?.platform == '好听轻音乐' && selected.value.version == '0.1.2' && detail.includes('MF: private network denied')
      ? t('mf__http_blocked')
      : detail
  }
}

const openOfficialSearch = () => {
  if (officialSearch.value) void openUrl(officialSearch.value)
}

const openOfficial = (song: LX.Music.MusicInfoMF) => {
  const url = getMFDetailPage(song, selected.value?.platform)
  if (url) void openUrl(url)
}

const openResult = async(song: LX.Music.MusicInfoMF) => {
  if (kind.value && kind.value != 'lyric' && kind.value != 'official') {
    if (parents.value.length >= 2) return
    parents.value = [...parents.value, { name: song.name, kind: kind.value, track: song.meta.track, fromPage: page.value }]
    await loadPage(1)
    return
  }
  if (preview.value) return
  const current = generation
  preview.value = song.id
  try {
    const { lyric, tlyric, excerpt } = await musicFree('lyric', { id: id.value, track: song.meta.track })
    if (current != generation) return
    const text = [lyric, tlyric].filter(Boolean).join('\n\n')
    await dialog({ message: text || (excerpt ? t('mf__excerpt') + '\n\n' + excerpt : t('no_item')), selection: true })
  } catch (err) {
    if (current == generation) await dialog(err instanceof Error ? err.message : String(err))
  } finally {
    if (current == generation) preview.value = ''
  }
}

const backToParent = async() => {
  const next = parentEntry.value?.fromPage ?? 1
  parents.value = parents.value.slice(0, -1)
  await loadPage(next)
}

const importSheet = async() => {
  if (importing.value || !selected.value?.importSheet) return
  importing.value = true
  const plugin = id.value
  try {
    const tracks = await musicFree('sheet', { id: plugin, url: url.value.trim() })
    if (disposed || plugin != id.value) return
    if (!tracks.length) return await dialog(t('no_item'))
    sheetSongs.value = tracks
    isShowSheet.value = true
  } catch (err) {
    if (!disposed) await dialog(err instanceof Error ? err.message : String(err))
  } finally { importing.value = false }
}

watch(id, () => { searchType.value = modes.value[0] ?? 'music' })
watch([() => browsing.value ? '' : searchText.value, id, searchType], () => {
  parents.value = []
  cursors.length = 0
  if (id.value) void loadPage(1)
})
onBeforeUnmount(() => {
  disposed = true
  generation++
})
void musicFree('list', undefined).then(items => {
  if (disposed) return
  plugins.value = items
  hasPlugins.value = !!items.length
  if (!items.length) message.value = t('mf__empty')
  else id.value = (items.find(plugin => plugin.search) ?? items.find(plugin => plugin.charts === true || plugin.categories === true) ?? items[0]).id
}).catch(err => { message.value = err.message })
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.toolbar {
  flex: none;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 14px;
  min-height: 36px;
  padding: 4px @page-padding 8px;
}
.link {
  flex: none;
  padding: 2px 4px;
  color: var(--color-font-label);
  font-size: 12px;
  cursor: pointer;
  &:hover, &:focus-visible {
    text-decoration: underline;
  }
}
.sheet {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
}
.sheet .url {
  width: 190px;
  height: 34px;
  padding: 0 12px;
  border-radius: @radius-control;
}
.results {
  position: relative;
  flex: auto;
  min-height: 0;
}
.album {
  max-width: 40%;
  font-size: 14px;
  font-weight: 550;
  .mixin-ellipsis-1();
}
.message {
  height: 100%;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 6px;
}
.special {
  height: 100%;
  padding: 0 (@page-padding - 10px) 12px;
}
.result, .pages {
  display: flex;
  align-items: center;
  gap: 10px;
}
.result {
  min-height: 52px;
  padding: 5px 10px;
  border-radius: @radius-control;
  &:hover {
    background-color: var(--color-fill);
  }
  div {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  strong {
    font-size: 14.5px;
    font-weight: 550;
  }
  p {
    display: flex;
    flex-wrap: wrap;
    gap: 0 12px;
    margin-top: 3px;
    font-size: 13px;
    color: var(--color-font-label);
  }
}
.pages {
  justify-content: center;
  padding: 12px;
  font-size: 13.5px;
}

@media (max-height: 640px) {
  .toolbar {
    padding-left: 18px;
    padding-right: 18px;
  }
  .special {
    padding-left: 8px;
    padding-right: 8px;
  }
}
</style>
