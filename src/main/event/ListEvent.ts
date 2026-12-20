import { EventEmitter } from 'events'
import { LIST_IDS } from '@common/constants'
import { log } from '@common/utils'
import { likedSync } from '@main/modules/platformLiked'
// import {
//   // getAllUserList as getAllUserListByDB,
//   createUserLists,
//   removeUserLists,
//   updateUserLists,
//   updateUserListsPosition,
//   musicsAdd,
//   musicsMove,
//   musicsRemove,
//   musicsUpdate,
//   musicsClear,
//   musicsPositionUpdate,
//   musicOverwrite,
// } from '@main/workers/dbService/modules/list'

// 兼容v2.3.0之前版本插入数字类型的ID导致其意外在末尾追加 .0 的问题，确保所有ID都是字符串类型
const fixListIdType = (lists: LX.List.UserListInfo[] | LX.List.UserListInfoFull[]) => {
  for (const list of lists) {
    if (typeof list.sourceListId == 'number') {
      list.sourceListId = String(list.sourceListId)
      if (typeof list.id == 'number') {
        list.id = String(list.id)
      }
    }
  }
}

// 读"我喜欢"失败时不同步，也不影响本地操作
const readLoveList = async(): Promise<LX.Music.MusicInfo[] | null> => {
  try {
    return await global.lx.worker.dbService.getListMusics(LIST_IDS.LOVE)
  } catch (error) {
    log.warn('Read Liked songs for platform sync failed:', error)
    return null
  }
}

export class Event extends EventEmitter {
  list_changed() {
    this.emit('list_changed')
  }

  /**
   * 覆盖整个列表数据
   * @param listData 列表数据
   * @param isRemote 是否属于远程操作
   */
  async list_data_overwrite(listData: MakeOptional<LX.List.ListDataFull, 'tempList'>, isRemote: boolean = false) {
    fixListIdType(listData.userList)
    const retained = await global.lx.worker.dbService.listDataOverwrite(listData, isRemote)
    const applied = retained?.length ? { ...listData, userList: [...listData.userList, ...retained] } : listData
    this.emit('list_data_overwrite', applied, isRemote)
    this.list_changed()
  }

  /**
   * 批量创建列表
   * @param position 列表位置
   * @param lists 列表信息
   * @param isRemote 是否属于远程操作
   */
  async list_create(position: number, lists: LX.List.UserListInfo[], isRemote: boolean = false) {
    fixListIdType(lists)
    const sharedPosition = await global.lx.worker.dbService.createUserLists(position, lists)
    this.emit('list_create', position, lists, isRemote, sharedPosition)
    this.list_changed()
  }

  /**
   * 批量删除列表及列表内歌曲
   * @param ids 列表ids
   * @param isRemote 是否属于远程操作
   */
  async list_remove(ids: string[], isRemote: boolean = false) {
    await global.lx.worker.dbService.removeUserLists(ids)
    this.emit('list_remove', ids, isRemote)
    this.list_changed()
  }

  /**
   * 批量更新列表信息
   * @param lists 列表信息
   * @param isRemote 是否属于远程操作
   */
  async list_update(lists: LX.List.UserListInfo[], isRemote: boolean = false) {
    await global.lx.worker.dbService.updateUserLists(lists)
    this.emit('list_update', lists, isRemote)
    this.list_changed()
  }

  /**
   * 批量更新列表位置
   * @param position 列表位置
   * @param ids 列表ids
   * @param isRemote 是否属于远程操作
   */
  async list_update_position(position: number, ids: string[], isRemote: boolean = false) {
    const sharedPosition = await global.lx.worker.dbService.updateUserListsPosition(position, ids)
    this.emit('list_update_position', position, ids, isRemote, sharedPosition)
    this.list_changed()
  }

  /**
   * 覆盖列表内歌曲
   * @param listId 列表id
   * @param musicInfos 音乐信息
   * @param isRemote 是否属于远程操作
   */
  async list_music_overwrite(listId: string, musicInfos: LX.Music.MusicInfo[], isRemote: boolean = false) {
    await global.lx.worker.dbService.musicOverwrite(listId, musicInfos)
    this.emit('list_music_overwrite', listId, musicInfos, isRemote)
    this.list_changed()
  }

  /**
   * 批量添加歌曲到列表
   * @param listId 列表id
   * @param musicInfos 添加的歌曲信息
   * @param addMusicLocationType 添加在到列表的位置
   * @param isRemote 是否属于远程操作
   */
  async list_music_add(listId: string, musicInfos: LX.Music.MusicInfo[], addMusicLocationType: LX.AddMusicLocationType, isRemote: boolean = false) {
    await global.lx.worker.dbService.musicsAdd(listId, musicInfos, addMusicLocationType)
    this.emit('list_music_add', listId, musicInfos, addMusicLocationType, isRemote)
    this.list_changed()
    // 本地加入"我喜欢"后同步到平台，后台进行，不等它
    if (!isRemote && listId == LIST_IDS.LOVE) void likedSync.added([...musicInfos])
  }

  /**
   * 批量移动歌曲
   * @param fromId 源列表id
   * @param toId 目标列表id
   * @param musicInfos 移动的歌曲信息
   * @param addMusicLocationType 添加在到列表的位置
   * @param isRemote 是否属于远程操作
   */
  async list_music_move(fromId: string, toId: string, musicInfos: LX.Music.MusicInfo[], addMusicLocationType: LX.AddMusicLocationType, isRemote: boolean = false) {
    await global.lx.worker.dbService.musicsMove(fromId, toId, musicInfos, addMusicLocationType)
    this.emit('list_music_move', fromId, toId, musicInfos, addMusicLocationType, isRemote)
    this.list_changed()
    if (isRemote || fromId == toId) return
    if (toId == LIST_IDS.LOVE) void likedSync.added([...musicInfos])
    else if (fromId == LIST_IDS.LOVE) {
      const remaining = await readLoveList()
      if (remaining) void likedSync.removed([...musicInfos], remaining)
    }
  }

  /**
   * 批量移除歌曲
   * @param listId
   * @param listId 列表Id
   * @param ids 要删除歌曲的id
   * @param isRemote 是否属于远程操作
   * @param options.platformSync 为 false 时从"我喜欢"移除不同步到平台
   */
  async list_music_remove(listId: string, ids: string[], isRemote: boolean = false, options: { platformSync?: boolean } = {}) {
    // 只拿到 id，删除前先读出这些歌的完整信息
    let removed: LX.Music.MusicInfo[] | null = null
    if (!isRemote && listId == LIST_IDS.LOVE && options.platformSync !== false) {
      const idSet = new Set(ids)
      removed = (await readLoveList())?.filter(musicInfo => idSet.has(musicInfo.id)) ?? null
    }
    await global.lx.worker.dbService.musicsRemove(listId, ids)
    this.emit('list_music_remove', listId, ids, isRemote)
    this.list_changed()
    if (!removed?.length) return
    const remaining = await readLoveList()
    if (remaining) void likedSync.removed(removed, remaining)
  }

  /**
   * 批量更新歌曲信息
   * @param musicInfos 歌曲&列表信息
   * @param isRemote 是否属于远程操作
   */
  async list_music_update(musicInfos: LX.List.ListActionMusicUpdate, isRemote: boolean = false) {
    await global.lx.worker.dbService.musicsUpdate(musicInfos)
    this.emit('list_music_update', musicInfos, isRemote)
    this.list_changed()
  }

  /**
   * 清空列表内的歌曲
   * @param ids 列表Id
   * @param isRemote 是否属于远程操作
   */
  async list_music_clear(ids: string[], isRemote: boolean = false) {
    await global.lx.worker.dbService.musicsClear(ids)
    this.emit('list_music_clear', ids, isRemote)
    this.list_changed()
  }

  /**
   * 批量更新歌曲位置
   * @param listId 列表ID
   * @param position 新位置
   * @param ids 歌曲id
   * @param isRemote 是否属于远程操作
   */
  async list_music_update_position(listId: string, position: number, ids: string[], isRemote: boolean = false) {
    await global.lx.worker.dbService.musicsPositionUpdate(listId, position, ids)
    this.emit('list_music_update_position', listId, position, ids, isRemote)
    this.list_changed()
  }
}


type EventMethods = Omit<EventType, keyof EventEmitter>
declare class EventType extends Event {
  on<K extends keyof EventMethods>(event: K, listener: EventMethods[K]): this
  once<K extends keyof EventMethods>(event: K, listener: EventMethods[K]): this
  off<K extends keyof EventMethods>(event: K, listener: EventMethods[K]): this
}
export type Type = Omit<EventType, keyof Omit<EventEmitter, 'on' | 'off' | 'once'>>
