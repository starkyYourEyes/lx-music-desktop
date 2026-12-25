import { getAppDB } from '../../db'
import {
  createQueryStatement,
  createInsertStatement,
  createDeleteStatement,
  createUpdateStatement,
  createUpdatePositionStatement,
  createClearStatement,
} from './statements'

/**
 * 查询下载歌曲列表
 * @param musicId 只查询这首歌的任务
 */
export const queryDownloadList = (musicId?: string) => {
  const queryStatement = createQueryStatement(musicId != null)
  // Task ids are `${musicId}_${quality}_${ext}`. '`' is the character after '_', so the range holds
  // every quality and file type of the song and is read through the primary key.
  return queryStatement.all(...(musicId == null ? [] : [`${musicId}_`, `${musicId}\``])) as LX.DBService.DownloadMusicInfo[]
}

/**
 * 批量插入下载歌曲并刷新顺序
 * @param mInfos 列表
 */
export const insertDownloadList = (mInfos: LX.DBService.DownloadMusicInfo[], listPositions: Array<{ id: string, position: number }>) => {
  const db = getAppDB()
  const insertStatement = createInsertStatement()
  const updatePositionStatement = createUpdatePositionStatement()
  db.transaction((mInfos: LX.DBService.DownloadMusicInfo[]) => {
    for (const info of mInfos) insertStatement.run(info)
    for (const info of listPositions) updatePositionStatement.run(info)
  })(mInfos)
}

/**
 * 批量删除下载歌曲
 * @param ids 列表
 */
export const deleteDownloadList = (ids: string[]) => {
  const db = getAppDB()
  const deleteStatement = createDeleteStatement()
  db.transaction((ids: string[]) => {
    for (const id of ids) deleteStatement.run(id)
  })(ids)
}

/**
 * 批量更新下载歌曲
 * @param urlInfo 列表
 */
export const updateDownloadList = (urlInfo: LX.DBService.DownloadMusicInfo[]) => {
  const db = getAppDB()
  const updateStatement = createUpdateStatement()
  db.transaction((urlInfo: LX.DBService.DownloadMusicInfo[]) => {
    for (const info of urlInfo) updateStatement.run(info)
  })(urlInfo)
}

/**
 * 清空下载歌曲列表
 */
export const clearDownloadList = () => {
  const clearStatement = createClearStatement()
  clearStatement.run()
}

