import { getAppDB } from '../../db'

/**
 * 创建下载列表查询语句
 * @param isIdRange 是否只查询 id 在两个值之间的任务
 * @returns 查询语句
 */
export const createQueryStatement = (isIdRange = false) => {
  const db = getAppDB()
  return db.prepare<string[]>(`
    SELECT "id", "isComplate", "status", "statusText", "progress_downloaded", "progress_total", "url", "quality", "ext", "fileName", "filePath", "musicInfo", "position"
    FROM download_list
    ${isIdRange ? 'WHERE "id" > ? AND "id" < ?' : ''}
    ORDER BY "position" ASC
  `)
}

/**
 * 创建下载记录插入语句
 * @returns 插入语句
 */
export const createInsertStatement = () => {
  const db = getAppDB()
  return db.prepare<[LX.DBService.DownloadMusicInfo]>(`
    INSERT INTO "main"."download_list" ("id", "isComplate", "status", "statusText", "progress_downloaded", "progress_total", "url", "quality", "ext", "fileName", "filePath", "musicInfo", "position")
    VALUES (@id, @isComplate, @status, @statusText, @progress_downloaded, @progress_total, @url, @quality, @ext, @fileName, @filePath, @musicInfo, @position)`)
}

/**
 * 创建下载记录清空语句
 * @returns 清空语句
 */
export const createClearStatement = () => {
  const db = getAppDB()
  return db.prepare<[]>(`
    DELETE FROM "main"."download_list"
  `)
}

/**
 * 创建下载记录删除语句
 * @returns 删除语句
 */
export const createDeleteStatement = () => {
  const db = getAppDB()
  return db.prepare<[string]>(`
    DELETE FROM "main"."download_list"
    WHERE "id"=?
  `)
}

/**
 * 创建下载记录更新语句
 * @returns 更新语句
 */
export const createUpdateStatement = () => {
  const db = getAppDB()
  return db.prepare<[LX.DBService.DownloadMusicInfo]>(`
    UPDATE "main"."download_list"
    SET "isComplate"=@isComplate, "status"=@status, "statusText"=@statusText, "progress_downloaded"=@progress_downloaded, "progress_total"=@progress_total, "url"=@url, "filePath"=@filePath,
        "quality"=@quality, "ext"=@ext, "fileName"=@fileName, "musicInfo"=@musicInfo
    WHERE "id"=@id`)
}

/**
 * 创建下载记录顺序更新语句
 * @returns 更新语句
 */
export const createUpdatePositionStatement = () => {
  const db = getAppDB()
  return db.prepare<[{ id: string, position: number }]>(`
    UPDATE "main"."download_list"
    SET "position"=@position
    WHERE "id"=@id`)
}
