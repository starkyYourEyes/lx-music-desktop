// list:1 and listProfile:1 share these rules with the desktop and mobile clients.
// A manual import can have the same source and sourceListId as an account cache.
const isPlatformList = id => typeof id == 'string' && /^platform:(?:netease|qq_music|kugou):/.test(id)
const sharedId = id => !isPlatformList(id)
const sharedList = item => sharedId(item.id)
const syncListData = data => ({ ...data, userList: data.userList.filter(sharedList) })

// null means the entire action was local. Never filter song IDs by list ID rules.
const syncListAction = message => {
  const { action, data } = message
  switch (action) {
    case 'list_data_overwrite':
      return { action, data: syncListData(data) }
    case 'list_create': {
      const listInfos = data.listInfos.filter(sharedList)
      return listInfos.length ? { action, data: { ...data, listInfos } } : null
    }
    case 'list_remove':
    case 'list_music_clear': {
      const ids = data.filter(sharedId)
      return ids.length ? { action, data: ids } : null
    }
    case 'list_update':
    case 'list_music_update': {
      const updates = data.filter(sharedList)
      return updates.length ? { action, data: updates } : null
    }
    case 'list_update_position': {
      const ids = data.ids.filter(sharedId)
      return ids.length ? { action, data: { ...data, ids } } : null
    }
    case 'list_music_move': {
      const { fromId, toId, musicInfos, addMusicLocationType } = data
      if (isPlatformList(fromId)) {
        if (isPlatformList(toId)) return null
        return { action: 'list_music_add', data: { id: toId, musicInfos, addMusicLocationType } }
      }
      if (isPlatformList(toId)) return { action: 'list_music_remove', data: { listId: fromId, ids: musicInfos.map(song => song.id) } }
      return message
    }
    case 'list_music_add':
      return sharedId(data.id) ? message : null
    case 'list_music_remove':
    case 'list_music_overwrite':
    case 'list_music_update_position':
      return sharedId(data.listId) ? message : null
    default:
      throw new Error('unknown list sync action')
  }
}
module.exports = { isPlatformList, syncListData, syncListAction }
