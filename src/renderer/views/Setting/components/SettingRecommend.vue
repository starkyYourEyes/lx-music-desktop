<template lang="pug">
dt#recommend {{ $t('setting__recommend') }}
SettingGroup
  FeatureStatusRow(:features="[{ id: 'neteaseRecommend', label: $t('platform_playlist__provider_netease') }, { id: 'qqRecommend', label: $t('platform_playlist__provider_qq_music') }, { id: 'kugouRecommend', label: $t('platform_playlist__provider_kugou') }]")
  SettingRow(:label="$t('setting__recommend_qq_guess_like_api')" :description="$t('setting__recommend_qq_guess_like_api_tip')" label-id="recommend_qq_guess_like_api")
    template(#control)
      SettingSegmented(
        name="setting_qq_guess_like_api_version" aria-labelledby="recommend_qq_guess_like_api"
        :options="[{ value: 'new', label: $t('setting__recommend_qq_guess_like_api_new'), id: 'setting_qq_guess_like_api_new' }, { value: 'legacy', label: $t('setting__recommend_qq_guess_like_api_legacy'), id: 'setting_qq_guess_like_api_legacy' }]"
        :model-value="appSetting['recommend.qqGuessLikeApiVersion']"
        @update:model-value="updateSetting({ 'recommend.qqGuessLikeApiVersion': $event })")
SettingGroup(:title="$t('setting__recommend_home_section_order')" title-id="recommend_home_section_order")
  .setting-block(:class="$style.block")
    p.tip {{ $t('setting__recommend_home_section_order_tip') }}
    OrderList(:items="sectionItems" @move="moveSection")
    base-btn(min @click="resetOrder") {{ $t('setting__recommend_section_reset') }}
SettingGroup(:title="$t('setting__recommend_daily_song_category_tags')" title-id="recommend_daily_song_category_tags")
  .setting-block(:class="$style.block")
    p.tip {{ $t('setting__recommend_daily_song_category_tags_tip') }}
    p(v-if="!isLoggedIn") {{ $t('setting__recommend_daily_song_category_login') }}
    p.tip(v-else-if="isLoadingDailySongCategories") {{ $t('setting__recommend_daily_song_category_loading') }}
    template(v-else-if="dailySongCategoryError")
      p {{ $t('setting__recommend_daily_song_category_failed') }}
      p.tip.select {{ dailySongCategoryError }}
      base-btn(min @click="loadDailySongCategories") {{ $t('retry') }}
    template(v-else)
      div(v-for="category in dailySongCategories" :key="category.categoryId")
        h4(:class="$style.categoryName") {{ category.categoryName }}
        div(:class="$style.tags")
          button(
            v-for="tag in category.tags" :key="getTagKey(tag)" type="button"
            :class="$style.tag" :aria-pressed="isDailySongTagSelected(tag)"
            @click="toggleDailySongTag(tag)") {{ tag.tagName }}
      h4(:class="$style.categoryName") {{ $t('setting__recommend_daily_song_category_selected') }}
      p.tip(v-if="!selectedDailySongTags.length") {{ $t('setting__recommend_daily_song_category_empty') }}
      OrderList(v-else :items="selectedTagItems" @move="moveDailySongTag")
      .setting-buttons
        base-btn(min @click="resetDailySongTags") {{ $t('setting__recommend_daily_song_category_reset') }}
        base-btn(min :disabled="!selectedDailySongTags.length" @click="clearDailySongTags") {{ $t('setting__recommend_daily_song_category_clear') }}
</template>

<script>
import { computed, ref, watch } from '@common/utils/vueTools'
import { RECOMMEND_HOME_SECTION_IDS } from '@common/constants'
import { getDailySongCategoryTagKey } from '@common/utils/neteaseDailySongCategory'
import { useI18n } from '@renderer/plugins/i18n'
import { appSetting, updateSetting } from '@renderer/store/setting'
import { isLoggedIn } from '@renderer/store/netease'
import { getErrorMessage } from '@renderer/utils/errorMessage'
import { getNeteaseDailySongCategories } from '@renderer/utils/ipc'
import SettingGroup from './common/SettingGroup.vue'
import SettingRow from './common/SettingRow.vue'
import SettingSegmented from './common/SettingSegmented.vue'
import FeatureStatusRow from './common/FeatureStatusRow.vue'
import OrderList from './common/OrderList.vue'
import { moveRecommendHomeSection, normalizeRecommendHomeSectionOrder } from '@renderer/utils/recommendSectionOrder'

const sectionNameKeys = {
  radarPlaylists: 'setting__recommend_section_radar',
  styleSongs: 'setting__recommend_section_style_songs',
  dailySongCategories: 'setting__recommend_section_daily_song_categories',
  similarSongs: 'setting__recommend_section_similar_songs',
  recommendPlaylists: 'setting__recommend_section_playlists',
  charts: 'setting__recommend_section_charts',
}

export default {
  name: 'SettingRecommend',
  components: {
    SettingGroup,
    SettingRow,
    SettingSegmented,
    FeatureStatusRow,
    OrderList,
  },
  setup() {
    const t = useI18n()
    const dailySongCategories = ref([])
    const isLoadingDailySongCategories = ref(false)
    const dailySongCategoryError = ref('')
    const sectionOrder = computed(() => normalizeRecommendHomeSectionOrder(appSetting['recommend.homeSectionOrder']))
    const dailySongTagMap = computed(() => {
      const tagMap = new Map()
      for (const category of dailySongCategories.value) {
        for (const tag of category.tags) tagMap.set(getDailySongCategoryTagKey(tag.categoryId, tag.tagId), tag)
      }
      return tagMap
    })
    const defaultDailySongTagKeys = computed(() => {
      return (dailySongCategories.value[0]?.tags ?? [])
        .slice(0, 6)
        .map(tag => getDailySongCategoryTagKey(tag.categoryId, tag.tagId))
    })
    const selectedDailySongTagKeys = computed(() => {
      const rawKeys = appSetting['recommend.dailySongCategoryTagKeys']
      const keys = Array.isArray(rawKeys) ? rawKeys : defaultDailySongTagKeys.value
      const tagMap = dailySongTagMap.value
      const nextKeys = []
      for (const key of keys) {
        if (!tagMap.has(key) || nextKeys.includes(key)) continue
        nextKeys.push(key)
      }
      return nextKeys
    })
    const selectedDailySongTags = computed(() => {
      const tagMap = dailySongTagMap.value
      return selectedDailySongTagKeys.value
        .map(key => tagMap.get(key))
        .filter(Boolean)
    })

    const saveSectionOrder = order => {
      updateSetting({ 'recommend.homeSectionOrder': normalizeRecommendHomeSectionOrder(order) })
    }

    const moveSection = (section, direction) => {
      saveSectionOrder(moveRecommendHomeSection(sectionOrder.value, section, direction))
    }

    const resetOrder = () => {
      saveSectionOrder([...RECOMMEND_HOME_SECTION_IDS])
    }

    const sectionItems = computed(() => sectionOrder.value.map(id => ({ id, name: t(sectionNameKeys[id] ?? id) })))
    const getTagKey = tag => getDailySongCategoryTagKey(tag.categoryId, tag.tagId)

    const saveDailySongTagKeys = keys => {
      updateSetting({ 'recommend.dailySongCategoryTagKeys': keys })
    }

    const selectedTagItems = computed(() => selectedDailySongTags.value.map(tag => ({
      id: getTagKey(tag),
      name: tag.tagName,
      note: tag.categoryName,
    })))

    const isDailySongTagSelected = tag => selectedDailySongTagKeys.value.includes(getTagKey(tag))

    const toggleDailySongTag = tag => {
      const tagKey = getTagKey(tag)
      const keys = selectedDailySongTagKeys.value
      saveDailySongTagKeys(keys.includes(tagKey) ? keys.filter(key => key != tagKey) : [...keys, tagKey])
    }

    const moveDailySongTag = (tagKey, direction) => {
      const keys = [...selectedDailySongTagKeys.value]
      const index = keys.indexOf(tagKey)
      const targetIndex = index + direction
      if (index < 0 || targetIndex < 0 || targetIndex >= keys.length) return
      const target = keys[targetIndex]
      keys[targetIndex] = keys[index]
      keys[index] = target
      saveDailySongTagKeys(keys)
    }

    const resetDailySongTags = () => {
      updateSetting({ 'recommend.dailySongCategoryTagKeys': null })
    }

    const clearDailySongTags = () => {
      saveDailySongTagKeys([])
    }

    const loadDailySongCategories = async() => {
      isLoadingDailySongCategories.value = true
      dailySongCategoryError.value = ''
      try {
        dailySongCategories.value = await getNeteaseDailySongCategories()
      } catch (err) {
        dailySongCategoryError.value = getErrorMessage(err)
      } finally {
        isLoadingDailySongCategories.value = false
      }
    }

    // The tags come from the account's own recommendations.
    watch(isLoggedIn, loggedIn => {
      if (loggedIn) void loadDailySongCategories()
    }, { immediate: true })

    return {
      appSetting,
      updateSetting,
      isLoggedIn,
      sectionItems,
      dailySongCategories,
      isLoadingDailySongCategories,
      dailySongCategoryError,
      selectedDailySongTags,
      selectedTagItems,
      loadDailySongCategories,
      moveSection,
      resetOrder,
      getTagKey,
      isDailySongTagSelected,
      toggleDailySongTag,
      moveDailySongTag,
      resetDailySongTags,
      clearDailySongTags,
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.block {
  display: grid;
  justify-items: start;
  gap: 12px;
  line-height: 1.5;

  > ol {
    justify-self: stretch;
  }
}

.categoryName {
  margin: 4px 0 0;
  font-size: 13px;
  font-weight: 600;
}

.tags {
  display: flex;
  flex-flow: row wrap;
  gap: 8px;
  margin-top: 8px;
}
.tag {
  height: 30px;
  padding: 0 13px;
  border: none;
  border-radius: 15px;
  font-size: 13px;
  color: var(--color-font);
  background-color: var(--color-surface-background);
  box-shadow: inset 0 0 0 1px var(--color-line-strong);
  cursor: pointer;

  &:hover {
    background-color: var(--color-surface-background-hover);
  }
  &[aria-pressed="true"] {
    color: var(--color-on-accent);
    background-color: var(--color-accent);
    box-shadow: none;
  }
  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }
}
</style>
