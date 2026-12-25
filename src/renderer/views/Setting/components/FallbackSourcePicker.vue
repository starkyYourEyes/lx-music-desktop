<template lang="pug">
material-modal(:show="show" :title="$t('setting__basic_source_fallback_add')" teleport="#view" width="33rem" height="max(80%, min(94%, 25rem))" max-height="94%" @close="close" @after-enter="focusSearch")
  main.modal-body(:class="$style.main")
    label(:class="$style.search")
      svg-icon(name="ui-search")
      base-input(
        ref="dom_search" v-model="query" :trim="false" :placeholder="$t('setting__basic_source_fallback_search')"
        :aria-label="$t('setting__basic_source_fallback_search')" ignore-tip)
    base-tab(v-if="!isSearching" v-model="activeTab" :class="$style.tabs" :list="tabs" segmented)
    div.scroll(:class="$style.list")
      common-empty-state(v-if="!sections.length" :class="$style.empty" compact icon="ui-search" :message="$t('setting__basic_source_fallback_no_match')")
      template(v-for="section in sections" :key="section.key")
        button(
          v-if="section.name" type="button" :class="$style.sectionHeader"
          :aria-expanded="!collapsedSections.has(section.key)" @click="toggleSection(section.key)")
          svg-icon(name="ui-chevron-down" :class="[$style.sectionIcon, { [$style.collapsed]: collapsedSections.has(section.key) }]")
          span(:class="$style.sectionName") {{ section.name }}
          span(:class="$style.sectionCount") {{ section.items.length }}
        template(v-if="!section.name || !collapsedSections.has(section.key)")
          base-checkbox(
            v-for="item in section.items" :id="`setting_fallback_pick_${item.id}`" :key="item.id" :class="$style.item"
            :model-value="selectedIds" :value="item.id" :aria-label="item.label" @update:model-value="selectedIds = $event")
            span(:class="$style.itemLabel")
              | {{ isSearching ? item.label : item.shortName ?? item.label }}
              span(v-if="item.desc" :class="$style.desc") {{ item.desc }}
  template(#footer)
    button.pill-btn(type="button" @click="close") {{ $t('setting__basic_source_fallback_cancel') }}
    button.pill-btn.primary(type="button" :disabled="!selectedIds.length" @click="confirm") {{ $t('setting__basic_source_fallback_confirm', { count: selectedIds.length }) }}
</template>

<script setup lang="ts">
import { computed, ref, watch } from '@common/utils/vueTools'
import { splitSourceSections } from './sourceSections'

export interface PickerSource {
  id: string
  label: string
  shortName?: string
  desc?: string
  group?: string
  subGroup?: string
}

export interface PickerGroup {
  id: string
  name: string
}

interface Props {
  show: boolean
  sources: PickerSource[]
  groups: PickerGroup[]
}

const props = defineProps<Props>()
const emit = defineEmits<{
  'update:show': [show: boolean]
  add: [ids: string[]]
}>()

const dom_search = ref<{ focus: () => void } | null>(null)
const query = ref('')
const activeTab = ref('')
const selectedIds = ref<string[]>([])
const collapsedSections = ref(new Set<string>())

const isSearching = computed(() => query.value.trim() != '')

// Only groups that still have something to add get a tab.
const tabs = computed(() => props.groups.flatMap((group: PickerGroup) => {
  const count = props.sources.filter((source: PickerSource) => source.group == group.id).length
  return count ? [{ id: group.id, label: `${group.name} ${count}`, count }] : []
}))

const sections = computed(() => {
  if (isSearching.value) {
    const words = query.value.trim().toLowerCase().split(/\s+/)
    const matches = props.sources.filter((source: PickerSource) => {
      const text = `${source.label} ${source.desc ?? ''} ${source.subGroup ?? ''}`.toLowerCase()
      return words.every((word: string) => text.includes(word))
    })
    return matches.length ? [{ key: 'search:', name: '', items: matches, current: false }] : []
  }
  return splitSourceSections(props.sources.filter((source: PickerSource) => source.group == activeTab.value), activeTab.value)
})

const toggleSection = (key: string) => {
  const next = new Set(collapsedSections.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  collapsedSections.value = next
}

watch(() => props.show, (show: boolean) => {
  if (!show) return
  query.value = ''
  selectedIds.value = []
  if (!tabs.value.some((tab: { id: string }) => tab.id == activeTab.value)) activeTab.value = tabs.value[0]?.id ?? ''
}, { immediate: true })

const focusSearch = () => { dom_search.value?.focus() }
const close = () => {
  emit('update:show', false)
}
const confirm = () => {
  // Keep the order the sources are listed in, not the order they were ticked.
  const selected = new Set(selectedIds.value)
  const ids = props.sources.filter((source: PickerSource) => selected.has(source.id)).map((source: PickerSource) => source.id)
  if (!ids.length) return
  emit('add', ids)
  close()
}

defineExpose({ query, activeTab, selectedIds, collapsedSections, tabs, sections, toggleSection, confirm, close })
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.main {
  display: flex;
  flex-flow: column nowrap;
  gap: 12px;
}

.search {
  flex: none;
  position: relative;
  display: block;

  input {
    box-sizing: border-box;
    width: 100%;
    height: 36px;
    padding: 0 12px 0 38px;
    font-size: 14px;
  }
  :global(.svg-icon) {
    position: absolute;
    left: 11px;
    top: 9px;
    width: 18px;
    height: 18px;
    color: var(--color-font-label);
    pointer-events: none;
  }
}

.tabs.tabs {
  align-self: flex-start;
  flex-wrap: wrap;
}

.list {
  flex: auto;
  min-height: 0;
  overflow-y: auto;
  margin: 0 -12px;
}

.empty {
  padding: 0 12px;
}

.sectionHeader {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 34px;
  margin-top: 4px;
  padding: 0 12px 0 10px;
  border: 0;
  border-radius: @radius-control;
  font-size: 13px;
  text-align: left;
  color: var(--color-font);
  background: transparent;
  cursor: pointer;

  &:hover {
    background-color: var(--color-fill);
  }
  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: -2px;
  }
}
.sectionIcon {
  width: 16px;
  height: 16px;
  flex: none;
  color: var(--color-font-label);
  transition: transform @transition-fast;

  &.collapsed {
    transform: rotate(-90deg);
  }
}
.sectionName {
  font-weight: 600;
}
.sectionCount {
  color: var(--color-font-label);
  font-size: 12px;
}

.item.item {
  display: block;
  border-radius: @radius-control;
  font-size: 14.5px;

  &:hover {
    background-color: var(--color-fill);
  }

  > label {
    min-height: 44px;
    padding: 0 12px;
    cursor: pointer;
  }
}
.itemLabel {
  flex: auto;
  min-width: 0;
  margin-left: 12px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.desc {
  margin-left: 8px;
  color: var(--color-font-label);
  font-size: 12px;
}
</style>
