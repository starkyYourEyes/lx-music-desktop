<template>
  <material-modal :show="show" :title="$t('download__choose_quality')" width="24rem" max-height="96%" :bg-close="bgClose" :teleport="teleport" @close="handleClose">
    <main class="modal-body" :class="$style.main">
      <p class="tip" :class="$style.subject">{{ $t('download__multiple_tip', { len: list.length }) }}</p>
      <common-quality-list :items="items" @select="handleClick" />
      <p v-if="!appSetting['player.strictQuality']" class="tip" :class="$style.hint">{{ $t('download__multiple_tip2') }}</p>
    </main>
  </material-modal>
</template>

<script>
import { PREMIUM_QUALITIES } from '@common/utils/quality'
import { createDownloadTasks } from '@renderer/store/download/action'
import { appSetting } from '@renderer/store/setting'
import { getQualityName } from './qualityName'

export default {
  props: {
    show: {
      type: Boolean,
      default: false,
    },
    bgClose: {
      type: Boolean,
      default: true,
    },
    listId: {
      type: String,
      default: '',
    },
    list: {
      type: Array,
      default() {
        return []
      },
    },
    teleport: {
      type: String,
      default: '#root',
    },
  },
  emits: ['update:show', 'confirm'],
  setup() {
    return {
      appSetting,
    }
  },
  computed: {
    items() {
      const premium = this.list.every(item => item.source == 'mf') ? ['flac24bit'] : [...PREMIUM_QUALITIES].reverse()
      return ['128k', '320k', 'flac', ...premium].map(quality => ({ id: quality, name: getQualityName(this.$t, quality) }))
    },
  },
  methods: {
    handleClick(quality) {
      void createDownloadTasks(this.list.filter(item => item.source != 'local' && item.source != 'webdav'), quality, this.listId)
      this.handleClose()
      this.$emit('confirm')
    },
    handleClose() {
      this.$emit('update:show', false)
    },
  },
}
</script>

<style lang="less" module>
.main {
  display: flex;
  flex-flow: column nowrap;
}

.subject {
  flex: none;
  font-size: 14px;
}

.hint {
  flex: none;
  margin-top: 8px;
  font-size: 13px;
}
</style>
