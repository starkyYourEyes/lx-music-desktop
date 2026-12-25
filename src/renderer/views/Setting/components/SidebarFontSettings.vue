<template>
  <SettingRow
    v-for="item in SIDEBAR_FONT_SETTINGS" :key="item.id" :data-sidebar-font="item.id"
    :label="$t(`setting__basic_sidebar_font_${item.id}`)" :label-id="`sidebar_font_${item.id}_label`" :label-for="`sidebar_font_${item.id}`"
  >
    <template #control>
      <div class="range-control">
        <input
          :id="`sidebar_font_${item.id}`" type="range" :min="SIDEBAR_FONT_SIZE_MIN" :max="SIDEBAR_FONT_SIZE_MAX" step="1"
          :aria-labelledby="`sidebar_font_${item.id}_label`" :value="sizeOf(item)" @input="setSize(item, $event.target.value)"
        >
        <base-input
          type="number" :min="SIDEBAR_FONT_SIZE_MIN" :max="SIDEBAR_FONT_SIZE_MAX" step="1"
          :aria-labelledby="`sidebar_font_${item.id}_label`" :model-value="inputs[item.id]"
          @update:model-value="inputs[item.id] = $event" @change="setSize(item, $event)"
        />
        <span>px</span>
        <button
          type="button" class="icon-btn" :class="$style.reset" :disabled="sizeOf(item) == item.defaultValue"
          :aria-label="$t('setting__basic_sidebar_font_reset', { name: $t(`setting__basic_sidebar_font_${item.id}`) })" @click="resetSize(item)"
        >
          <svg-icon name="ui-reset" />
        </button>
      </div>
    </template>
  </SettingRow>
</template>

<script>
import { reactive, watch } from '@common/utils/vueTools'
import { appSetting, mergeSetting, updateSetting } from '@renderer/store/setting'
import { SIDEBAR_FONT_SETTINGS, SIDEBAR_FONT_SIZE_MIN, SIDEBAR_FONT_SIZE_MAX, normalizeSidebarFontSize } from '@common/utils/sidebarFontSize'
import SettingRow from './common/SettingRow.vue'

export default {
  name: 'SidebarFontSettings',
  components: { SettingRow },
  setup() {
    const inputs = reactive({})
    const sizeOf = item => normalizeSidebarFontSize(appSetting[item.key], item.defaultValue)
    for (const item of SIDEBAR_FONT_SETTINGS) {
      watch(() => appSetting[item.key], () => { inputs[item.id] = sizeOf(item) }, { immediate: true })
    }
    const setSize = (item, value) => {
      const size = normalizeSidebarFontSize(value, item.defaultValue)
      inputs[item.id] = size
      const patch = { [item.key]: size }
      mergeSetting(patch)
      updateSetting(patch)
    }
    const resetSize = item => { setSize(item, item.defaultValue) }
    return { SIDEBAR_FONT_SETTINGS, SIDEBAR_FONT_SIZE_MIN, SIDEBAR_FONT_SIZE_MAX, inputs, sizeOf, setSize, resetSize }
  },
}
</script>

<style lang="less" module>
.reset:global(.icon-btn) {
  width: 28px;
  height: 28px;
  margin-right: -6px;

  :global(.svg-icon) {
    width: 16px;
    height: 16px;
  }
}
</style>
