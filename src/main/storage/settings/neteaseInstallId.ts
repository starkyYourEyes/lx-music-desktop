import { randomBytes } from 'node:crypto'
import { STORE_NAMES } from '@common/constants'
import getStore from '@main/utils/store'
import type { PersistedAppSettingV1 } from './document'

let pendingSave: Promise<string> | undefined

export const getNeteaseInstallId = async(): Promise<string> => {
  if (pendingSave) return pendingSave
  const store = getStore(STORE_NAMES.APP_SETTINGS, false)
  const setting = store.get<PersistedAppSettingV1>('setting')
  const saved = setting['netease.installId']
  if (typeof saved == 'string' && /^[a-f0-9]{32}$/.test(saved)) return saved

  // Concurrent first requests must use the same id, and only after it is durable.
  const id = randomBytes(16).toString('hex')
  pendingSave = store.updateDurable(snapshot => ({
    ...snapshot,
    setting: { ...snapshot.setting, 'netease.installId': id },
  })).then(() => id).finally(() => { pendingSave = undefined })
  return pendingSave
}
