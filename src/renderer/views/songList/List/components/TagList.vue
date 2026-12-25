<template>
  <button type="button" class="tool-btn" popovertarget="songlist-tags" aria-haspopup="dialog" :aria-expanded="isOpen">
    <span :class="$style.label">{{ tagName }}</span>
    <svg-icon name="ui-chevron-down" />
  </button>
  <!-- At most as wide as the toolbar it hangs from. The browser puts it above everything else and closes it. -->
  <div id="songlist-tags" ref="dom_panel" popover="auto" class="scroll" :class="$style.panel" @toggle="isOpen = $event.newState == 'open'">
    <template v-if="isOpen">
      <common-list-status v-if="status" :label="status" @retry="loadTags" />
      <template v-else>
        <div v-for="group in groups" :key="group.name" :class="$style.group">
          <h3 :class="$style.name">{{ group.name }}</h3>
          <div :class="$style.tags">
            <button
              v-for="tag in group.list" :key="tag.id" type="button" :class="$style.tag"
              :aria-pressed="tag.id == tagId" @click="handleToggleTag(tag.id)"
            >{{ tag.name }}</button>
          </div>
        </div>
      </template>
    </template>
  </div>
</template>

<script setup lang="ts">
import { watch, shallowRef, ref, computed } from '@common/utils/vueTools'
import { setTags, getTags } from '@renderer/store/songList/action'
import { tags } from '@renderer/store/songList/state'
import { useRouter, useRoute } from '@common/utils/vueRouter'
import { useI18n } from '@renderer/plugins/i18n'

const props = defineProps<{
  source: LX.OnlineSource
  tagId: string
  sortId?: string
}>()

const router = useRouter()
const route = useRoute()
const t = useI18n()

const dom_panel = ref<HTMLElement | null>(null)
const isOpen = ref(false)

const groups = shallowRef<Array<{ name: string, list: Array<{ id: string, name: string }> }>>([])
const status = ref('')

const loadTags = async() => {
  const source: LX.OnlineSource = props.source
  if (!source) return
  groups.value = []
  status.value = t('list__loading')
  try {
    let info = tags[source]
    if (!info) setTags(info = await getTags(source), source)
    if (source != props.source) return
    groups.value = [
      { name: t('songlist__tag_info_hot_tag'), list: [{ id: '', name: t('songlist__tag_all') }, ...info.hotTag] },
      ...info.tags,
    ]
    status.value = ''
  } catch (error) {
    console.log(error)
    if (source == props.source) status.value = t('list__load_failed')
  }
}
watch(() => props.source, loadTags, { immediate: true })

const tagName = computed(() => {
  if (!props.tagId) return t('songlist__tag_all')
  for (const { list } of groups.value) {
    const tag = list.find(tag => tag.id == props.tagId)
    if (tag) return tag.name
  }
  return t('songlist__tag')
})

const handleToggleTag = (id: string) => {
  dom_panel.value?.hidePopover()
  void router.replace({
    path: route.path,
    query: {
      source: props.source,
      tagId: id,
      sortId: props.sortId,
    },
  })
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.label {
  max-width: 160px;
  .mixin-ellipsis-1();
}

.panel {
  position: fixed;
  position-anchor: --songlist-toolbar;
  top: anchor(bottom);
  left: calc(anchor(left) + 18px);
  right: calc(anchor(right) + 18px);
  min-width: 340px;
  max-height: min(62vh, calc(100vh - 220px));
  margin: 0;
  padding: 10px 18px 14px;
  border: none;
  border-radius: @radius-panel;
  color: var(--color-font);
  background-color: var(--color-raised-background);
  box-shadow: var(--shadow-pop);
}

.group {
  display: flex;
  gap: 14px;
  padding: 7px 0;

  + .group {
    border-top: 1px solid var(--color-line);
  }
}

.name {
  flex: none;
  width: 70px;
  font-size: 13px;
  line-height: 30px;
  font-weight: normal;
  color: var(--color-font-label);
  .mixin-ellipsis-1();
}

.tags {
  flex: auto;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 2px 4px;
}

.tag {
  height: 30px;
  padding: 0 10px;
  border: none;
  border-radius: @radius-control;
  font-size: 13.5px;
  color: var(--color-font);
  background-color: transparent;
  cursor: pointer;

  &:hover {
    background-color: var(--color-fill);
  }

  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: -2px;
  }

  &[aria-pressed="true"] {
    font-weight: 550;
    color: var(--color-on-accent);
    background-color: var(--color-accent);
  }
}
</style>
