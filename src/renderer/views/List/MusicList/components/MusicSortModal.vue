<template>
  <material-modal
    :show="show" :title="$t('list__sort')" teleport="#view" width="26rem" max-width="90%"
    @close="handleClose" @after-enter="$refs.input.focus()"
  >
    <main class="modal-body">
      <label :class="$style.label" for="music_sort_num">
        {{ selectedNum > 0 ? $t('music_sort__title_multiple', { num: selectedNum }) : $t('music_sort__title', { name: musicInfo?.name ?? '' }) }}
      </label>
      <base-input
        id="music_sort_num" ref="input" v-model="sortNum" :class="$style.input" type="number" min="1"
        :placeholder="$t('music_sort__input_tip')" @submit="handleSubmit" @blur="verify"
      />
      <p class="tip" :class="$style.tip">{{ $t('music_sort__tip') }}</p>
    </main>
    <template #footer>
      <button type="button" class="pill-btn" @click="handleClose">{{ $t('btn_cancel') }}</button>
      <button type="button" class="pill-btn primary" :disabled="!canSubmit" @click="handleSubmit">{{ $t('btn_confirm') }}</button>
    </template>
  </material-modal>
</template>

<script>
export default {
  props: {
    show: {
      type: Boolean,
      default: false,
    },
    musicInfo: {
      type: Object,
      default() {
        return {}
      },
    },
    selectedNum: {
      type: Number,
      default: 0,
    },
  },
  emits: ['update:show', 'confirm'],
  data() {
    return {
      sortNum: '',
    }
  },
  computed: {
    canSubmit() {
      return /^[1-9]/.test(this.sortNum)
    },
  },
  watch: {
    show(n) {
      if (n) {
        this.sortNum = ''
      }
    },
  },
  methods: {
    handleClose() {
      this.$emit('update:show', false)
    },
    verify() {
      let num = /^[1-9]\d*/.exec(this.sortNum)
      num = num ? parseInt(num[0]) : ''
      this.sortNum = num.toString()
      return num
    },
    handleSubmit() {
      let num = this.verify()
      if (this.sortNum == '') return
      this.handleClose()
      this.$emit('confirm', num)
    },
  },
}
</script>


<style lang="less" module>
.label {
  display: block;
  font-size: 14px;
  overflow-wrap: anywhere;
}

.input {
  display: block;
  box-sizing: border-box;
  width: 100%;
  height: 36px;
  margin: 8px 0;
  padding: 0 12px;
  font-size: 14px;
}

.tip {
  font-size: 13px;
}
</style>
