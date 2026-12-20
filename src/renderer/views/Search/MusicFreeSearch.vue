<template>
  <div :class="$style.header">
    <base-btn v-if="dual" min @click="$emit('lx')">‹ LX</base-btn>
    <label for="mf-search-plugin">MF</label>
    <select v-if="plugins.length" id="mf-search-plugin" v-model="id">
      <option v-for="item in plugins" :key="item.id" :value="item.id">{{ item.alias }}</option>
    </select>
    <select v-if="modes.length > 1 && !parentEntry" v-model="searchType" :aria-label="$t('mf__search_type')">
      <option v-for="mode in modes" :key="mode" :value="mode">{{ $t(modeNames[mode]) }}</option>
    </select>
    <base-btn v-if="parentEntry" min @click="backToParent">‹ {{ $t('back') }}</base-btn>
    <span v-if="parentEntry" :class="$style.album" :title="parentEntry?.name">{{ parentEntry?.name }}</span>
    <form v-if="selected?.importSheet" :class="$style.sheet" @submit.prevent="importSheet">
      <input v-model="url" type="url" :placeholder="$t('mf__sheet_url')" :aria-label="$t('mf__sheet_url')" required>
      <base-btn min type="submit" :disabled="!url.trim() || importing">{{ $t('mf__sheet') }}</base-btn>
    </form>
  </div>
  <div :class="$style.results">
    <div v-if="message" :class="$style.message" role="status">
      <p>{{ message }}</p>
      <base-btn v-if="officialSearch" min @click="openOfficialSearch">{{ $t('mf__official_search') }}</base-btn>
      <base-btn v-if="page > 1 && message != $t('loading')" min @click="loadPage(page - 1)">{{ $t('back') }}</base-btn>
    </div>
    <div v-else-if="kind" :class="$style.special" class="scroll">
      <div v-for="song in songs" :key="song.id" :class="$style.result">
        <div>
          <strong>{{ song.name }}</strong>
          <p>{{ [song.singer, song.meta.albumName, song.interval].filter(Boolean).join(' · ') }}</p>
        </div>
        <base-btn v-if="(kind == 'official' || kind == 'lyric') && getMFDetailPage(song, selected?.platform)" min @click="openOfficial(song)">{{ $t('mf__official') }}</base-btn>
        <base-btn min :disabled="!!preview" @click="openResult(song)">
          {{ preview == song.id ? $t('loading') : $t(resultAction) }}
        </base-btn>
      </div>
      <div v-if="page > 1 || !isEnd" :class="$style.pages">
        <base-btn min :disabled="page == 1" @click="loadPage(page - 1)">{{ $t('pagination__prev') }}</base-btn>
        {{ $t('pagination__page', { num: page }) }}
        <base-btn min :disabled="isEnd" @click="loadPage(page + 1)">{{ $t('pagination__next') }}</base-btn>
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
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from '@common/utils/vueTools'
import { LIST_IDS } from '@common/constants'
import { getMFDetailPage, getMFSearchPage, type PluginInfo, type SearchPage } from '@common/musicFree'
import { openUrl } from '@common/utils/electron'
import { searchText } from '@renderer/store/search/state'
import { addHistoryWord } from '@renderer/store/search/action'
import { addListMusics } from '@renderer/store/list/action'
import { useI18n } from '@renderer/plugins/i18n'
import { dialog } from '@renderer/plugins/Dialog'
import { musicFree } from '@renderer/utils/ipc'
import { playSearchSong } from './MusicList/useList'

defineProps<{ dual: boolean }>()
defineEmits(['lx'])
const t = useI18n()
const plugins = shallowRef<PluginInfo[]>([])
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
const isRadio = computed(() => selected.value?.platform == '网易云电台' || selected.value?.platform == '网易专辑')
const canPreview = computed(() => isRadio.value || selected.value?.lyricSearch === true || ['udio', 'suno', '5sing'].includes(selected.value?.platform ?? ''))
const searchType = ref<Mode>('music')
const browsing = computed(() => searchType.value == 'charts' || searchType.value == 'categories')
const page = ref(1)
const isEnd = ref(true)
const message = ref(t('loading'))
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
let generation = 0
let disposed = false

const loadPage = async(next: number) => {
  const current = ++generation
  const text = searchText.value.trim()
  preview.value = ''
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
    message.value = result.songs.length ? '' : t('no_item')
  } catch (err) {
    if (current != generation) return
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
    if (!await dialog.confirm(t('mf__sheet_confirm', { count: tracks.length })) || disposed || plugin != id.value) return
    await addListMusics(LIST_IDS.DEFAULT, tracks)
    url.value = ''
    await dialog(t('mf__sheet_done'))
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
  if (!items.length) message.value = t('mf__empty')
  else id.value = (items.find(plugin => plugin.search) ?? items.find(plugin => plugin.charts === true || plugin.categories === true) ?? items[0]).id
}).catch(err => { message.value = err.message })
</script>

<style lang="less" module>
.header, .sheet {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.header {
  padding: 4px 8px 8px;
  select, input {
    min-width: 0;
    max-width: 190px;
    height: 28px;
    border: 1px solid var(--color-300);
    border-radius: 4px;
    padding: 0 6px;
    color: var(--color-font);
    font: inherit;
    background: var(--color-button-background);
  }
}
.link {
  flex: none;
  padding: 2px 4px;
  color: var(--color-600);
  font-size: 12px;
  cursor: pointer;
  &:hover, &:focus-visible {
    text-decoration: underline;
  }
}
.sheet {
  margin-left: auto;
}
.results {
  position: relative;
  flex: auto;
  min-height: 0;
}
.album {
  max-width: 40%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.special {
  position: absolute;
  inset: 0;
  overflow-y: auto;
}
.result, .pages {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
}
.result {
  border-bottom: 1px solid var(--color-100);
  div {
    flex: 1;
    overflow-wrap: anywhere;
  }
  p {
    color: var(--color-500);
    font-size: 12px;
    margin-top: 4px;
  }
}
.pages {
  justify-content: center;
}
.message {
  text-align: center;
  color: var(--color-500);
  padding: 48px 20px;
  overflow-wrap: anywhere;
  line-height: 1.6;
}
</style>
