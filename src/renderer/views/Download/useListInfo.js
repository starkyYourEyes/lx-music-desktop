import { ref, computed } from '@common/utils/vueTools'
import { playMusicInfo, playInfo } from '@renderer/store/player/state'
import { getDownloadList } from '@renderer/store/download/action'
import { LIST_IDS } from '@common/constants'
import { isInTab } from './useTab'


export default (activeTab) => {
  const rightClickSelectedIndex = ref(-1)
  const dom_listContent = ref(null)

  const listAll = ref([])
  getDownloadList().then(l => {
    listAll.value = l
  })

  const list = computed(() => listAll.value.filter(task => isInTab(task, activeTab.value)))

  const playTaskId = computed(() => playMusicInfo.listId == LIST_IDS.DOWNLOAD ? listAll.value[playInfo.playIndex]?.id : '')


  return {
    rightClickSelectedIndex,
    dom_listContent,
    listAll,
    list,
    playTaskId,
  }
}
