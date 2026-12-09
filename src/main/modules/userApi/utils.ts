import { userApis as defaultUserApis } from './config'
import { STORE_NAMES } from '@common/constants'
import getStore from '@main/utils/store'
import { assertUserApiSyncData, createUserApiSyncData } from '@common/utils/userApiSync'
import { log } from '@common/utils'
import {
  createGitHubUserApiError,
  getGitHubUserApiRepo,
  getGitHubUserApiSourceGroup,
  GITHUB_USER_API_LIMITS,
} from '@common/utils/githubUserApi'
import { createHash } from 'node:crypto'
import zlib from 'node:zlib'

let userApis: LX.UserApi.UserApiInfo[] | null
let scripts = new Map<string, string>()

export interface UserApiState {
  apiList: LX.UserApi.UserApiInfo[]
  scripts: Map<string, string>
}

export interface PreparedGitHubUserApis {
  state: UserApiState
  skipped: string[]
}

const serializeUserApis = (apis: LX.UserApi.UserApiInfo[], apiScripts: Map<string, string>) => {
  return apis.map(api => {
    const { sources: _sources, ...persistentInfo } = api
    const serialized = { ...persistentInfo, script: apiScripts.get(api.id) }
    if (api.remote) serialized.remote = { ...api.remote }
    return serialized
  })
}

export const commitUserApiState = (state: UserApiState): LX.UserApi.UserApiInfo[] => {
  const sanitized = state.apiList.map(({ sources: _sources, ...api }) => api)
  getStore(STORE_NAMES.USER_API).set('userApis', serializeUserApis(sanitized, state.scripts))
  userApis = sanitized
  scripts = state.scripts
  return userApis
}

export const notifyUserApiChanged = () => {
  try {
    global.lx.event_app.user_api_changed()
  } catch (err) {
    log.error('emit user API changed event error:', err)
  }
}

const saveData = (emitChange = true) => {
  getStore(STORE_NAMES.USER_API).set('userApis', serializeUserApis(userApis!, scripts))
  if (emitChange) global.lx.event_app.user_api_changed()
}

export const getUserApis = (): LX.UserApi.UserApiInfo[] => {
  if (userApis) return userApis

  const electronStore_userApi = getStore(STORE_NAMES.USER_API)
  let infoFull = electronStore_userApi.get('userApis') as LX.UserApi.UserApiInfoFull[]
  let requiredUpdate = false
  if (infoFull) {
    for (let i = 0; i < infoFull.length; i++) {
      const api = infoFull[i]
      if (api.version != null) continue
      requiredUpdate ||= true
      try {
        infoFull.splice(i, 1, {
          ...parseScriptInfo(api.script),
          ...api,
        })
      } catch (e) {
        infoFull.splice(i, 1)
        i--
      }
    }
  } else {
    infoFull = defaultUserApis
    electronStore_userApi.set('userApis', defaultUserApis)
  }
  userApis = infoFull.map(api => {
    if (api.allowShowUpdateAlert == null) api.allowShowUpdateAlert = false
    const { script, remote, sources: _sources, ...info } = api
    scripts.set(api.id, script)
    return remote ? { ...info, remote: { ...remote } } : info
  })
  if (requiredUpdate) saveData(false)
  return userApis
}

export const getUserApiState = (): UserApiState => {
  getUserApis()
  return {
    apiList: userApis!,
    scripts,
  }
}

const INFO_NAMES = {
  name: 24,
  description: 36,
  author: 56,
  homepage: 1024,
  version: 36,
} as const
type INFO_NAMES_Type = typeof INFO_NAMES
const matchInfo = (scriptInfo: string) => {
  const infoArr = scriptInfo.split(/\r?\n/)
  const rxp = /^\s?\*\s?@(\w+)\s(.+)$/
  const infos: Partial<Record<keyof typeof INFO_NAMES, string>> = {}
  for (const info of infoArr) {
    const result = rxp.exec(info)
    if (!result) continue
    const key = result[1] as keyof typeof INFO_NAMES
    if (INFO_NAMES[key] == null) continue
    infos[key] = result[2].trim()
  }

  for (const [key, len] of Object.entries(INFO_NAMES) as Array<{ [K in keyof INFO_NAMES_Type]: [K, INFO_NAMES_Type[K]] }[keyof INFO_NAMES_Type]>) {
    infos[key] ||= ''
    if (infos[key] == null) infos[key] = ''
    else if (infos[key].length > len) infos[key] = infos[key].substring(0, len) + '...'
  }

  return infos as Record<keyof typeof INFO_NAMES, string>
}
const parseScriptInfo = (script: string) => {
  const result = /^\/\*[\S|\s]+?\*\//.exec(script)
  if (!result) throw new Error('无效的自定义源文件')

  let scriptInfo = matchInfo(result[0])

  scriptInfo.name ||= `user_api_${new Date().toLocaleString()}`
  return scriptInfo
}
const deflateScript = async(script: string) => new Promise<string>((resolve, reject) => {
  zlib.deflate(Buffer.from(script, 'utf8'), (err, buf) => {
    if (err) {
      reject(err)
      return
    }
    resolve('gz_' + buf.toString('base64'))
  })
})
const inflateScript = async(script: string) => new Promise<string>((resolve, reject) => {
  if (script.startsWith('gz_')) {
    zlib.inflate(Buffer.from(script.substring(3), 'base64'), (err, buf) => {
      if (err) {
        reject(err)
        return
      }
      resolve(buf.toString('utf8'))
    })
  } else resolve(script)
})

const GITHUB_SHA_RXP = /^[0-9a-f]{40}$/i
const isWellFormedUnicode = (value: string) => {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code >= 0xd800 && code <= 0xdbff) {
      if (index + 1 >= value.length) return false
      const next = value.charCodeAt(index + 1)
      if (next < 0xdc00 || next > 0xdfff) return false
      index++
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false
    }
  }
  return true
}

type GitHubImportSnapshot = LX.UserApi.GitHubImportItem & { id: string }

const isPlainOwnDataRecord = (value: unknown): value is Record<string, unknown> => {
  if (value == null || typeof value != 'object') return false
  const prototype = Object.getPrototypeOf(value)
  if (prototype != Object.prototype && prototype != null) return false
  const descriptors = Object.getOwnPropertyDescriptors(value) as Record<PropertyKey, PropertyDescriptor>
  return Reflect.ownKeys(descriptors)
    .every(key => 'value' in descriptors[key])
}

const hasOwnProperties = (value: Record<string, unknown>, properties: string[]) => {
  return properties.every(property => Object.prototype.hasOwnProperty.call(value, property))
}


const GRADED_NAME_PREFIX_RXP = /^\d+_\[[A-Z]+\]_?/

const getGitHubUserApiIdKeys = (
  repository: string,
  version: string,
  paths: readonly string[],
): string[] => {
  const repo = getGitHubUserApiRepo(repository)
  if (!repo) throw new Error('Invalid GitHub user API repository')
  if (repo.layout == 'latest') return [...paths]
  const relativePaths = paths.map(item => item.startsWith(`${version}/`) ? item.substring(version.length + 1) : item)
  const nameCounts = new Map<string, number>()
  // Graded collections prefix files with a rank and grade, such as 001_[A]星海音乐源.js. Both
  // change between releases, so they stay out of the ID to keep a source's ID stable.
  const names = relativePaths.map(item => item.substring(item.lastIndexOf('/') + 1).replace(GRADED_NAME_PREFIX_RXP, ''))
  for (const name of names) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1)
  return relativePaths.map((item, index) => {
    const name = names[index]
    return `${repository}\n${(nameCounts.get(name) ?? 0) > 1 ? item : name}`
  })
}

export const createGitHubUserApiIds = (
  repository: string,
  version: string,
  paths: readonly string[],
): string[] => {
  return getGitHubUserApiIdKeys(repository, version, paths).map(key => {
    return 'user_api_github_' + createHash('sha256')
      .update(key)
      .digest('hex')
      .substring(0, 16)
  })
}

const validateGitHubImportItems = (
  repository: string,
  items: LX.UserApi.GitHubImportItem[],
): GitHubImportSnapshot[] => {
  const repo = getGitHubUserApiRepo(repository)
  if (!repo) throw new Error('Invalid GitHub user API repository')
  if (!Array.isArray(items) || !items.length || items.length > GITHUB_USER_API_LIMITS.maxFiles) {
    throw new Error('Invalid GitHub user API item count')
  }

  const paths = new Set<string>()
  const snapshots: Array<Omit<GitHubImportSnapshot, 'id'>> = []
  let batchVersion: string | undefined
  let batchCommit: string | undefined
  let totalBytes = 0

  for (const itemValue of items as unknown[]) {
    if (!isPlainOwnDataRecord(itemValue) ||
      !hasOwnProperties(itemValue, ['script', 'remote'])) {
      throw new Error('Invalid GitHub user API metadata')
    }
    const script = itemValue.script
    const remoteValue = itemValue.remote
    if (typeof script != 'string' || !isPlainOwnDataRecord(remoteValue) ||
      !hasOwnProperties(remoteValue, [
        'provider',
        'repository',
        'version',
        'group',
        'path',
        'blobSha',
        'commitSha',
      ])) {
      throw new Error('Invalid GitHub user API metadata')
    }
    const provider = remoteValue.provider
    const remoteRepository = remoteValue.repository
    const version = remoteValue.version
    const group = remoteValue.group
    const remotePath = remoteValue.path
    const blobSha = remoteValue.blobSha
    const commitSha = remoteValue.commitSha
    if (provider !== 'github' || remoteRepository !== repository ||
      typeof version != 'string' ||
      typeof group != 'string' || !group || !isWellFormedUnicode(group) ||
      typeof remotePath != 'string' || !isWellFormedUnicode(remotePath) ||
      typeof blobSha != 'string' || !GITHUB_SHA_RXP.test(blobSha) ||
      typeof commitSha != 'string' || !GITHUB_SHA_RXP.test(commitSha)) {
      throw new Error('Invalid GitHub user API metadata')
    }

    batchVersion ??= version
    batchCommit ??= commitSha
    if (version != batchVersion || commitSha != batchCommit ||
      paths.has(remotePath)) {
      throw new Error('Invalid or duplicate GitHub user API path')
    }

    const expectedGroup = getGitHubUserApiSourceGroup(repository, version, remotePath)
    if (expectedGroup == null || group !== expectedGroup) {
      throw new Error('Invalid GitHub user API group')
    }

    paths.add(remotePath)
    const bytes = Buffer.byteLength(script, 'utf8')
    if (bytes > GITHUB_USER_API_LIMITS.maxScriptBytes) {
      throw new Error(`GitHub user API script is too large: ${remotePath}`)
    }
    totalBytes += bytes
    snapshots.push({
      script,
      remote: {
        provider: 'github',
        repository: repo.repository,
        version,
        group,
        path: remotePath,
        blobSha,
        commitSha,
      },
    })
  }

  if (totalBytes > GITHUB_USER_API_LIMITS.maxTotalBytes) {
    throw new Error('GitHub user API batch is too large')
  }
  const ids = createGitHubUserApiIds(repository, batchVersion!, snapshots.map(item => item.remote.path))
  const idSet = new Set<string>()
  for (const id of ids) {
    if (idSet.has(id)) throw new Error(`Invalid or duplicate GitHub user API ID: ${id}`)
    idSet.add(id)
  }
  return snapshots.map((snapshot, index) => ({ id: ids[index], ...snapshot }))
}

export const prepareApisFromGitHub = async(
  repository: string,
  items: LX.UserApi.GitHubImportItem[],
): Promise<PreparedGitHubUserApis> => {
  const snapshots = validateGitHubImportItems(repository, items)

  const nextUserApis: LX.UserApi.UserApiInfo[] = []
  const nextScripts = new Map<string, string>()
  const skipped: string[] = []
  for (const { id, script, remote } of snapshots) {
    let scriptInfo: ReturnType<typeof parseScriptInfo>
    try {
      scriptInfo = parseScriptInfo(script)
    } catch {
      skipped.push(remote.path)
      continue
    }
    nextUserApis.push({
      id,
      ...scriptInfo,
      allowShowUpdateAlert: true,
      remote,
    })
    nextScripts.set(id, await deflateScript(script))
  }

  if (!nextUserApis.length) {
    throw createGitHubUserApiError('GITHUB_INVALID_SCRIPT', skipped.join(', '))
  }
  return {
    state: {
      apiList: nextUserApis,
      scripts: nextScripts,
    },
    skipped,
  }
}
export const importApi = async(scriptRaw: string): Promise<LX.UserApi.UserApiInfo> => {
  let scriptInfo = parseScriptInfo(scriptRaw)
  const apiInfo = {
    id: `user_api_${Math.random().toString().substring(2, 5)}_${Date.now()}`,
    ...scriptInfo,
    allowShowUpdateAlert: true,
  }
  const script = await deflateScript(scriptRaw)
  userApis ??= []
  userApis.push(apiInfo)
  scripts.set(apiInfo.id, script)
  saveData()
  return apiInfo
}

export const removeApi = (ids: string[]) => {
  if (!userApis) return
  const idSet = new Set(ids)
  let removed = false
  for (let index = userApis.length - 1; index > -1; index--) {
    if (idSet.has(userApis[index].id)) {
      scripts.delete(userApis[index].id)
      userApis.splice(index, 1)
      removed = true
    }
  }
  if (!removed) return
  saveData()
}

export const setAllowShowUpdateAlert = (id: string, enable: boolean) => {
  const targetApi = userApis?.find(api => api.id == id)
  if (!targetApi) return
  if (targetApi.allowShowUpdateAlert == enable) return
  targetApi.allowShowUpdateAlert = enable
  saveData()
}

export const getScript = async(id: string) => {
  return inflateScript(scripts.get(id) ?? '')
}

export const getUserApiSyncData = async(): Promise<LX.Sync.UserApi.Data> => {
  return createUserApiSyncData(getUserApis(), getScript, {
    onScriptError(err: Error, api: LX.UserApi.UserApiInfo) {
      log.error(`skip invalid user api sync script: ${api.id}`, err)
    },
  })
}

export const prepareUserApisFromSync = async(
  data: LX.Sync.UserApi.Data,
): Promise<UserApiState> => {
  assertUserApiSyncData(data)
  const nextUserApis: LX.UserApi.UserApiInfo[] = []
  const nextScripts = new Map<string, string>()
  for (const api of data.apis) {
    const { script, scriptEncoding, ...info } = api
    nextUserApis.push({
      ...info,
      allowShowUpdateAlert: info.allowShowUpdateAlert ?? false,
    })
    nextScripts.set(api.id, await deflateScript(script))
  }
  return {
    apiList: nextUserApis,
    scripts: nextScripts,
  }
}

export const mergeGitHubUserApiState = (
  previous: UserApiState,
  repository: string,
  imported: UserApiState,
): UserApiState => {
  const apiList = previous.apiList.filter(api => api.remote?.repository !== repository)
  const nextScripts = new Map<string, string>()
  for (const api of apiList) {
    const script = previous.scripts.get(api.id)
    if (script != null) nextScripts.set(api.id, script)
  }
  const ids = new Set(apiList.map(api => api.id))
  for (const api of imported.apiList) {
    if (ids.has(api.id)) throw new Error(`Invalid or duplicate GitHub user API ID: ${api.id}`)
    ids.add(api.id)
    const script = imported.scripts.get(api.id)
    if (script != null) nextScripts.set(api.id, script)
  }
  return {
    apiList: [...apiList, ...imported.apiList],
    scripts: nextScripts,
  }
}
