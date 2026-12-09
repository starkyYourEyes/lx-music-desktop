<template lang="pug">
material-modal(:show="show" teleport="#view" width="460px" height="76%" @close="close")
  main(:class="$style.main")
    h2 {{ $t('setting__basic_source_fallback_add') }}
    base-input(v-model="query" :class="$style.search" :placeholder="$t('setting__basic_source_fallback_search')")
    div(v-if="!isSearching" :class="$style.tabs" role="group" :aria-label="$t('setting__basic_source_fallback_add')")
      base-btn(
        v-for="tab in tabs" :key="tab.id"
        min :outline="tab.id != activeTab" :aria-pressed="tab.id == activeTab"
        @click="activeTab = tab.id")
        | {{ tab.name }}
        span(:class="$style.tabCount") {{ tab.count }}
    div.scroll(:class="$style.list")
      p(v-if="!sections.length" :class="$style.empty") {{ $t('setting__basic_source_fallback_no_match') }}
      template(v-for="section in sections" :key="section.key")
        button(
          v-if="section.name" type="button" :class="$style.sectionHeader"
          :aria-expanded="!collapsedSections.has(section.key)" @click="toggleSection(section.key)")
          svg(:class="[$style.sectionIcon, { [$style.collapsed]: collapsedSections.has(section.key) }]" version="1.1" xmlns="http://www.w3.org/2000/svg" xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1024 1024")
            use(xlink:href="#icon-down")
          span(:class="$style.sectionName") {{ section.name }}
          span(:class="$style.sectionCount") {{ section.items.length }}
        template(v-if="!section.name || !collapsedSections.has(section.key)")
          div(v-for="item in section.items" :key="item.id" :class="[$style.item, { [$style.nested]: section.name }]")
            base-checkbox(
              :id="`setting_fallback_pick_${item.id}`" :model-value="selectedIds" :value="item.id"
              :aria-label="item.label" @update:model-value="selectedIds = $event")
              span(:class="$style.itemLabel")
                | {{ isSearching ? item.label : item.shortName ?? item.label }}
                span(v-if="item.desc" :class="$style.desc") {{ item.desc }}
    div(:class="$style.footer")
      base-btn(:class="$style.footerBtn" @click="close") {{ $t('setting__basic_source_fallback_cancel') }}
      base-btn(:class="$style.footerBtn" :disabled="!selectedIds.length" @click="confirm") {{ $t('setting__basic_source_fallback_confirm', { count: selectedIds.length }) }}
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

const query = ref('')
const activeTab = ref('')
const selectedIds = ref<string[]>([])
const collapsedSections = ref(new Set<string>())

const isSearching = computed(() => query.value.trim() != '')

// Only groups that still have something to add get a tab.
const tabs = computed(() => props.groups.flatMap((group: PickerGroup) => {
  const count = props.sources.filter((source: PickerSource) => source.group == group.id).length
  return count ? [{ id: group.id, name: group.name, count }] : []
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
.main {
  height: 100%;
  box-sizing: border-box;
  padding: 15px 16px;
  display: flex;
  flex-flow: column nowrap;
  gap: 10px;
  min-height: 0;

  h2 {
    font-size: 16px;
    color: var(--color-font);
    line-height: 1.3;
    text-align: center;
  }
}

.search {
  width: 100%;
  box-sizing: border-box;
}

.tabs {
  display: flex;
  flex-flow: row wrap;
  gap: 8px;
}

.tabCount {
  margin-left: 4px;
  color: var(--color-font-label);
  font-size: 12px;
}

.list {
  flex: auto;
  min-height: 0;
  overflow-y: auto;
  padding-right: 4px;
}

.empty {
  padding: 12px 0;
  color: var(--color-500);
  text-align: center;
}

.sectionHeader {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 30px;
  margin-top: 4px;
  padding: 2px 6px 2px 0;
  border: 0;
  border-radius: 4px;
  color: var(--color-font);
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color .2s ease;

  &:hover,
  &:focus-visible {
    background-color: var(--color-primary-background-hover);
    outline: none;
  }
}

.sectionIcon {
  width: 14px;
  height: 14px;
  flex: none;
  color: var(--color-font-label);
  fill: currentColor;
  transition: transform .2s ease;

  &.collapsed {
    transform: rotate(-90deg);
  }
}

.sectionName {
  font-weight: bold;
}

.sectionCount {
  color: var(--color-font-label);
  font-size: 12px;
}

.item {
  padding: 5px 0;

  &.nested {
    padding-left: 20px;
  }
}

.itemLabel {
  margin-left: 5px;
  line-height: 1.5;
  cursor: pointer;
}

.desc {
  margin-left: 5px;
  color: var(--color-500);
  font-size: 12px;
}

.footer {
  flex: none;
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

.footerBtn {
  min-width: 80px;
}
</style>
