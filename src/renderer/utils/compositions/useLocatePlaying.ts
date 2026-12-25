import { computed } from '@common/utils/vueTools'
import { useRouter } from '@common/utils/vueRouter'
import { LIST_IDS } from '@common/constants'
import { playInfo, playMusicInfo } from '@renderer/store/player/state'
import { setShowPlayerDetail } from '@renderer/store/player/action'

/** Show the playing song in the list it is played from. */
export default () => {
  const router = useRouter()

  const canLocatePlaying = computed(() => {
    return !!playMusicInfo.musicInfo && !!playMusicInfo.listId && playMusicInfo.listId != LIST_IDS.DOWNLOAD && playInfo.playIndex > -1
  })

  const locatePlaying = () => {
    if (!canLocatePlaying.value) return
    setShowPlayerDetail(false)
    void router.push({
      path: '/list',
      query: {
        id: playMusicInfo.listId,
        scrollIndex: playInfo.playIndex,
      },
    })
  }

  return {
    canLocatePlaying,
    locatePlaying,
  }
}
