<template>
  <material-modal :show="show" :title="$t('download__choose_quality')" width="24rem" max-height="96%" :bg-close="bgClose" :teleport="teleport" @close="handleClose">
    <main class="modal-body" :class="$style.main">
      <p class="tip" :class="$style.subject">{{ info.name }}{{ info.singer && ` - ${info.singer}` }}</p>
      <common-empty-state v-if="sourceState == 'loading'" :class="$style.state" compact loading :message="$t('download__source_loading')" />
      <common-empty-state v-else-if="sourceState == 'unsupported'" :class="$style.state" compact icon="ui-ban" :message="$t('download__source_unsupported')" :detail="$t('download__source_hint')" />
      <common-empty-state v-else-if="sourceState == 'failed'" :class="$style.state" compact icon="ui-warning" :message="$t('download__source_init_failed')" :detail="$t('download__source_hint')">
        <button type="button" class="tool-btn" @click="loadSourceCapabilities">{{ $t('retry') }}</button>
      </common-empty-state>
      <common-quality-list v-else :items="items" @select="handleClick" />
    </main>
  </material-modal>
</template>

<script>
import { PREMIUM_QUALITIES, getMFQualities, hasQuality } from '@common/utils/quality'
import { createDownloadTasks } from '@renderer/store/download/action'
import { ensurePrimarySourceCapabilities } from '@renderer/core/music/primarySource'
import { appSetting } from '@renderer/store/setting'
import { getPlaybackPrimarySource } from '@common/utils/playbackSourceSetting'
import { getQualityName } from './qualityName'

export default {
  props: {
    show: {
      type: Boolean,
      default: false,
    },
    musicInfo: {
      type: [Object, null],
      required: true,
    },
    listId: {
      type: String,
      default: '',
    },
    bgClose: {
      type: Boolean,
      default: true,
    },
    teleport: {
      type: String,
      default: '#root',
    },
  },
  emits: ['update:show'],
  data() {
    return {
      sourceState: 'idle',
      sourceRequestToken: 0,
      availableQualitys: [],
    }
  },
  computed: {
    info() {
      return this.musicInfo || {}
    },
    qualitys() {
      if (this.info.source == 'mf') return this.availableQualitys.map(type => ({ type }))
      return this.info.meta?.qualitys?.filter(({ type }) =>
        this.availableQualitys.includes(type) && hasQuality(this.info.meta._qualitys, type),
      ) || []
    },
    items() {
      return this.qualitys.map(({ type, size }) => ({ id: type, name: getQualityName(this.$t, type), detail: size?.toUpperCase() }))
    },
  },
  watch: {
    show(value, previous) {
      if (value && !previous) void this.loadSourceCapabilities()
      if (!value) this.sourceRequestToken++
    },
  },
  methods: {
    async loadSourceCapabilities() {
      const musicInfo = this.musicInfo
      if (!musicInfo) return
      const token = ++this.sourceRequestToken
      if (musicInfo.source == 'mf') {
        this.availableQualitys = getMFQualities(musicInfo.meta.track).reverse()
        this.sourceState = 'ready'
        return
      }
      const primaryId = getPlaybackPrimarySource(appSetting, musicInfo.source)
      const musicKey = `${musicInfo.source}:${musicInfo.id}`
      this.sourceState = 'loading'
      this.availableQualitys = []
      try {
        const capabilities = await ensurePrimarySourceCapabilities(musicInfo.source)
        const sourceInfo = capabilities.sources[musicInfo.source]
        const available = sourceInfo?.actions.includes('musicUrl') ? [...sourceInfo.qualitys] : []
        if (!this.show || token != this.sourceRequestToken) return
        if (PREMIUM_QUALITIES.some(q => available.includes(q) && !hasQuality(musicInfo.meta._qualitys, q))) {
          const { refreshMusicQuality } = await import('@renderer/utils/musicSdk/qualityDetail')
          await refreshMusicQuality(musicInfo, available)
        }
        if (!this.show || token != this.sourceRequestToken ||
          primaryId != getPlaybackPrimarySource(appSetting, musicInfo.source) ||
          musicKey != `${this.musicInfo?.source}:${this.musicInfo?.id}`) return
        this.availableQualitys = available
        this.sourceState = this.qualitys.length ? 'ready' : 'unsupported'
      } catch {
        if (!this.show || token != this.sourceRequestToken ||
          primaryId != getPlaybackPrimarySource(appSetting, musicInfo.source) ||
          musicKey != `${this.musicInfo?.source}:${this.musicInfo?.id}`) return
        this.sourceState = 'failed'
      }
    },
    handleClick(quality) {
      void createDownloadTasks([this.musicInfo], quality, this.listId)
      this.handleClose()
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

.state {
  flex: none;
  margin-top: 12px;
}
</style>
