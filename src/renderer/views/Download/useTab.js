import { computed } from '@common/utils/vueTools'
import { useI18n } from '@renderer/plugins/i18n'
import { downloadStatus } from '@renderer/store/download/state'

export const isInTab = (task, tab) => {
  switch (tab) {
    case 'runing': return task.status == downloadStatus.RUN || task.status == downloadStatus.WAITING
    case 'paused': return task.status == downloadStatus.PAUSE
    case 'error': return task.status == downloadStatus.ERROR
    case 'finished': return task.status == downloadStatus.COMPLETED
    default: return true
  }
}

/** The tabs, each with the number of its tasks. */
export default (listAll) => {
  const t = useI18n()

  return computed(() => {
    return [
      { id: 'all', name: t('download__all') },
      { id: 'runing', name: t('download__running') },
      { id: 'paused', name: t('download__paused') },
      { id: 'error', name: t('download__error') },
      { id: 'finished', name: t('download__finished') },
    ].map(({ id, name }) => {
      const count = listAll.value.filter(task => isInTab(task, id)).length
      return { id, label: count ? `${name} ${count}` : name }
    })
  })
}
