import { computed } from '@common/utils/vueTools'
import { LIST_IDS } from '@common/constants'
import { useI18n } from '@renderer/plugins/i18n'

/** The name of a playlist as the sidebar shows it. The lists of the app itself only store the key of a text. */
export const useListName = (props: { listInfo: { id: string, name: string } }) => {
  const t = useI18n()
  return computed(() => {
    const { id, name } = props.listInfo
    switch (id) {
      case LIST_IDS.LOVE: return t('sidebar_favorites')
      case LIST_IDS.DEFAULT: return t(name as Parameters<typeof t>[0])
      default: return name
    }
  })
}
