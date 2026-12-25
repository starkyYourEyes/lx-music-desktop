<template>
  <div :class="[$style.toolbar, { [$style.fullscreen]: isFullscreen }]">
    <button type="button" class="icon-btn" :class="$style.backBtn" :aria-label="$t('back')" @click="router.back()">
      <svg-icon name="ui-back" />
    </button>
    <SearchInput />
    <ControlBtns v-if="appSetting['common.controlBtnPosition'] != 'left'" />
  </div>
</template>

<script setup>
import { isFullscreen } from '@renderer/store'
import { appSetting } from '@renderer/store/setting'
import { useRouter } from '@common/utils/vueRouter'
import ControlBtns from './ControlBtns.vue'
import SearchInput from './SearchInput.vue'

const router = useRouter()
</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  height: @height-toolbar;
  padding: 0 10px 0 14px;
  -webkit-app-region: drag;
  z-index: 2;

  &.fullscreen {
    -webkit-app-region: no-drag;
  }
}

.backBtn {
  -webkit-app-region: no-drag;
}
</style>
