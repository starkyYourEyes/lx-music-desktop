<template>
  <common-list-status v-if="status" :label="status" @retry="loadBoards" />
  <ul v-else class="scroll" :class="$style.list">
    <li v-for="(item, index) in list" :key="item.id">
      <button
        type="button" :class="[$style.board, { [$style.menuOpen]: rightClickItemIndex == index }]"
        :aria-label="item.name" :aria-current="item.id == boardId ? 'page' : undefined"
        @click="handleToggleList(item.id)" @contextmenu="handleRigthClick($event, index)"
      ><span>{{ item.name }}</span></button>
    </li>
  </ul>
  <base-menu
    v-model="isShowMenu"
    :menus="menus"
    :xy="menuLocation"
    item-name="name"
    @menu-click="handleMenuClick"
  />
</template>

<script setup>
import { watch, shallowReactive, ref } from '@common/utils/vueTools'
import { getBoardsList, setBoard } from '@renderer/store/leaderboard/action'
import { boards } from '@renderer/store/leaderboard/state'
import useMenu from './useMenu'
import { useRouter, useRoute } from '@common/utils/vueRouter'
import { useI18n } from '@renderer/plugins/i18n'

const props = defineProps({
  source: {
    type: String,
    required: true,
  },
  boardId: {
    type: [String, undefined],
    default: undefined,
  },
})

const emit = defineEmits(['show-menu'])

const router = useRouter()
const route = useRoute()

const t = useI18n()

const list = shallowReactive([])
const status = ref('')
const rightClickItemIndex = ref(-1)

const handleToggleList = (id) => {
  void router.replace({
    path: route.path,
    query: {
      source: props.source,
      boardId: id,
    },
  })
}

const {
  menus,
  menuLocation,
  isShowMenu,
  showMenu,
  menuClick,
} = useMenu({ emit, list })

const handleRigthClick = (event, index) => {
  rightClickItemIndex.value = index
  showMenu(event, index)
}
const handleMenuClick = (action) => {
  if (rightClickItemIndex.value < 0) return
  let index = rightClickItemIndex.value
  rightClickItemIndex.value = -1
  menuClick(action, index, props.source)
}


const loadBoards = async() => {
  const source = props.source
  if (!source) return
  let boardList = boards[source]
  if (boardList == null) {
    list.splice(0, list.length)
    status.value = t('list__loading')
    try {
      boardList = await getBoardsList(source)
      setBoard(boardList, source)
    } catch (error) {
      console.log(error)
      if (source == props.source) status.value = t('list__load_failed')
      return
    }
    if (source != props.source) return
  }
  status.value = ''
  list.splice(0, list.length, ...boardList.list)
  if (!props.boardId && boardList.list.length) handleToggleList(boardList.list[0].id)
}
watch(() => props.source, loadBoards, { immediate: true })

defineExpose({ hideMenu: handleMenuClick })

</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.list {
  flex: auto;
  min-height: 0;
  padding: 0 10px 10px 0;
  overflow: hidden auto;
}

// The look of the entries in the sidebar
.board {
  display: block;
  width: 100%;
  height: 34px;
  padding: 0 12px;
  border: none;
  border-radius: @radius-control;
  font-size: 14px;
  text-align: left;
  color: var(--color-font);
  background-color: transparent;
  cursor: pointer;

  > span {
    display: block;
    .mixin-ellipsis-1();
  }

  &:hover,
  &.menuOpen {
    background-color: var(--color-fill);
  }

  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: -2px;
  }

  &[aria-current="page"] {
    font-weight: 600;
    background-color: var(--color-fill-strong);
  }
}
</style>
