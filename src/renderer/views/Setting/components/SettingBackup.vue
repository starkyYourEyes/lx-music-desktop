<template lang="pug">
dt#backup {{ $t('setting__backup') }}
SettingGroup(:title="$t('setting__backup_part')" title-id="backup_part")
  SettingRow(:label="$t('setting__backup_part_list')" :description="$t('setting__backup_part_list_tip')")
    template(#control)
      base-btn(min @click="handleImportPlayList") {{ $t('setting__backup_part_import_list') }}
      base-btn(min @click="handleExportPlayList") {{ $t('setting__backup_part_export_list') }}
  SettingRow(:label="$t('setting__backup_part_setting')" :description="$t('setting__backup_part_setting_tip')")
    template(#control)
      base-btn(min @click="handleImportSetting") {{ $t('setting__backup_part_import_setting') }}
      base-btn(min @click="handleExportSetting") {{ $t('setting__backup_part_export_setting') }}
SettingGroup
  SettingRow(:label="$t('setting__backup_all')" :description="$t('setting__backup_all_tip')" label-id="backup_all")
    template(#control)
      base-btn(min @click="handleImportAllData") {{ $t('setting__backup_all_import') }}
      base-btn(min @click="handleExportAllData") {{ $t('setting__backup_all_export') }}
SettingGroup
  SettingRow(:label="$t('setting__backup_other')" :description="$t('setting__backup_other_tip')" label-id="backup_other")
    template(#control)
      base-btn(min @click="handleExportPlayListToText") {{ $t('setting__backup_other_export_list_text') }}
      base-btn(min @click="handleExportPlayListToCsv") {{ $t('setting__backup_other_export_list_csv') }}
</template>

<script>
import { toRaw } from '@common/utils/vueTools'
// import { mergeSetting } from '@common/utils'
// import { base as eventBaseName } from '@renderer/event/names'
// import { defaultList, loveList, userLists } from '@renderer/core/share/list'
import {
  toNewMusicInfo,
  // toOldMusicInfo,
  filterMusicList,
  fixNewMusicInfoQuality,
} from '@renderer/utils'
import {
  showSelectDialog,
  openSaveDir,
} from '@renderer/utils/ipc'
// import { currentStting } from '../setting'
import { dialog } from '@renderer/plugins/Dialog'
import useImportTip from '@renderer/utils/compositions/useImportTip'
import { useI18n } from '@renderer/plugins/i18n'
import { getListMusics, overwriteListFull, overwriteListMusics } from '@renderer/store/list/action'
import { getUserListGroup, setUserListGroup } from '@renderer/store/list/group'
import { LIST_IDS } from '@common/constants'
import { resolveUserListGroup } from '@common/listGroup'
import { defaultList, loveList, userLists } from '@renderer/store/list/state'
import { appSetting, updateSetting } from '@renderer/store/setting'
import migrateSetting from '@common/utils/migrateSetting'
import { enableRestoredFeatures } from '@common/performance/featurePolicy'
import { exportSoundEffects, importSoundEffects } from '@renderer/core/soundEffect/backup'
import { BACKUP_IMPORT_EXTENSIONS, BACKUP_NAMES } from '@common/backupFormats'
import useBackupExport from '@renderer/utils/compositions/useBackupExport'
import { getListUpdateInfo, setUserListProfile } from '@renderer/utils/data'
import { normalizeProfile } from '@common/utils/listProfile'
import SettingGroup from './common/SettingGroup.vue'
import SettingRow from './common/SettingRow.vue'


export default {
  name: 'SettingBackup',
  components: {
    SettingGroup,
    SettingRow,
  },
  setup() {
    const t = useI18n()
    const saveBackup = useBackupExport()
    // const setting = useRefGetter('setting')
    // const settingVersion = useRefGetter('settingVersion')
    // const setSettingVersion = useCommit('setSettingVersion')
    // const setList = useCommit('list', 'setList')
    const showImportTip = useImportTip()

    const getAllLists = async(includeUserListGroups = true) => {
      const metadata = includeUserListGroups ? await getListUpdateInfo() : {}
      const lists = []
      lists.push(await getListMusics(defaultList.id).then(musics => ({ ...defaultList, list: toRaw(musics) })))
      lists.push(await getListMusics(loveList.id).then(musics => ({ ...loveList, list: toRaw(musics) })))

      for await (const list of userLists) {
        lists.push(await getListMusics(list.id).then(musics => ({
          ...toRaw(list),
          list: toRaw(musics),
          ...(includeUserListGroups ? { group: getUserListGroup(list), profile: { ...normalizeProfile(metadata[list.id]?.profile), group: getUserListGroup(list) } } : {}),
        })))
      }

      return lists
    }

    const applyImportedUserListGroups = async(importedUserLists) => {
      const metadata = await getListUpdateInfo()
      await Promise.all(Array.from(importedUserLists.values(), async list => {
        const profile = normalizeProfile(list.profile)
        const group = resolveUserListGroup(list, profile.group ?? list.group ?? metadata[list.id]?.profile?.group)
        await setUserListProfile(list.id, profile)
        await setUserListGroup(list.id, group)
      }))
    }

    const importOldListData = async(lists) => {
      const allLists = await getAllLists(false)
      const importedUserLists = new Map()
      for (const list of lists) {
        try {
          const targetList = allLists.find(l => l.id == list.id)
          if (targetList) {
            targetList.list = filterMusicList(list.list.map(m => toNewMusicInfo(m)))
          } else {
            allLists.push({
              name: list.name,
              id: list.id,
              list: filterMusicList(list.list.map(m => toNewMusicInfo(m))),
              source: list.source,
              sourceListId: list.sourceListId,
              locationUpdateTime: list.locationUpdateTime ?? null,
            })
          }
          if (list.id != LIST_IDS.DEFAULT && list.id != LIST_IDS.LOVE) importedUserLists.set(list.id, list)
        } catch (err) {
          console.log(err)
        }
      }
      const defaultList = allLists.shift().list
      const loveList = allLists.shift().list
      await overwriteListFull({ defaultList, loveList, userList: allLists })
      await applyImportedUserListGroups(importedUserLists)
    }
    const importNewListData = async(lists) => {
      const allLists = await getAllLists(false)
      const importedUserLists = new Map()
      for (const list of lists) {
        try {
          const targetList = allLists.find(l => l.id == list.id)
          if (targetList) {
            targetList.list = filterMusicList(list.list).map(m => fixNewMusicInfoQuality(m))
          } else {
            allLists.push({
              name: list.name,
              id: list.id,
              list: filterMusicList(list.list).map(m => fixNewMusicInfoQuality(m)),
              source: list.source,
              sourceListId: list.sourceListId,
              locationUpdateTime: list.locationUpdateTime ?? null,
            })
          }
          if (list.id != LIST_IDS.DEFAULT && list.id != LIST_IDS.LOVE) importedUserLists.set(list.id, list)
        } catch (err) {
          console.log(err)
        }
      }
      const defaultList = allLists.shift().list
      const loveList = allLists.shift().list
      await overwriteListFull({ defaultList, loveList, userList: allLists })
      await applyImportedUserListGroups(importedUserLists)
    }
    const importOldSettingData = (setting) => {
      console.log(setting)
      setting = migrateSetting(setting)
      setting['common.isAgreePact'] = false
      updateSetting(enableRestoredFeatures(appSetting, setting))
    }
    const importNewSettingData = async(setting, soundEffects) => {
      setting['common.isAgreePact'] = false
      updateSetting(enableRestoredFeatures(appSetting, setting))
      await importSoundEffects(setting, soundEffects)
    }


    const importAllData = async(path) => {
      let allData
      try {
        allData = await window.lx.worker.main.readLxConfigFile(path)
      } catch (error) {
        return
      }

      switch (allData.type) {
        case 'allData':
          // 兼容0.6.2及以前版本的列表数据
          if (allData.defaultList) await overwriteListMusics({ listId: LIST_IDS.DEFAULT, musicInfos: filterMusicList(allData.defaultList.list.map(m => toNewMusicInfo(m))) })
          else await importOldListData(allData.playList)
          importOldSettingData(allData.setting)
          break
        case 'allData_v2':
          await importNewListData(allData.playList)
          await importNewSettingData(allData.setting, allData.soundEffects)
          break
        default: { showImportTip(allData.type) }
      }
    }
    const handleImportAllData = async() => {
      const result = await showSelectDialog({
        title: t('setting__backup_all_import_desc'),
        properties: ['openFile'],
        filters: [
          { name: 'Setting', extensions: [...BACKUP_IMPORT_EXTENSIONS] },
          { name: 'All Files', extensions: ['*'] },
        ],
      })
      if (result.canceled) return
      const confirm = await dialog.confirm({
        message: t('setting__backup_part_import_list_confirm'),
        cancelButtonText: t('cancel_button_text'),
        confirmButtonText: t('confirm_button_text'),
      })
      if (!confirm) return
      await importAllData(result.filePaths[0])
    }

    const handleExportAllData = async() => {
      await saveBackup({
        title: t('setting__backup_all_export_desc'),
        defaultPath: BACKUP_NAMES.allData,
      }, async() => {
        return {
          type: 'allData_v2',
          setting: { ...toRaw(appSetting) },
          soundEffects: await exportSoundEffects(),
          playList: await getAllLists(),
        }
      })
    }

    const handleExportSetting = async() => {
      await saveBackup({
        title: t('setting__backup_part_export_setting_desc'),
        defaultPath: BACKUP_NAMES.setting,
      }, async() => {
        return {
          type: 'setting_v2',
          data: { ...toRaw(appSetting) },
          soundEffects: await exportSoundEffects(),
        }
      })
    }

    const importSetting = async(path) => {
      let settingData
      try {
        settingData = await window.lx.worker.main.readLxConfigFile(path)
      } catch (error) {
        return
      }

      switch (settingData.type) {
        case 'setting':
          importOldSettingData(settingData.data)
          break
        case 'setting_v2':
          await importNewSettingData(settingData.data, settingData.soundEffects)
          break
        default: { showImportTip(settingData.type) }
      }
    }
    const handleImportSetting = () => {
      void showSelectDialog({
        title: t('setting__backup_part_import_setting_desc'),
        properties: ['openFile'],
        filters: [
          { name: 'Setting', extensions: [...BACKUP_IMPORT_EXTENSIONS] },
          { name: 'All Files', extensions: ['*'] },
        ],
      }).then(result => {
        if (result.canceled) return
        void importSetting(result.filePaths[0])
      })
    }

    const handleExportPlayList = async() => {
      await saveBackup({
        title: t('setting__backup_part_export_list_desc'),
        defaultPath: BACKUP_NAMES.playlist,
      }, async() => {
        return {
          type: 'playList_v2',
          data: await getAllLists(),
        }
      })
    }

    const importPlayList = async(path) => {
      let listData
      try {
        listData = await window.lx.worker.main.readLxConfigFile(path)
      } catch (error) {
        return
      }
      switch (listData.type) {
        case 'defautlList': // 兼容0.6.2及以前版本的列表数据
          await overwriteListMusics({ listId: LIST_IDS.DEFAULT, musicInfos: filterMusicList(listData.data.list.map(m => toNewMusicInfo(m))) })
          break
        case 'playList':
          await importOldListData(listData.data)
          break
        case 'playList_v2':
          await importNewListData(listData.data)
          break
        default: { showImportTip(listData.type) }
      }
    }
    const handleImportPlayList = async() => {
      const result = await showSelectDialog({
        title: t('setting__backup_part_import_list_desc'),
        properties: ['openFile'],
        filters: [
          { name: 'Play List', extensions: [...BACKUP_IMPORT_EXTENSIONS] },
          { name: 'All Files', extensions: ['*'] },
        ],
      })
      if (result.canceled) return
      const confirm = await dialog.confirm({
        message: t('setting__backup_part_import_list_confirm'),
        cancelButtonText: t('cancel_button_text'),
        confirmButtonText: t('confirm_button_text'),
      })
      if (!confirm) return
      await importPlayList(result.filePaths[0])
    }

    const exportPlayListToText = async(savePath, isMerge) => {
      const lists = await getAllLists()
      await window.lx.worker.main.exportPlayListToText(savePath, lists, isMerge)
    }
    const handleExportPlayListToText = async() => {
      const confirm = await dialog.confirm({
        message: t('setting__backup_other_export_list_text_confirm'),
        cancelButtonText: t('cancel_button_text'),
        confirmButtonText: t('confirm_button_text'),
      })
      if (confirm) {
        void openSaveDir({
          title: t('setting__backup_other_export_dir'),
          defaultPath: BACKUP_NAMES.playlistText,
        }).then(result => {
          if (result.canceled) return
          let path = result.filePath
          if (!path.endsWith('.txt')) path += '.txt'
          void exportPlayListToText(path, true)
        })
      } else {
        void showSelectDialog({
          title: t('setting__backup_other_export_dir'),
          // defaultPath: currentStting.value.download.savePath,
          properties: ['openDirectory'],
        }).then(result => {
          if (result.canceled) return
          void exportPlayListToText(result.filePaths[0], false)
        })
      }
    }

    const exportPlayListToCsv = async(savePath, isMerge) => {
      const lists = await getAllLists()
      await window.lx.worker.main.exportPlayListToCSV(savePath, lists, isMerge, `${t('music_name')},${t('music_singer')},${t('music_album')}\n`)
    }
    const handleExportPlayListToCsv = async() => {
      const confirm = await dialog.confirm({
        message: t('setting__backup_other_export_list_text_confirm'),
        cancelButtonText: t('cancel_button_text'),
        confirmButtonText: t('confirm_button_text'),
      })
      if (confirm) {
        void openSaveDir({
          title: t('setting__backup_other_export_dir'),
          defaultPath: BACKUP_NAMES.playlistCsv,
        }).then(result => {
          if (result.canceled) return
          let path = result.filePath
          if (!path.endsWith('.csv')) path += '.csv'
          void exportPlayListToCsv(path, true)
        })
      } else {
        void showSelectDialog({
          title: t('setting__backup_other_export_dir'),
          // defaultPath: currentStting.value.download.savePath,
          properties: ['openDirectory'],
        }).then(result => {
          if (result.canceled) return
          void exportPlayListToCsv(result.filePaths[0], false)
        })
      }
    }

    // window.eventHub.on(eventBaseName.set_config, handleUpdateSetting)

    // onBeforeUnmount(() => {
    //   window.eventHub.off(eventBaseName.set_config, handleUpdateSetting)
    // })

    return {
      // currentStting,
      handleExportPlayList,
      handleImportPlayList,
      handleExportSetting,
      handleImportSetting,
      handleExportAllData,
      handleImportAllData,
      handleExportPlayListToText,
      handleExportPlayListToCsv,
    }
  },
}
</script>
