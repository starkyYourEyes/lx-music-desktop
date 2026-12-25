<template>
  <main class="modal-body" :class="$style.main">
    <p class="tip" :class="$style.subject">{{ subject }}</p>
    <div :class="$style.lists">
      <div v-if="isNaming" :class="$style.row">
        <span :class="$style.cover"><svg-icon name="ui-plus" /></span>
        <base-input
          ref="dom_name" v-model="newName" class="ignore-esc" :class="$style.input" :trim="false" :placeholder="$t('lists__new_list_input')"
          @keydown.enter="$event.isComposing || saveNewList(true)" @keydown.esc="stopNaming" @blur="saveNewList(false)"
        />
      </div>
      <button v-else ref="dom_new" type="button" :class="$style.row" @click="startNaming('')">
        <span :class="$style.cover"><svg-icon name="ui-plus" /></span>
        <span :class="$style.name">{{ $t('lists__new_list_btn') }}</span>
      </button>
      <ul ref="dom_lists" class="scroll">
        <li v-for="{ id, name } in lists" :key="id">
          <button type="button" :class="$style.row" :data-list-id="id" :aria-disabled="addedIds.includes(id)" @click="handleSelect(id, $event)">
            <span :class="$style.cover"><common-cover-image :src="getCover(id)" :icon="id == loveList.id ? 'ui-heart' : 'ui-disc'" /></span>
            <span :class="$style.name" :aria-label="name">{{ name }}</span>
            <svg-icon v-if="busyId == id" name="ui-disc" class="turning" />
            <span v-else-if="addedIds.includes(id)" :class="$style.added"><svg-icon name="ui-check" />{{ $t('list_add__added') }}</span>
          </button>
        </li>
      </ul>
    </div>
    <p v-if="!isMove" class="tip" :class="$style.hint">{{ $t('list_add__hint', { key: formatHotKeyName('mod') }) }}</p>
  </main>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from '@common/utils/vueTools'
import { partitionUserLists } from '@common/listGroup'
import { defaultList, loveList, userLists } from '@renderer/store/list/state'
import { addListMusics, createUserList, getMusicExistListIds, moveListMusics } from '@renderer/store/list/action'
import { getUserListGroup } from '@renderer/store/list/group'
import { useI18n } from '@renderer/plugins/i18n'
import { dialog } from '@renderer/plugins/Dialog'
import { formatHotKeyName } from '@renderer/utils/compositions/useHotKeyName'
import { getCoverThumbnail } from '@renderer/utils/coverThumbnail'
import { getListUpdateInfo } from '@renderer/utils/data'
import { useListCovers } from '@renderer/views/List/MyList/useListCovers'
import { buildCoverUrl } from '@renderer/views/List/MusicList/utils'

/** What a dialog shows to put songs into one of the user's own playlists. Each time it opens it needs a new one. */
const props = defineProps<{
  songs: LX.Music.MusicInfo[]
  excludeListId: string[]
  /** Where the songs are taken from when they are moved. */
  fromListId: string | null
  isMove: boolean
}>()

const emit = defineEmits<{
  /** The songs are in the playlist, and no other one is wanted. */
  done: []
}>()

const t = useI18n()

const subject = computed(() => {
  if (props.songs.length > 1) return t('list_add__songs', { num: props.songs.length })
  return [props.songs[0]?.name, props.songs[0]?.singer].filter(Boolean).join(' - ')
})

// In the order and with the names of the sidebar
const lists = computed(() => {
  const { mine, external } = partitionUserLists(userLists.filter(({ id }) => !id.startsWith('platform:')), getUserListGroup)
  return [
    { id: defaultList.id, name: t(defaultList.name) },
    { id: loveList.id, name: t('sidebar_favorites') },
    ...mine,
    ...external,
  ].filter(({ id }) => !props.excludeListId.includes(id))
})

const covers = useListCovers()
const profiles = shallowRef<LX.List.ListUpdateInfo>({})
void getListUpdateInfo().then(info => { profiles.value = info })
watch(lists, lists => { void covers.preload(lists.map(({ id }) => id)) }, { immediate: true })
const getCover = (id: string) => {
  void covers.version.value // they arrive later than the lists
  return getCoverThumbnail(buildCoverUrl(profiles.value[id]?.profile?.coverUrl ?? covers.get(id)), 'row')
}

const addedIds = ref<string[]>([])
watch(() => [...userLists], async() => {
  if (props.songs.length != 1) return
  const ids = await getMusicExistListIds(props.songs[0].id)
  addedIds.value = [...new Set([...addedIds.value, ...ids])]
}, { immediate: true })

const busyId = ref('')
const handleSelect = async(id: string, { ctrlKey, metaKey }: MouseEvent) => {
  if (busyId.value || addedIds.value.includes(id)) return
  busyId.value = id // songs from this computer may have to be uploaded first
  try {
    if (props.isMove) await moveListMusics(props.fromListId!, id, props.songs)
    else await addListMusics(id, props.songs)
    addedIds.value = [...addedIds.value, id]
    if (props.isMove || !(ctrlKey || metaKey)) emit('done')
  } catch (err: any) {
    void dialog(t(props.isMove ? 'list__move_failed' : 'list__add_failed', { message: err.message ?? err }))
  } finally {
    busyId.value = ''
  }
}

const dom_new = ref<HTMLButtonElement | null>(null)
const dom_name = ref<{ focus: () => void } | null>(null)
const dom_lists = ref<HTMLElement | null>(null)
const isNaming = ref(false)
const newName = ref('')

const startNaming = async(name: string) => {
  newName.value = name
  isNaming.value = true
  await nextTick()
  dom_name.value?.focus()
}

const stopNaming = async() => {
  isNaming.value = false
  await nextTick()
  dom_new.value?.focus()
}

const saveNewList = async(isByKey: boolean) => {
  const name = newName.value.trim()
  if (!isNaming.value || (isByKey && !name)) return // it also loses the focus when it goes
  isNaming.value = false
  if (!name) return
  if (userLists.some(list => list.name == name) && !await dialog.confirm(t('list_duplicate_tip'))) {
    void startNaming(name)
    return
  }
  const id = await createUserList({ name })
  await nextTick()
  const row = dom_lists.value?.querySelector<HTMLElement>(`[data-list-id="${id}"]`)
  row?.scrollIntoView({ block: 'nearest' })
  if (isByKey) row?.focus()
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.main {
  display: flex;
  flex-flow: column nowrap;
}

.subject {
  flex: none;
  font-size: 14px;
}

.lists {
  flex: auto;
  display: flex;
  flex-flow: column nowrap;
  min-height: 0;
  margin: 8px -12px 0; // so that the covers stand below the title of the dialog

  > .row {
    flex: none;
  }
  > ul {
    min-height: 0;
  }
}

.row {
  display: flex;
  align-items: center;
  gap: 12px;
  box-sizing: border-box;
  width: 100%;
  min-height: 48px;
  padding: 6px 12px;
  border: none;
  border-radius: @radius-control;
  font-size: 14.5px;
  line-height: 1.35;
  text-align: left;
  color: var(--color-font);
  background-color: transparent;

  > :global(.svg-icon) {
    flex: none;
    width: 18px;
    height: 18px;
  }
}

button.row {
  cursor: pointer;

  &:hover:not([aria-disabled=true]) {
    background-color: var(--color-fill);
  }
  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: -2px;
  }
  // Not really disabled: the row that was just used would let go of the focus, and with it the keyboard would leave the dialog.
  &[aria-disabled=true] {
    color: var(--color-font-label);
    cursor: default;
  }
}

.cover {
  flex: none;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  overflow: hidden;
  border-radius: @radius-cover;
  color: var(--color-font-label);
  background-color: var(--color-fill-strong);

  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  :global(.svg-icon) {
    width: 20px;
    height: 20px;
  }
}

.name {
  flex: auto;
  min-width: 0;
  .mixin-ellipsis-2();
}

.added {
  flex: none;
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;

  :global(.svg-icon) {
    width: 16px;
    height: 16px;
  }
}

.input {
  flex: auto;
  box-sizing: border-box;
  min-width: 0;
  height: 36px;
  font-size: 14.5px;
}

.hint {
  flex: none;
  padding-top: 10px;
  font-size: 13px;
}

@media (max-height: 640px) {
  .row {
    min-height: 44px;
    padding-top: 4px;
    padding-bottom: 4px;
  }
  .hint {
    padding-top: 6px;
  }
}
</style>
