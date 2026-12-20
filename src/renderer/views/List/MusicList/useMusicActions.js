import { useRouter } from '@common/utils/vueRouter'
import { getMFDetailPage } from '@common/musicFree'
import musicSdk from '@renderer/utils/musicSdk'
import { openUrl, clipboardWriteText } from '@common/utils/electron'
import { dialog } from '@renderer/plugins/Dialog'
import { useI18n } from '@renderer/plugins/i18n'
import { removeListMusics } from '@renderer/store/list/action'
import { appSetting } from '@renderer/store/setting'
import { toOldMusicInfo } from '@renderer/utils/index'
import { addDislikeInfo, hasDislike } from '@renderer/core/dislikeList'
import { playNext } from '@renderer/core/player'
import { playMusicInfo } from '@renderer/store/player/state'


// likedCopyProvider：当前账号的平台"我喜欢"复制返回平台，其他列表为 null；
// removeFromPlatformLikedCopy：从这份复制删歌（平台和本地"我喜欢"一起删）
export default ({ props, list, selectedList, removeAllSelect, likedCopyProvider, removeFromPlatformLikedCopy }) => {
  const router = useRouter()
  const t = useI18n()

  const handleSearch = index => {
    const info = list.value[index]
    router.push({
      path: '/search',
      query: {
        text: `${info.name} ${info.singer}`,
      },
    })
  }

  const handleOpenMusicDetail = index => {
    const minfo = list.value[index]
    const url = minfo.source == 'mf' ? getMFDetailPage(minfo) : musicSdk[minfo.source]?.getMusicDetailPageUrl(toOldMusicInfo(minfo))
    if (!url) return
    openUrl(url)
  }

  const handleCopyName = index => {
    const minfo = list.value[index]
    clipboardWriteText(appSetting['download.fileName'].replace('歌名', minfo.name).replace('歌手', minfo.singer))
  }

  const handleDislikeMusic = async(index) => {
    const minfo = list.value[index]
    const confirm = await dialog.confirm({
      message: minfo.singer ? t('lists__dislike_music_singer_tip', { name: minfo.name, singer: minfo.singer }) : t('lists__dislike_music_tip', { name: minfo.name }),
      cancelButtonText: t('cancel_button_text_2'),
      confirmButtonText: t('confirm_button_text'),
    })
    if (!confirm) return
    await addDislikeInfo([{ name: minfo.name, singer: minfo.singer }])
    if (hasDislike(playMusicInfo.musicInfo)) {
      playNext({ automatic: true, reason: 'dislike', startReason: 'auto' })
    }
  }

  const handleRemoveMusic = async(index, single) => {
    const isPlatformList = props.listId.startsWith('platform:')
    const provider = isPlatformList ? likedCopyProvider?.value : null
    if (isPlatformList && !provider) return
    const remove = songs => {
      if (!provider) {
        removeListMusics({ listId: props.listId, ids: songs.map(m => m.id) })
        return
      }
      // 确认框开着时可能退出或切换了账号，这时这份复制已不可删
      if (likedCopyProvider.value == provider) removeFromPlatformLikedCopy(props.listId, songs)
    }
    if (selectedList.value.length && !single) {
      const confirm = await (selectedList.value.length > 1
        ? dialog.confirm({
          message: t('lists__remove_music_tip', { len: selectedList.value.length }),
          confirmButtonText: t('lists__remove_tip_button'),
        })
        : Promise.resolve(true)
      )
      if (!confirm) return
      remove([...selectedList.value])
      removeAllSelect()
    } else {
      remove([list.value[index]])
    }
  }

  return {
    handleSearch,
    handleOpenMusicDetail,
    handleCopyName,
    handleDislikeMusic,
    handleRemoveMusic,
  }
}
